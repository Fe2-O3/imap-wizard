/**
 * XDG Base Directory path resolution.
 * Follows the XDG Base Directory Specification for cross-platform config paths.
 *
 * @see https://specifications.freedesktop.org/basedir-spec/latest/
 */

import os from 'node:os';
import path from 'node:path';

// Stays 'email-mcp' on purpose: renaming would orphan existing users' config,
// data, and cache directories. The public command is 'imap-wizard'.
const APP_NAME = 'email-mcp';

/**
 * An XDG base directory from the environment, or the default. The spec says a
 * variable that is empty or not an absolute path must be ignored; taking an
 * empty one literally put the config in "email-mcp/" under whatever folder the
 * server happened to start in.
 */
export function xdgBase(value: string | undefined, ...fallback: string[]): string {
  return value && path.isAbsolute(value) ? value : path.join(os.homedir(), ...fallback);
}

export const xdg = {
  /** Config directory: ~/.config/email-mcp/ */
  config: path.join(xdgBase(process.env.XDG_CONFIG_HOME, '.config'), APP_NAME),

  /** Data directory: ~/.local/share/email-mcp/ */
  data: path.join(xdgBase(process.env.XDG_DATA_HOME, '.local', 'share'), APP_NAME),

  /** State directory: ~/.local/state/email-mcp/ */
  state: path.join(xdgBase(process.env.XDG_STATE_HOME, '.local', 'state'), APP_NAME),

  /** Cache directory: ~/.cache/email-mcp/ */
  cache: path.join(xdgBase(process.env.XDG_CACHE_HOME, '.cache'), APP_NAME),
} as const;

/** Full path to the config file */
export const CONFIG_FILE = path.join(xdg.config, 'config.toml');

/** Directory for user-defined email templates */
export const TEMPLATES_DIR = path.join(xdg.config, 'templates');

/** Directory for scheduled email queue */
export const SCHEDULED_DIR = path.join(xdg.state, 'scheduled');

/** Directory for sent scheduled email records */
export const SCHEDULED_SENT_DIR = path.join(xdg.state, 'scheduled', 'sent');

/** Directory for attachments saved when adding email events to the local calendar */
export const CALENDAR_ATTACHMENTS_DIR = path.join(xdg.data, 'calendar-attachments');

/** JSON state file tracking which emails have been auto-processed for calendar/reminders */
export const CALENDAR_STATE_FILE = path.join(xdg.state, 'calendar-processed.json');

/** Last seen IMAP UID per watched account and folder. */
export const WATCHER_STATE_FILE = path.join(xdg.state, 'watcher-state.json');

/**
 * Local mirror of server-side mail (envelopes, flags, bodies, search index).
 *
 * Lives under the cache directory because it is entirely regenerable — every
 * row can be re-fetched from IMAP. Deleting it costs time, never data.
 */
export const CACHE_DB = path.join(xdg.cache, 'cache.db');

/**
 * Queued local writes awaiting replay against the server.
 *
 * Lives under the *state* directory, not the cache: it holds user intent that
 * exists nowhere else until it has been flushed. Deleting it loses data, so
 * `cache clear` must never touch it.
 */
export const OUTBOX_DB = path.join(xdg.state, 'outbox.db');

/**
 * Local filter rules added with the add_local_rule tool. Kept in the data
 * directory, never in config.toml: tools may write this file, and no tool may
 * write config.toml (where the forwarding allowlist lives).
 */
export const LOCAL_RULES_FILE = path.join(xdg.data, 'local-rules.json');
