# Changelog

This file lists what changed in each release of [IMAP Wizard](https://github.com/Fe2-O3/imap-wizard).

- IMAP Wizard is a fork of [codefuturist/email-mcp](https://github.com/codefuturist/email-mcp), called "the original project" below. It has had its own version numbers since 0.1.0 (2026-09-28).
- Anything before the fork (2026-08-21, `7fe8916`) belongs to the original project. See its [releases page](https://github.com/codefuturist/email-mcp/releases).
- Some code is adapted from [Mailoo](https://github.com/Bitfloo/mailoo) by Bitfloo. Those entries say so.

## [Unreleased]

### Changed

- Reading an email uses far less of your AI app's memory. `get_email` and `get_thread` now return plain text by default instead of the original, so an HTML-only email no longer arrives as raw markup. In a test, one promotional email went from about 78,000 characters to 29,000, with nothing left out but the markup. Set `format="full"` for the original.
- Only very long emails are cut: at 100,000 characters in `get_email`, and at 20,000 per message in `get_emails` and `get_thread`. An ordinary email comes back whole, as before. A cut says how much is left. Read on with the new `offset` setting of `get_email`, or set `maxLength` yourself.

### Added

- You can now approve each email yourself before it goes out. It is off unless you turn it on. Setup offers it when you let your AI send, or set `require_approval = true` in `config.toml`. Your AI app then shows a form with the recipients and the text, and only your "Yes" sends that exact email. Permanent deletes and new forwarding rules ask too.
  - If your app cannot show the form, or you do not answer, the email is saved as a draft. If you say no, nothing is sent or saved.
  - A scheduled email asks when it is scheduled, then goes out on time.
  - `imap-wizard http` cannot show the form, so it always saves a draft. The `imap-wizard send` command does not ask.
  - To turn it on for one AI app only, set `MCP_EMAIL_REQUIRE_APPROVAL=true` in that app's settings.
- Setup now asks one plain question before the tick boxes: may your AI send email as you? Both answers say what happens. "No" means it writes drafts and you press send. After any tool choice, in setup or in `imap-wizard tools`, a line says whether sending is on.
- If every tool is on, the server log says that `imap-wizard tools` can shorten the list and what that saves (about 18,000 tokens for all 61 tools, about 11,000 for the 29 that setup starts with). Nothing changes unless you choose it. An update never removes tools.
- You can leave out the account name when you have only one account. With several, set `default_account = "work"` under `[settings]`, or your AI is told which names to choose from. It never guesses. A mistyped name is still an error. Renaming that account with `imap-wizard account edit` updates the setting, and deleting it clears the setting. The `imap-wizard list`, `send` and other email commands use it too. (Adapted from Mailoo.)
- Tab completion for the `imap-wizard` command in zsh, bash and fish, including your account names. Add `eval "$(imap-wizard completion zsh)"` to `~/.zshrc`. (Adapted from the original project.)
- `get_thread` says when a thread may be incomplete. It returns at most 50 messages and used to stop there without a word. It also follows at most 100 references from one email, because the sender decides how many there are. (Adapted from Mailoo.)

### Fixed

- If you use new-mail rules or alerts: mail that arrived while the server was off is no longer missed. After a restart it goes on from the last email it handled. As after a lost connection, only mail from the last hour is acted on, and the log says how many older emails were skipped. The first start after this update begins with new mail only, as before. (Adapted from the original project.)
- If the mail server rejects your password, the new-mail watcher now waits 15 minutes before it tries again and logs how to fix it. It used to try every minute, which can get an account locked. (Adapted from the original project.)
- Automatic calendar adds no longer put a cancelled meeting, or someone's reply to an invitation, in your calendar as a new event. `add_to_calendar` still adds what you ask for, and now tells you if the meeting was cancelled. (Adapted from Mailoo.)
- Automatic calendar adds no longer skip an invitation because an email in another folder has the same number, and no longer add one twice when a rule moves it to another watched folder. (Adapted from Mailoo.)
- A reminder or calendar date without a time, such as `2026-02-28`, now means that day where you are. In the Americas it used to mean the evening before. A date that does not exist, such as `2026-02-30`, is now an error. (Adapted from Mailoo.)
- Zoom links keep the whole passcode when it contains a dot, and links on company addresses with a hyphen are found. (Adapted from Mailoo.)
- Reply-all no longer sends you a copy when your own address is written with other capital letters, and nobody gets the reply twice. (Adapted from Mailoo.)
- The help for `imap-wizard flag` and `delete` listed an `--occurrence` option that they refuse. The help for `reply` and `send` now lists `--mailbox` and `--account`.

- If no email account is set up yet, or `config.toml` has a mistake, your AI app no longer just shows "failed to connect". The server starts with no mail access and one tool that tells the assistant what is wrong and which command to run, such as `npx -y imap-wizard account add`. In a terminal it still prints the problem and stops.
- A mistake in `config.toml` is now reported as one plain line per problem, for example `accounts.0.email: Invalid email address`. It used to print a block of JSON.
- An empty or relative `XDG_CONFIG_HOME` (or the data, state and cache ones) is now ignored, as the XDG rules say. Before, the config was looked for in the folder the server was started from.
- `MCP_EMAIL_READ_ONLY=true` in your AI app's settings now works when you also have a `config.toml`. It used to be ignored without a warning, so an entry you had marked read-only could still send and delete. It can only turn read-only on. Apart from this one and `MCP_EMAIL_REQUIRE_APPROVAL`, `MCP_EMAIL_*` variables are still not used when a config file exists, and the server now names them so you know.

- `get_thread` now takes the email's ID (`emailId`), like the other tools. Before, it needed the Message-ID header, and an ID given by mistake returned a "thread" of unrelated mail. The Message-ID still works.
- A tool call no longer fails because the email ID was passed under another tool's name for it. The tools call it `emailId`, `id` or `email_id`, and each now accepts all three. An ID or a length limit given as a number or as text is accepted either way.

- `save_draft` works on a mailbox that has no Drafts folder yet, such as a new or self-hosted account. It makes the folder and tells you, as a mail app would. Before, it failed with the server's "no such folder" reply. It also finds a folder named Drafts that the server has not marked as the drafts folder.

- Emails that arrived in the same second are now listed newest first, like the rest of the list. They used to come out oldest first inside each page. An email whose sender's clock was wrong no longer jumps out of place either.

### Security

- Updated `cross-spawn`, `hono` and the test tool `testcontainers`, which had known vulnerabilities. `pnpm audit` now reports none.

## [0.3.8] — 2026-12-30

### Added

- Replies now quote the original message below your text, as a normal mail app does. Set `quoteOriginal=false` to turn this off. HTML originals are quoted as plain text. Very long originals are shortened to fit the size limit. If the whole original could not be read, the quote says so and you get a warning.
- You can put images inside an email. Give an attachment a `cid` in `send_email` or `reply_email`, then show it in the HTML body with `<img src="cid:...">`. The usual file and size limits apply.
- `list_emails` and `search_emails` can show a short preview of each message. Set `preview=true`; it is off by default.
- `search_emails` can filter by sender (`from`) and by date. Use `since` and `before` for when the mail arrived, or `sent_since` and `sent_before` for the date the sender wrote. (From the original project.)

### Fixed

- A message with an image in the middle of the text is no longer cut off at the image. Up to 20 text parts and about 5 MB each of plain text and HTML are read. Beyond that, the message is marked incomplete.
- Text inside an attached email, such as a forward or a bounce, is no longer mistaken for the message itself.
- Headers with accents or non-English text are now readable instead of showing codes like `=?UTF-8?...?=`. Calendar invites saved in older text encodings, such as Latin-1, now read correctly.
- Long threads open faster: a 30-message thread on a slow connection opens about four times faster. If the connection drops partway, you get an error instead of part of the thread.
- If the mail server refuses some recipients, the result now names them. Before, it only said the mail was sent. This covers sending, replying, forwarding, drafts, templates and the command line. For scheduled mail, the warning goes to the log. (Adapted from Mailoo.)
- `send_draft` no longer sends a blank email when it cannot read the whole draft. It used to do that and then move the draft to Trash. `forward_email` also refuses to forward a message it could not read in full. (Adapted from Mailoo.)
- `save_draft` keeps Bcc recipients. They used to be dropped without a warning, so `send_draft` never mailed them.
- `send_draft` now sends every part of the draft, including inline images such as a signature logo. (Adapted from Mailoo.)
- `list_emails` now reports an error for a date it cannot use, such as `31.12.2020`. Before, it ignored the date and returned mail from any date. In `search_emails`, size filters now use whole bytes, and `smaller_than=0` no longer matches everything. (Adapted from Mailoo.)
- Running `install` again keeps your own changes to the entry, such as the read-only setting. They used to be lost in Claude Desktop, Claude Code, Cursor and Windsurf, which could turn write access back on. If Claude Code refuses the new entry, the old one is put back. Codex keeps its extra settings and comments. (Adapted from Mailoo.)
- Forwarding an HTML-only email as plain text now gives readable text instead of raw tags. (From the original project.)
- A deliberately malformed HTML email can no longer tie up the server for minutes.

### Changed

- HTML emails you send now include a plain-text version, for text-only mail apps and spam filters.
- Listing and searching large mailboxes is much faster, because message dates and attachment details are remembered for the length of the connection.
- HTML emails shown as text now keep link addresses, quotes, numbered lists, table cells and image names. `format=stripped` also removes the quoted part of HTML replies. (Rules from the original project; the converter is new.)
- `search_emails` now needs a search term or a filter, because an empty search returned the whole mailbox. Use `list_emails` to browse.
- `list_emails` only accepts dates written like `2026-10-01` (ISO 8601).
- The test count in the README is up to date.

## [0.3.7] — 2026-12-16

### Added

- Choose what your AI app is allowed to do. Setup shows one screen of tick boxes, sorted by risk: read, drafts, send, tidy up, delete, calendar, filter rules, reports, templates, alerts and the sign-in code finder.
  - Reading is always on. Drafts, tidy up and calendar start ticked, which gives 29 tools instead of 62.
  - Sending, deleting, filter rules and the sign-in code finder start off.
  - Ticking templates adds an example template. Ticking the sign-in code finder turns it on.
- Bulk actions can only delete mail if the "Delete mail" box is ticked.
- Change your choice later with `imap-wizard tools` (`show`, `set drafts,send` or `reset`). It only edits the `tools` line in `config.toml`, so your comments stay.
- The choice is stored in the new `settings.tools` setting (or `MCP_EMAIL_TOOLS`). When set, it overrides `toolset`. The `full`, `core` and `minimal` presets and `read_only` work as before.
- `imap-wizard install` now also sets up Claude Code, VS Code, Codex and OpenCode.
- Setup ends by offering to connect to your AI app. If you say no, it shows the `npx` commands to run later.
- The log now says why the server stopped, for example "the MCP client closed the connection". This helps you tell a normal stop from a crash.

### Changed

- The server no longer crashes at startup on Node versions older than 22.13. Every tool works, but the local cache needs Node 22.13 or newer, and the log says so.
- Setup checks each answer as you type it. A half-finished email address, a port that is not a number or a host with spaces is caught right away. If any server settings are still refused, you can fix just those and keep the rest.
- Setup no longer asks three technical questions about SMTP connection pools. It uses one connection for up to 100 messages. You can still change this under `[accounts.smtp.pool]` in `config.toml`.
- The example at the end of setup now uses `npx`, instead of a command most people had not installed.
- The log is quieter. A background sync stopped by shutdown is no longer a warning, and Node's "SQLite is an experimental feature" notice is hidden. Other warnings still show.
- The README has a current test count and explains why the server and config folder are named `email-mcp` while the package is `imap-wizard`.

## [0.3.6] — 2026-11-18

This release is about safety and reliability. It fixes most of about 120 problems found in a full review of the app. Some things are stricter than before; those are listed first.

### Changed (stricter than before)

- Tools meant for one message now refuse a range or list of messages, such as `1:*` or `1,2`.
- `delete_mailbox` refuses to delete a folder that still has mail in it.
- `send_draft` only sends messages from the Drafts folder, then moves them to Trash.
- Local rules can no longer match every message, or move mail into Trash, Junk, Drafts, Sent, Archive or a watched folder. Labels are checked too. Existing match-everything rules still run, with a warning.
- Server-side filter scripts (Sieve) are refused if they include a server-wide script or run a program not listed in the new `[sieve] allowed_programs` setting. You cannot delete a script that the active script uses, or a backup that is the only copy.
- The alert webhook can only be set in `config.toml`. `configure_alerts` no longer accepts `webhook_url` or `webhook_events`.
- Scheduled mail waits while `read_only` is on.
- `download_attachment` and `export_email` refuse file names that start with a dot, and file types that run when opened (`.command`, `.terminal`, `.app`, `.scpt`, `.sh`, `.plist`).
- If the app cannot make sure that only one copy is doing background work, new-mail watching, hooks and alerts pause until it can. Before, they ran in every copy.
- If your account is set with environment variables, `[settings]` still come from `config.toml`, and a message says so. If `read_only` is on in either place, it is on.
- Yes/no environment variables must have a valid value. Something like `enabled` stops the server from starting, and so do two accounts with the same name.
- An IMAP account with both `tls` and `starttls` turned on uses `tls` and shows a warning.

### Added

- `allow_duplicate` lets you send the same email twice on purpose. It works with `send_email`, `reply_email`, `forward_email` and `send_draft`.
- `occurrence` picks between two attachments with the same name in `download_attachment` (`--occurrence` on the command line).
- `[sieve] allowed_programs` (or `MCP_EMAIL_SIEVE_ALLOWED_PROGRAMS`) lists the programs filter scripts may run.
- `append_sent` sets, for each account, whether a copy of sent mail is saved to the Sent folder. It is off by default for Gmail, which saves its own copy.
- Forwarded mail carries an `X-IMAP-Wizard-Forwarded` header, and rules never forward a message that has it. This prevents loops.

### Fixed

- **Sending:** two identical sends at the same moment now send one email. If it is unclear whether an email went out, the result says "unknown, check Sent first" and it is never retried. One refused recipient no longer makes other queued mail fail. Replies say who received them, and warn you when the Reply-To address is on another domain.
- **Scheduled mail:** an email the server may already have accepted is never sent again. A short outage no longer makes a scheduled email fail for good. You can see and cancel emails that failed or have an unknown result. OAuth accounts work, and every scheduled send is recorded in the audit log.
- **Drafts and folders:** editing a draft, deleting a folder or permanently removing mail no longer loses other messages. Permanent delete now works on servers without the UIDPLUS feature, with a warning.
- **New-mail watching:** an email with a bad date, a failed STARTTLS connection or a restart no longer stops it. Mail that arrived during a gap of less than an hour is picked up.
- **Connections:** the regular 30-minute reconnect waits until nothing is using the connection. The 60-second limit on waiting for a mailbox now also covers opening it. The first sync works in groups of 500 messages and resumes if interrupted. If the connection drops during a move, delete, mark or bulk action, the result says the server may already have done it.
- **OAuth sign-in:** each account refreshes its sign-in once at a time, with a 30-second limit. Bad responses are refused, new refresh tokens are saved, and sending keeps working when a token is about to expire.
- **Local cache:** if you point an account at a different server, its old cached mail is removed. A cache made by a newer version is left alone, and a broken cache is replaced. `account delete` also removes that account's cached mail.
- **Passwords:** if a password cannot be read from the Keychain or a password command, that account does not try to log in with the wrong text. Other accounts keep working. Passwords and tokens are hidden in more kinds of error message.
- **Command line:**
  - `account add` no longer overwrites a config file it cannot read, and `account edit` keeps settings it does not ask about.
  - `keychain remove` and `migrate` do nothing if you answer No.
  - `config.toml` is saved safely, with the previous version kept as `config.toml.bak`.
  - `scheduler uninstall` leaves your other cron jobs alone.
  - `imap-wizard read` no longer prints terminal control codes found in an email.
- **HTTP mode:** repeated and simultaneous requests work, and the server shuts down cleanly when asked to stop.
- **Attachments:** two files with the same name each keep their own content. PDFs that are inline or identified only by file name are listed and forwarded. Saved files are never overwritten. One failed attachment no longer hides the others. `savePath` allows files up to 50 MB. If a message body did not download, you are told instead of seeing an empty message.
- **Calendar:** attachments are only saved after you accept the dialog, and the dialog shows the real date. An email with an unreadable date no longer creates a calendar event script. If Calendar or Reminders access is refused, you are told instead of seeing an empty list.
- **Rules:** changes made at the same time no longer overwrite each other. Matching can no longer freeze the app. Removing a forwarding address takes effect at once. Scheduled mail and rules stop if their account now points to a different server or login.
- **Audit log:** a full or broken audit log no longer makes a finished action look like it failed.
- `list_templates` names template files that are broken, and problems with a batch of new mail are logged.

### Security

- On Windows, an email subject can no longer run PowerShell code through a desktop alert.
- All results that contain email text are now marked as untrusted. That includes structured results (`untrusted: true`), calendar, contacts, statistics and text from the Sieve server. An email subject can no longer break out of this marking during AI triage.
- `get_email_security` only trusts the top authentication header and headers added by your own mail server.
- `get_verification_code` marks links as untrusted and warns you when a link does not go to the sender's site.
- `get_email` with `markRead` is refused in read-only mode.
- Only your user account can read the audit log, calendar data, attachments and cache files. You get a warning if other users can read `config.toml`.
- Releases are only built from real version tags. The outside build steps are locked to exact versions, and the downloaded publishing tool is checked before use.

### Docs

- The README now covers the send limit for each running copy, the list of allowed forwarding addresses, what read-only mode covers, and which Docker folders to keep.

## [0.3.5] — 2026-11-18

### Added

- **Server-side filter rules (Sieve).** Filters run on your mail server, even when IMAP Wizard is not running.
  - The tools are `sieve_status`, `sieve_list_scripts`, `sieve_get_script`, `sieve_check_script`, `sieve_put_script`, `sieve_activate_script` and `sieve_delete_script`.
  - You see a preview of changes first. Set `apply: true` to save them.
  - Scripts are checked by the server when it supports that, and backed up before they are replaced or deleted.
  - The active script cannot be deleted. Turning every script off needs `disableAll: true`.
  - Connections are always encrypted, with full certificate checks. You can sign in with a password or OAuth.
  - The Sieve client is adapted from Mailoo.
- **Local rules**, for mail providers without Sieve. Use `list_local_rules`, `add_local_rule` and `remove_local_rule`.
  - Match on from, to, subject or another header.
  - Move, label, flag, mark as read or forward the message.
  - These rules only run while IMAP Wizard is running. They are stored in `local-rules.json`.
- New settings: `[sieve] allowed_redirects`, and `[accounts.sieve]` for each account (`enabled`, `host`, `port`, `tls`, `starttls`). They can also be set with `MCP_EMAIL_SIEVE_*` environment variables.

### Security

- Rules can only forward mail to addresses or domains listed in `allowed_redirects`. Only a person can change that list, by editing `config.toml`. No tool can write to that file or get around the check.
- Filter scripts are also blocked if they use `notify`, `report`, `pipe` or `execute`, or if a forwarding address cannot be read with certainty. Scripts they include are checked too.
- To prevent loops, local rules never forward mail that came from the account itself or from the forwarding address.

## [0.3.4] — 2026-11-18

### Added

- Attach files from your computer by giving their `path` in `send_email`, `reply_email`, `forward_email` and `save_draft`. Replies and forwards can now have attachments. Only full paths to regular files are allowed. Hidden files and folders (such as `~/.ssh` and `.env`), system folders, `~/Library` and this app's own folders are refused, even through a link. (Adapted from Mailoo.)
- `dryRun: true` checks an action and tells you what would happen, without doing it. It works on 11 tools, covering sending, replying, forwarding, moving, deleting, bulk actions, folders and labels. (Idea from Mailoo.)
- If several copies of the server are running, only one handles new-mail watching, alerts and AI triage. Another takes over if it stops, or if it hangs for 120 seconds. (Adapted from Mailoo.)
- The `core` toolset now includes `delete_label`, `bulk_action` and `get_email_status`. That makes 24 tools, or 10 in read-only mode.

### Fixed

- `get_verification_code` marks text taken from emails as untrusted.
- The `bcc` field of `send_email` and `save_draft` was wrongly described as CC.

### Docs

- The Sieve plan now says that Sieve and local rules ship together, and that forwarding is limited to a list no tool can change.

## [0.3.3] — 2026-11-18

### Added

- `settings.toolset` (or `MCP_EMAIL_TOOLSET`) gives your AI app a shorter list of tools: 8 with `"minimal"` or 21 with `"core"`. The default is `"full"`. Prompts and resources are always included. (Grouping idea from Mailoo.)
- `export_email` saves an email as an `.eml` file, or returns it directly if it is 5 MB or smaller. It never marks the email as read. (Tool design from Mailoo.)
- `get_email`, `get_emails`, `get_thread` and `list_accounts` now return structured results, which helps apps that call tools from code.
- Pushing a version tag now publishes the release to npm, the MCP Registry, Docker (`ghcr.io/fe2-o3/imap-wizard`) and GitHub.

### Security

- Email text in results is marked as untrusted, so a message cannot pass itself off as instructions. This covers `get_email`, `get_emails`, `get_thread`, and list and search previews. Structured results are not marked. (Adapted from Mailoo.)
- `download_attachment` no longer overwrites files or accepts partial paths in `savePath`. Attachments and exported emails cannot be saved to system folders, hidden folders, the top of your home folder or this app's own folders, even through a link. (Adapted from Mailoo.)
- `delete_mailbox` and `rename_mailbox` refuse to touch INBOX, Sent, Drafts, Trash, Junk and Archive. (Adapted from Mailoo.)
- `download_attachment`, `export_email` and `get_email` with `markRead` are no longer labelled read-only, because they save files or change mail. They are still available in read-only mode, as before.

### Fixed

- A stuck connection no longer freezes later requests. After 60 seconds it is closed and reopened. (Adapted from Mailoo.)
- Read-only mode now closes its mail connections and cache when it shuts down.

### Changed

- Node.js 22.13 or newer now works. Before, you needed version 24.
- Removed an unused build configuration (GoReleaser).

### Docs

- Added `docs/dev/sieve-plan.md`, a plan for server-side filter rules that lists which mail providers support them.

## [0.3.2] — 2026-11-17

### Security

- **This may stop an existing setup from loading:** accounts that connect without encryption are now refused, because your password would be sent in clear text. If this affects you, set `tls = true` or `starttls = true` in the `[accounts.imap]` or `[accounts.smtp]` section named in the error. Connections to your own computer (`localhost`, `127.0.0.0/8`, `::1`) are still allowed. (Adapted from Mailoo.)
- Passwords, OAuth tokens and client secrets are now replaced with `[redacted]` in error messages and logs. (Adapted from Mailoo.)
- When a login is refused, you still see the mail server's reason, such as "application-specific password required", with any secrets hidden.

### Added

- A `NOTICE` file that credits the original project and [Mailoo](https://github.com/Bitfloo/mailoo) by Bitfloo (LGPL-3.0-or-later). Files with adapted code also carry the credit.
- A test that catches accidental changes to the names and inputs of tools, prompts and resources. (Approach from Mailoo.)

### Fixed

- Replies and forwards no longer pile up prefixes in the subject. `RE:`, `re:`, `AW:`, `SV:`, `FW:` and `WG:` are all recognised. (Original project's issue #102.)
- Drafts and copies of sent mail now use standard line endings, so strict mail servers accept them. (Original project's issue #116.)

### Docs

- The README now shows which issues the original project had fixed as of its v0.6.0, instead of implying all of them were still open.

## [0.3.1] — 2026-11-17

### Fixed

- The MCP Registry name is now `io.github.Fe2-O3/imap-wizard`. The registry requires the same capital letters as the GitHub account.
- Updated dependencies. The packages the app runs on have no known security issues, according to `pnpm audit --prod`.
- Docker images build again.

## [0.3.0] — 2026-11-17

This is the first version of this fork on npm. There is no 0.2.x, because the original project already used the tags v0.2.0 to v0.2.3.

### Added

- **Faster repeat reads.** `get_email` can keep a local copy of messages you have opened, so opening them again is quicker. Turn it on with `settings.cache.read_through`. Read and flagged status is always checked live, and a moved or deleted message is still reported as not found. Messages over 256 KB are not kept.
- **Offline reading.** If the mail server cannot be reached, you can still read messages that were already saved, with a warning. This is on by default when `read_through` is on (`offline_reads`). It does not apply when a login fails or a message is not found.
- **Background saving with a size limit.** The newest messages are saved in the background. `body_messages` sets how many, and `body_max_mb` sets how much space they can use. The messages you have not used for longest are removed first.

### Fixed

- Marking a message as read or flagged no longer rebuilds its search index entry. Existing caches update themselves the first time they are opened.
- Folder names in the cache are now saved the same way they are looked up.

### Changed

- **Breaking change: the package and command are now called `imap-wizard`** instead of `email-mcp`. The `install` command, `smithery.yaml` and `server.json` now point to this fork. Your config, data and cache folders (such as `~/.config/email-mcp`), Keychain entries, `EMAIL_MCP_*` environment variables and the `email` entry in your apps have not changed, so existing setups keep working.
- **The server no longer stops when idle.** The default for `settings.idle_exit` went from 30 minutes to off. The server still stops as soon as your app closes it. To bring the timer back, set `idle_exit` to a number of seconds, or use `MCP_EMAIL_IDLE_EXIT`.
- **Attachment size limits follow your mail provider.** The default limit is 25 MB (`settings.send.max_attachment_mb`), or lower if your provider is known to allow less. You can set `max_attachment_mb` for each account. The size is checked before sending, including inline images and files in forwards and drafts.
- **Finding sign-in codes is now opt-in.** `get_verification_code` is only available if you set `settings.verification.enabled = true`. It only looks at recent mail when asked. Finding sign-in links and copying to the clipboard are also off unless you turn them on or ask for them. The clipboard is never read or cleared. Copying is blocked in read-only mode and limited to 10 times a minute.
- **Email from the terminal.** You can list, read, search, flag, delete, reply to and send mail, list folders and download attachments. Read-only mode and attachment limits apply here too.

## [0.1.0] — 2026-09-28

This is the first release of this fork. It has 84 commits beyond the original project and 428 passing tests.

### Taken from the original project's v0.5.1

- Mail servers given as an IP address now work. Before, every such connection failed before login. ([70d4215](https://github.com/codefuturist/email-mcp/commit/70d4215de07920252f672923cf3cd48aad7a0189))
- `config validate` checks your config file for mistakes, suggests fixes for typos and finds settings that conflict. It exits with code 1 if there are errors. ([bf09dcc](https://github.com/codefuturist/email-mcp/commit/bf09dcc1f087279812fe307647bf8e52198becd8))
- Loading one config can no longer change the default settings of the next one. (Same commit as `config validate`.)
- Dependencies are updated to the same versions as the original project, including imapflow 2, nodemailer 10, vitest 5 and zod 4.6. ([bae1bb7](https://github.com/codefuturist/email-mcp/commit/bae1bb7e75b8a1e0c9ed0d13b03f24e4e30d4f1f))

### Fixed: issues reported to the original project

All 17 were still open there when this version was released.

| Issue | What changed |
|---|---|
| [#12](https://github.com/codefuturist/email-mcp/issues/12) | `download_attachment` can save to disk with `savePath`. It returns the path, size and checksum. |
| [#20](https://github.com/codefuturist/email-mcp/issues/20) [#92](https://github.com/codefuturist/email-mcp/issues/92) | Sent mail is saved to the Sent folder. |
| [#45](https://github.com/codefuturist/email-mcp/issues/45) | `forward_email` can send HTML. |
| [#52](https://github.com/codefuturist/email-mcp/issues/52) | You can attach files when sending, and attachments are kept in forwards and drafts. |
| [#55](https://github.com/codefuturist/email-mcp/issues/55) | Memory use no longer keeps growing. Connections are renewed every 30 minutes, and cached data expires after 5 minutes. |
| [#57](https://github.com/codefuturist/email-mcp/issues/57) | A mail connection error no longer crashes the server. |
| [#58](https://github.com/codefuturist/email-mcp/issues/58) | Tools work with llama.cpp. Before, every call failed. |
| [#59](https://github.com/codefuturist/email-mcp/issues/59) | `list_emails` and `search_emails` sort by date. |
| [#60](https://github.com/codefuturist/email-mcp/issues/60) | The server stops when your app closes it, instead of running on in the background. |
| [#62](https://github.com/codefuturist/email-mcp/issues/62) | Accidental duplicate emails are refused, and retries can be recognised. |
| [#66](https://github.com/codefuturist/email-mcp/issues/66) [#95](https://github.com/codefuturist/email-mcp/issues/95) | Messages with several parts show readable text instead of raw code. |
| [#71](https://github.com/codefuturist/email-mcp/issues/71) [#91](https://github.com/codefuturist/email-mcp/issues/91) | If a mail server gives a broken answer to a search, you get an error. |
| [#79](https://github.com/codefuturist/email-mcp/issues/79) | `read_only` also covers background work and calendar changes. |
| [#96](https://github.com/codefuturist/email-mcp/issues/96) | Draft subjects with accents or non-English text are saved correctly. |

### Fixed: other problems

- Very large mailboxes work. Listing, searching and statistics were tested on one with more than 64,000 messages.
- When a login fails, you see the mail server's reason instead of "Command failed".
- A broken config file is reported as broken, instead of "no configuration found".
- The STARTTLS setting now takes effect for IMAP.
- New-mail watching signs in correctly with OAuth accounts and recognises bulk mail.
- `send_draft` keeps Bcc recipients.
- `reply_email` uses the sender's Reply-To address.
- Saving two attachments with the same name no longer overwrites the first.
- A failed send no longer blocks you from trying again.
- Calendar fixes cover duplicate checks, timeouts and quotation marks. Listing one named calendar is faster.
- Mailbox quota is shown in the right units.
- List results now include `messageId` in their description, as they should.
- A regular reconnect is now announced once instead of twice.
- Stopping hooks no longer affects other parts of the app that listen for new mail.
- The server stops after 30 idle minutes, in case an app never closes it. Change this with `settings.idle_exit` (in seconds; 0 turns it off).

### Security

- A sender name can no longer add hidden headers to an email, and draft headers are cleaned.
- Alert webhooks cannot reach private network addresses, and only connect to the address that was checked.
- OAuth addresses must use HTTPS, and a password is never used in place of an OAuth token.
- HTTP mode always needs an access token, even on your own computer. The token check does not leak timing information, and request size is limited.
- Only your user account can read saved passwords in the config file.
- Scheduled mail checks addresses, IDs and file permissions.
- Keychain access only goes through the built-in macOS tool, `/usr/bin/security`.
- `SECURITY.md` explains how to report a security problem.

### Added

- Passwords can come from the macOS Keychain or from any command, such as 1Password, Bitwarden or pass (`password_command`). `keychain migrate` moves existing passwords to the Keychain.
- Newsletters and automated mail are recognised.
- `get_email_security` shows whether an email passed its sender checks (DMARC, SPF and DKIM).
- An offline cache, with limits on age (`window_days`) and size (`max_size_mb`).
- `find_email_folder` looks in the most likely folders first, and mailbox statistics are faster.
- The server can run over HTTP as well as being started by your app.
- Setup supports TLS, STARTTLS and unencrypted connections, with clearer error messages.

### Changed

- Moved to version 2 of the MCP TypeScript SDK, with structured results.
- Rewrote the README, with setup guides for Claude Desktop, Claude Code, Cursor, VS Code, Codex, OpenCode and HTTP, and a comparison with the original project.

[0.3.8]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.8
[0.3.7]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.7
[0.3.6]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.6
[0.3.5]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.5
[0.3.4]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.4
[0.3.3]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.3
[0.3.2]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.2
[0.3.1]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.1
[0.3.0]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.3.0
[0.1.0]: https://github.com/Fe2-O3/imap-wizard/releases/tag/v0.1.0
