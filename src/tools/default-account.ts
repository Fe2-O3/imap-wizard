/**
 * Lets a call leave out `account` when there is no doubt which one is meant.
 *
 * Most tools need an account name, which costs an assistant a list_accounts
 * call even when only one account exists. A tool whose `account` is required
 * now also takes a call without it, and uses `settings.default_account` or the
 * only account there is. With several accounts and no default the call fails
 * with the names to choose from. It never picks one.
 *
 * The name is filled in while the arguments are read, before the tool runs, so
 * approval, audit, rate limits and duplicate checks all see the real account.
 * A name the caller did give is passed on untouched, right or wrong. Tools
 * whose `account` was optional already ("omit for all accounts") keep their
 * meaning.
 *
 * Only the `account` field changes and the schema stays a plain object, because
 * acceptIdAliases, further down the chain, reads its keys.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

const HINT = 'Omit for the default or only account.';

/** The account a call without one means, or why there is none. */
export function resolveDefaultAccount(
  names: readonly string[],
  defaultAccount: string | undefined,
): { account: string } | { error: string } {
  const available = `Available: ${names.join(', ') || 'none'}`;
  if (defaultAccount) {
    return names.includes(defaultAccount)
      ? { account: defaultAccount }
      : { error: `default_account "${defaultAccount}" is not a configured account. ${available}` };
  }
  const [only] = names;
  if (only !== undefined && names.length === 1) return { account: only };
  return { error: `Say which account to use. ${available}` };
}

/** Returns a view of the server whose tools accept a call without `account`. */
export default function acceptDefaultAccount(
  server: McpServer,
  getAccountNames: () => string[],
  defaultAccount?: string,
): McpServer {
  const fillIn = (given: string | undefined, ctx: z.RefinementCtx): string => {
    if (given) return given;
    const found = resolveDefaultAccount(getAccountNames(), defaultAccount);
    if ('account' in found) return found.account;
    ctx.addIssue({ code: 'custom', message: found.error });
    return z.NEVER;
  };

  return new Proxy(server, {
    get(target, prop) {
      if (prop === 'registerTool') {
        return (name: string, config: { inputSchema?: unknown }, ...rest: unknown[]) => {
          const schema = config?.inputSchema;
          const account = schema instanceof z.ZodObject ? schema.shape.account : undefined;
          // A plain string is a required one: an optional account is a ZodOptional.
          const wrapped =
            schema instanceof z.ZodObject && account instanceof z.ZodString
              ? {
                  ...config,
                  inputSchema: schema.extend({
                    account: account
                      .optional()
                      .describe([account.description, HINT].filter(Boolean).join('. '))
                      .transform(fillIn),
                  }),
                }
              : config;
          return (target.registerTool as (...args: unknown[]) => unknown)(name, wrapped, ...rest);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
