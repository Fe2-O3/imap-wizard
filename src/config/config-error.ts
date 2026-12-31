/**
 * Config problems as a person can read them.
 *
 * A failed schema check used to reach the terminal, and an AI app's log, as
 * the raw list of issues in JSON. These two errors carry the same facts in
 * plain lines, and let the stdio server tell "nothing is set up yet" apart
 * from "the file has a mistake".
 */

import { ZodError } from 'zod';

/** No config file and no account in the environment. */
export class ConfigMissingError extends Error {
  constructor(public readonly filePath: string) {
    super(
      `No configuration found.\n\n` +
        `Set environment variables (MCP_EMAIL_ADDRESS, MCP_EMAIL_PASSWORD, etc.)\n` +
        `or create a config file at: ${filePath}\n\n` +
        `Run 'imap-wizard setup' for interactive configuration.`,
    );
    this.name = 'ConfigMissingError';
  }
}

/** The config was found but does not pass the schema. */
export class ConfigInvalidError extends Error {
  constructor(
    public readonly source: string,
    public readonly problems: string[],
  ) {
    super(
      `The configuration in ${source} is not valid:\n` +
        `${problems.map((line) => `  - ${line}`).join('\n')}\n\n` +
        `Run 'imap-wizard config validate' to check the file after you edit it.`,
    );
    this.name = 'ConfigInvalidError';
  }
}

/** One line per problem, written as `config validate` writes them: "accounts.0.email: Invalid email address". */
export function describeIssues(err: ZodError): string[] {
  return err.issues.map((issue) => {
    const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    return `${where}: ${issue.message}`;
  });
}

/** Runs a schema check and turns a failure into a ConfigInvalidError. */
export function checkConfig<T>(source: string, check: () => T): T {
  try {
    return check();
  } catch (err) {
    if (err instanceof ZodError) throw new ConfigInvalidError(source, describeIssues(err));
    throw err;
  }
}
