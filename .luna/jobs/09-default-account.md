Every tool needs the account name, even when there is only one account.
Where: follow the wrapper pattern in `src/tools/id-aliases.ts` (`acceptIdAliases`) and apply the new wrapper in `registerAllTools` in `src/tools/register.ts`, including the verification tool, which is registered past the filter. Settings: `src/config/schema.ts`, `src/config/loader.ts`, `src/types/index.ts`, `src/config/validate.ts`. Account rename and delete: `src/cli/account-commands.ts`. Reference: Mailoo 61eb252 and 3858fe7, `getAccount` in `../mailoo/src/connections/manager.ts`.
Done when:
- A tool whose `account` is required today accepts a call without it. It uses `settings.default_account` if set, else the only account, else returns an error that lists the account names. It never guesses between accounts.
- The name is filled in BEFORE the handler runs, so audit entries, the approval form, rate limits and duplicate-send checks all see the real account.
- A tool whose `account` is already optional keeps its meaning (usually "all accounts"). A wrong name is still an error and never falls back to the default.
- `account` is no longer in `required` in the published schema, and its description says when it can be left out, in few words: this text is repeated in about 45 tools.
- `default_account` is optional and unset by default. `MCP_EMAIL_DEFAULT_ACCOUNT` works when the server is set up by environment variables only. `config validate` reports a default that names no account. Renaming an account updates the default; deleting it removes the default.
- The tool catalog baseline is regenerated with the command its test prints, and the only change is `account`.
