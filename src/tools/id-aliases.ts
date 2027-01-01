/**
 * One email, three argument names.
 *
 * The tools grew over time and name the email they act on `emailId`, `id` or
 * `email_id`. The published schemas are a contract and stay as they are, but a
 * model that has just called get_email with `emailId` often calls the next
 * tool the same way, and the call fails validation on a name. The server now
 * takes any of the three names for whichever one a tool declares. It also
 * takes a number where the id is declared as a string, since ids are digits.
 *
 * Only what the server accepts changes. The schema a client sees is the same,
 * because a preprocess step leaves no trace in the JSON Schema.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

/** The names tools use for "the email this call is about". */
export const EMAIL_ID_NAMES = ['emailId', 'id', 'email_id'] as const;

/** The email-id name a tool declares, if it declares exactly one. */
function declaredIdName(keys: readonly string[]): string | undefined {
  const found = EMAIL_ID_NAMES.filter((name) => keys.includes(name));
  return found.length === 1 ? found[0] : undefined;
}

const asIdString = (value: unknown): unknown =>
  typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;

/**
 * Rewrites one call's arguments for a tool whose schema has these keys. Never
 * replaces a value the caller gave under the declared name.
 */
export function normalizeIdArguments(keys: readonly string[], args: unknown): unknown {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return args;
  const input = args as Record<string, unknown>;
  const declared = declaredIdName(keys);
  const hasIds = keys.includes('ids') && Array.isArray(input.ids);
  if (!declared && !hasIds) return args;

  const out: Record<string, unknown> = { ...input };
  if (declared) {
    if (out[declared] === undefined || out[declared] === null) {
      const given = EMAIL_ID_NAMES.filter(
        (name) => name !== declared && out[name] !== undefined && out[name] !== null,
      );
      // Two different aliases at once is a caller's mistake to report, not to guess at.
      if (given.length === 1 && given[0] !== undefined) {
        out[declared] = out[given[0]];
        delete out[given[0]];
      }
    }
    out[declared] = asIdString(out[declared]);
    if (out[declared] === undefined) delete out[declared];
  }
  if (hasIds) out.ids = (input.ids as unknown[]).map(asIdString);
  return out;
}

/**
 * Returns a view of the server whose registerTool makes each tool accept the
 * other email-id names. Tools without an email id are registered untouched.
 */
export function acceptIdAliases(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      if (prop === 'registerTool') {
        return (name: string, config: { inputSchema?: unknown }, ...rest: unknown[]) => {
          const schema = config?.inputSchema;
          const keys = schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
          const wrapped =
            schema instanceof z.ZodObject && (declaredIdName(keys) || keys.includes('ids'))
              ? {
                  ...config,
                  inputSchema: z.preprocess((args) => normalizeIdArguments(keys, args), schema),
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

/**
 * Makes account names optional for tools that require one today, resolving the
 * configured default or the sole account before the tool handler runs.
 */
export function acceptDefaultAccount(
  server: McpServer,
  getAccountNames: () => string[],
  defaultAccount?: string,
): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      if (prop === 'registerTool') {
        return (name: string, config: { inputSchema?: unknown }, ...rest: unknown[]) => {
          const schema = config?.inputSchema;
          if (!(schema instanceof z.ZodObject)) {
            return (target.registerTool as (...args: unknown[]) => unknown)(name, config, ...rest);
          }
          const accountSchema = schema.shape.account;
          const description = accountSchema?.description;
          const usesDefault =
            accountSchema instanceof z.ZodString &&
            typeof description === 'string' &&
            description.includes('Omit to use the default');
          const wrapped = usesDefault
            ? {
                ...config,
                inputSchema: z.preprocess(
                  (args) => {
                    if (args === null || typeof args !== 'object' || Array.isArray(args))
                      return args;
                    const input = args as Record<string, unknown>;
                    const names = getAccountNames();
                    if (typeof input.account === 'string' && input.account.trim()) {
                      const requested = input.account.trim();
                      if (!names.includes(requested)) {
                        throw new Error(
                          `Account "${requested}" not found. Available accounts: ${names.join(', ') || 'none'}`,
                        );
                      }
                      return { ...input, account: requested };
                    }
                    const configured = defaultAccount?.trim();
                    if (configured) {
                      if (names.includes(configured)) return { ...input, account: configured };
                      throw new Error(
                        `Default account "${configured}" not found. Available accounts: ${names.join(', ') || 'none'}`,
                      );
                    }
                    if (names.length === 1) return { ...input, account: names[0] };
                    throw new Error(
                      `Account is required when there are multiple accounts. Available accounts: ${names.join(', ') || 'none'}`,
                    );
                  },
                  schema.extend({ account: accountSchema.optional() }),
                ),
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
