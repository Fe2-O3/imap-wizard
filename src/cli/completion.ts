// Adapted from email-mcp (https://github.com/codefuturist/email-mcp), commit e0c6563, LGPL-3.0-or-later.

type Shell = 'zsh' | 'bash' | 'fish';

const COMMANDS = [
  'stdio',
  'http',
  'account',
  'setup',
  'test',
  'install',
  'tools',
  'config',
  'keychain',
  'scheduler',
  'list',
  'read',
  'search',
  'mailboxes',
  'flag',
  'delete',
  'attach',
  'reply',
  'send',
  'notify',
  'completion',
  'help',
];

const SUBCOMMANDS: Record<string, string[]> = {
  account: ['list', 'add', 'edit', 'delete'],
  install: ['status', 'remove'],
  tools: ['show', 'set', 'reset'],
  config: ['show', 'edit', 'validate', 'path', 'init'],
  keychain: ['status', 'migrate', 'remove'],
  scheduler: ['check', 'list', 'install', 'uninstall', 'status'],
  notify: ['test', 'status'],
  completion: ['zsh', 'bash', 'fish'],
};

const FLAGS: Record<string, string[]> = {
  http: ['--host', '--port', '--path', '--token', '--allowed-hosts', '--insecure', '--no-token'],
  list: ['--account', '--mailbox', '--limit', '--page', '--unread', '--search', '--json'],
  read: ['--account', '--mailbox', '--mark-read', '--json'],
  search: ['--account', '--mailbox', '--limit', '--json'],
  mailboxes: ['--account', '--json'],
  flag: ['--off', '--account', '--mailbox', '--occurrence'],
  delete: ['--yes', '--account', '--mailbox', '--occurrence'],
  attach: ['--account', '--mailbox', '--occurrence'],
  reply: ['--body', '--all', '--html', '--attach', '--account'],
  send: ['--to', '--subject', '--body', '--cc', '--bcc', '--html', '--attach'],
};

export function completionCandidates(
  kind: string,
  config?: { accounts: readonly { name: string }[] },
): string[] {
  if (kind !== 'accounts') return [];
  return config?.accounts.map(({ name }) => name) ?? [];
}

const bashScript = (): string => `# imap-wizard shell completion (bash)
_imap_wizard() {
  local cur cmd sub candidate
  cur="\${COMP_WORDS[COMP_CWORD]}"
  cmd="\${COMP_WORDS[1]}"
  sub="\${COMP_WORDS[2]}"
  COMPREPLY=()
  if (( COMP_CWORD == 1 )); then
    COMPREPLY=( $(compgen -W '${COMMANDS.join(' ')}' -- "$cur") )
    return
  fi
  local -a choices=()
  case "$cmd" in
${Object.entries(SUBCOMMANDS)
  .filter(([command]) => command !== 'account')
  .map(
    ([command, subs]) => `    ${command})
      if (( COMP_CWORD == 2 )); then choices=( ${subs.join(' ')} ); fi
      ;;`,
  )
  .join('\n')}
${Object.entries(FLAGS)
  .map(([command, flags]) => `    ${command}) choices=( ${flags.join(' ')} ) ;;`)
  .join('\n')}
    account)
      if (( COMP_CWORD == 2 )); then choices=( list add edit delete ); fi
      if (( COMP_CWORD == 3 )) && [[ "$sub" == edit || "$sub" == delete ]]; then
        while IFS= read -r candidate; do
          [[ "$candidate" == "$cur"* ]] && COMPREPLY+=( "$candidate" )
        done < <(imap-wizard __complete accounts 2>/dev/null)
      fi
      ;;
    test)
      while IFS= read -r candidate; do
        [[ "$candidate" == "$cur"* ]] && COMPREPLY+=( "$candidate" )
      done < <(imap-wizard __complete accounts 2>/dev/null)
      ;;
  esac
  if [[ "\${COMP_WORDS[COMP_CWORD-1]}" == --account ]]; then
    while IFS= read -r candidate; do
      [[ "$candidate" == "$cur"* ]] && COMPREPLY+=( "$candidate" )
    done < <(imap-wizard __complete accounts 2>/dev/null)
    return
  fi
  if (( \${#COMPREPLY[@]} == 0 )); then
    for candidate in "\${choices[@]}"; do [[ "$candidate" == "$cur"* ]] && COMPREPLY+=( "$candidate" ); done
  fi
}
complete -F _imap_wizard imap-wizard
`;

const zshScript = (): string => `#compdef imap-wizard
_imap_wizard() {
  local -a commands
  commands=(${COMMANDS.map((x) => `'${x}'`).join(' ')})
  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi
  case $words[1] in
${Object.entries(SUBCOMMANDS)
  .map(
    ([command, subs]) => `    ${command})
      if (( CURRENT == 3 )); then _values '${command} subcommand' ${subs.map((x) => `'${x}'`).join(' ')}; fi
      ;;`,
  )
  .join('\n')}
  esac
  if { [[ $words[1] == test ]] || [[ $words[1] == account && $words[2] == (edit|delete) ]]; } && (( CURRENT == 3 )); then
    local -a accounts
    accounts=(\${(f)"$(imap-wizard __complete accounts 2>/dev/null)"})
    _describe 'account' accounts
    return
  fi
  if [[ $words[CURRENT-1] == --account ]]; then
    local -a accounts
    accounts=(\${(f)"$(imap-wizard __complete accounts 2>/dev/null)"})
    _describe 'account' accounts
    return
  fi
  case $words[1] in
${Object.entries(FLAGS)
  .map(
    ([command, flags]) =>
      `    ${command}) _values '${command} option' ${flags.map((x) => `'${x}'`).join(' ')} ;;`,
  )
  .join('\n')}
  esac
}
compdef _imap_wizard imap-wizard
`;

const fishQuote = (value: string): string =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const fishScript = (): string =>
  `${[
    'complete -c imap-wizard -f',
    ...COMMANDS.map(
      (command) => `complete -c imap-wizard -n '__fish_use_subcommand' -a ${fishQuote(command)}`,
    ),
    ...Object.entries(SUBCOMMANDS).flatMap(([command, subs]) =>
      subs.map(
        (sub) =>
          `complete -c imap-wizard -n '__fish_seen_subcommand_from ${command}' -a ${fishQuote(sub)}`,
      ),
    ),
    ...Object.entries(FLAGS).flatMap(([command, flags]) =>
      flags.map(
        (flag) =>
          `complete -c imap-wizard -n '__fish_seen_subcommand_from ${command}' -l ${flag.slice(2)}`,
      ),
    ),
    `complete -c imap-wizard -n '__fish_seen_subcommand_from test; and not __fish_seen_subcommand_from --account --mailbox --limit --page --unread --search --json' -a '(imap-wizard __complete accounts 2>/dev/null)'`,
    `complete -c imap-wizard -n '__fish_seen_subcommand_from account; and __fish_seen_subcommand_from edit delete' -a '(imap-wizard __complete accounts 2>/dev/null)'`,
    `complete -c imap-wizard -n '__fish_seen_argument --account' -a '(imap-wizard __complete accounts 2>/dev/null)'`,
  ].join('\n')}\n`;

export function generateCompletion(shell: Shell): string {
  if (shell === 'bash') return bashScript();
  if (shell === 'fish') return fishScript();
  return zshScript();
}

export default function runCompletionCommand(shellArg?: string): void {
  const shell = (shellArg ?? process.env.SHELL?.split('/').pop()) as Shell | undefined;
  if (shell !== 'bash' && shell !== 'fish' && shell !== 'zsh') {
    process.stderr.write('Usage: imap-wizard completion [zsh|bash|fish]\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(generateCompletion(shell));
}
