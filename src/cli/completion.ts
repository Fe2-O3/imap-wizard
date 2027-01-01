// Adapted from email-mcp (https://github.com/codefuturist/email-mcp), commit e0c6563, LGPL-3.0-or-later.
/**
 * `imap-wizard completion`: prints a script that teaches a shell to complete
 * this command line on Tab.
 *
 * Commands and options are written into the script, so Tab stays fast. Account
 * names are looked up on each Tab through the hidden `__complete` command. They
 * are free text, so every script hands them over quoted: a name such as
 * `$(rm x)` ends up on the command line as text, never as something to run.
 */

interface CommandSpec {
  /** Words that can come right after the command. */
  subs?: readonly string[];
  /** Where an account name fits: as the first argument, or after one of these subcommands. */
  accountArg?: true | readonly string[];
  /** Options; a trailing "=" marks one that takes a value. */
  flags?: readonly string[];
}

export const COMMANDS: Readonly<Record<string, CommandSpec>> = {
  stdio: {},
  http: {
    flags: [
      '--host=',
      '--port=',
      '--path=',
      '--token=',
      '--allowed-hosts=',
      '--insecure',
      '--no-token',
    ],
  },
  account: { subs: ['list', 'add', 'edit', 'delete'], accountArg: ['edit', 'delete'] },
  setup: {},
  test: { accountArg: true },
  install: { subs: ['status', 'remove'] },
  tools: { subs: ['show', 'set', 'reset'] },
  config: { subs: ['show', 'edit', 'validate', 'path', 'init'] },
  keychain: { subs: ['status', 'migrate', 'remove'], accountArg: ['remove'] },
  scheduler: { subs: ['check', 'list', 'install', 'uninstall', 'status'] },
  list: {
    flags: ['--account=', '--mailbox=', '--limit=', '--page=', '--unread', '--search=', '--json'],
  },
  read: { flags: ['--account=', '--mailbox=', '--mark-read', '--json'] },
  search: { flags: ['--account=', '--mailbox=', '--limit=', '--json'] },
  mailboxes: { flags: ['--account=', '--json'] },
  flag: { flags: ['--off', '--account=', '--mailbox='] },
  delete: { flags: ['--yes', '--account=', '--mailbox='] },
  attach: { flags: ['--account=', '--mailbox=', '--occurrence='] },
  reply: {
    flags: ['--body=', '--all', '--html', '--attach=', '--account=', '--mailbox='],
  },
  send: {
    flags: [
      '--to=',
      '--subject=',
      '--body=',
      '--cc=',
      '--bcc=',
      '--html',
      '--attach=',
      '--account=',
    ],
  },
  notify: { subs: ['test', 'status'] },
  completion: { subs: ['zsh', 'bash', 'fish'] },
  help: {},
};

const ACCOUNTS = 'imap-wizard __complete accounts 2>/dev/null';
const commandWords = Object.keys(COMMANDS).join(' ');
const flagWords = ({ flags = [] }: CommandSpec): string =>
  flags.map((flag) => flag.replace('=', '')).join(' ');

/** The `case` branches shared by bash and zsh, which count words from 0 and from 1. */
function caseBranches(shell: { first: number; word: (n: number) => string; offer: string }) {
  const { first, word, offer } = shell;
  return Object.entries(COMMANDS)
    .map(([command, spec]) => {
      const lines: string[] = [];
      if (spec.subs) lines.push(`(( pos == ${first} )) && ${offer} ${spec.subs.join(' ')}`);
      if (spec.accountArg === true) {
        lines.push(`(( pos == ${first} )) && _imap_wizard_accounts`);
      } else if (spec.accountArg) {
        const after = spec.accountArg.map((sub) => `${word(first)} == ${sub}`).join(' || ');
        lines.push(`(( pos == ${first + 1} )) && [[ ${after} ]] && _imap_wizard_accounts`);
      }
      if (spec.flags) lines.push(`${offer} ${flagWords(spec)}`);
      return lines.length > 0 ? `    ${command})\n      ${lines.join('\n      ')}\n      ;;` : '';
    })
    .filter(Boolean)
    .join('\n');
}

// Kept to what bash 3.2 knows, the version macOS ships.
const bashScript = (): string => `# imap-wizard shell completion (bash)
_imap_wizard_offer() {
  COMPREPLY+=( $(compgen -W "$*" -- "$cur") )
}
_imap_wizard_accounts() {
  local name quoted
  while IFS= read -r name; do
    # bash puts a match on the command line as it is, so it must be quoted here.
    printf -v quoted '%q' "$name"
    if [[ "$name" == "$cur"* || "$quoted" == "$cur"* ]]; then COMPREPLY+=( "$quoted" ); fi
  done < <(${ACCOUNTS})
}
_imap_wizard() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" pos=$COMP_CWORD
  COMPREPLY=()
  case "\${COMP_WORDS[COMP_CWORD-1]}" in
    --account) _imap_wizard_accounts; return ;;
    --attach) COMPREPLY=( $(compgen -f -- "$cur") ); return ;;
  esac
  if (( pos == 1 )); then
    _imap_wizard_offer ${commandWords}
    return
  fi
  case "\${COMP_WORDS[1]}" in
${caseBranches({ first: 2, word: (n) => `"\${COMP_WORDS[${n}]}"`, offer: '_imap_wizard_offer' })}
  esac
}
complete -F _imap_wizard imap-wizard
`;

const zshScript = (): string => `#compdef imap-wizard
# imap-wizard shell completion (zsh)
_imap_wizard_accounts() {
  local -a names
  names=("\${(@f)$(${ACCOUNTS})}")
  # compadd quotes what it inserts.
  compadd -- "\${(@)names:#}"
}
_imap_wizard() {
  local pos=$CURRENT
  case "\${words[CURRENT-1]}" in
    --account) _imap_wizard_accounts; return ;;
    --attach) _files; return ;;
  esac
  if (( pos == 2 )); then
    compadd -- ${commandWords}
    return
  fi
  case "\${words[2]}" in
${caseBranches({ first: 3, word: (n) => `"\${words[${n}]}"`, offer: 'compadd --' })}
  esac
}
if [[ "\${funcstack[1]}" == _imap-wizard ]]; then
  _imap_wizard "$@"
else
  (( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }
  compdef _imap_wizard imap-wizard
fi
`;

function fishScript(): string {
  const rule = (when: string, what: string): string =>
    `complete -c imap-wizard -n '${when}' ${what}`;
  const accounts = `-a '(${ACCOUNTS})'`;
  const rules = Object.entries(COMMANDS).flatMap(([command, spec]) => [
    ...(spec.subs ? [rule(`__imap_wizard_at 2 ${command}`, `-a '${spec.subs.join(' ')}'`)] : []),
    ...(spec.accountArg === true ? [rule(`__imap_wizard_at 2 ${command}`, accounts)] : []),
    ...(Array.isArray(spec.accountArg)
      ? spec.accountArg.map((sub) => rule(`__imap_wizard_at 3 ${command} ${sub}`, accounts))
      : []),
    ...(spec.flags ?? []).map((flag) => {
      const name = flag.replace(/^--|=$/g, '');
      let value = flag.endsWith('=') ? ' -x' : '';
      if (name === 'account') value = ` -x ${accounts}`;
      if (name === 'attach') value = ' -r -F';
      return rule(`__imap_wizard_in ${command}`, `-l ${name}${value}`);
    }),
  ]);
  return `# imap-wizard shell completion (fish)
function __imap_wizard_in
  set -l typed (commandline -opc)
  test "$typed[2]" = "$argv[1]"
end
# True when that many words are typed and the ones after imap-wizard are these.
function __imap_wizard_at
  set -l typed (commandline -opc)
  test (count $typed) -eq $argv[1]; and test "$typed[2..-1]" = "$argv[2..-1]"
end
complete -c imap-wizard -f
complete -c imap-wizard -n 'test (count (commandline -opc)) -eq 1' -a '${commandWords}'
${rules.join('\n')}
`;
}

const SCRIPTS: Readonly<Record<string, () => string>> = {
  zsh: zshScript,
  bash: bashScript,
  fish: fishScript,
};

/** The script for a shell, or undefined for one this cannot complete. */
export function completionScript(shell: string): string | undefined {
  return Object.hasOwn(SCRIPTS, shell) ? SCRIPTS[shell]?.() : undefined;
}

export default function runCompletionCommand(shellArg?: string): void {
  const shell = shellArg ?? process.env.SHELL?.split('/').pop() ?? '';
  const script = completionScript(shell);
  if (script === undefined) {
    console.error(
      `${shell ? `No completion for "${shell}". ` : ''}Usage: imap-wizard completion [zsh|bash|fish]`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(script);
}

/**
 * The hidden helper behind account names. Reads the config file and nothing
 * else: no password command, no Keychain, no connection. Says nothing when it
 * cannot, because whatever it prints lands in the middle of someone's typing.
 */
export async function runCompleteHelper(kind?: string): Promise<void> {
  if (kind !== 'accounts') return;
  try {
    const { loadRawConfig } = await import('../config/loader.js');
    const { accounts } = await loadRawConfig();
    // One name per line, so a name with a line break or another control character is left out.
    const names = accounts.map(({ name }) => name).filter((name) => !/\p{Cc}/u.test(name));
    process.stdout.write(names.map((name) => `${name}\n`).join(''));
  } catch {
    // No config, or a broken one: nothing to offer.
  }
}
