#!/usr/bin/env bash
# Runs each job in .luna/jobs through Codex with gpt-6-luna, commits each one,
# and pushes the branch luna/parity. Run it again to continue where it stopped.
# Luna can write only inside this clone (and temp folders) and has no network.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
MODEL=gpt-6-luna

for tool in git gh codex pnpm node; do
  command -v "$tool" >/dev/null || { echo "Missing: $tool"; exit 1; }
done

if git show-ref --verify --quiet refs/heads/luna/parity; then
  git checkout -q luna/parity
else
  git checkout -q -b luna/parity
fi || exit 1
if [ -n "$(git status --porcelain)" ]; then
  echo "There are uncommitted changes here, from a job that was stopped."
  echo "Look at them with: git -C '$ROOT' status"
  echo "To throw them away and redo that job: git -C '$ROOT' stash -u"
  exit 1
fi

[ -d ../mailoo ] || git clone -q https://github.com/Bitfloo/mailoo ../mailoo || exit 1
[ -d ../email-mcp ] || git clone -q https://github.com/codefuturist/email-mcp ../email-mcp || exit 1
# --ignore-scripts also leaves this clone's git hooks out: these are raw
# commits that get reviewed and re-committed with the hooks on.
pnpm install --frozen-lockfile --ignore-scripts || exit 1

push() {
  git -c credential.helper='!gh auth git-credential' push -q -u origin luna/parity
}

failed=""
for job in .luna/jobs/*.md; do
  name=$(basename "$job" .md)
  if git log --format=%s | grep -xF "feat: luna $name" >/dev/null; then
    echo "== $name: already done"
    continue
  fi
  echo "== $name"
  if cat .luna/rules.md "$job" | codex exec -m "$MODEL" -s workspace-write -C "$ROOT" \
      -o "../$name.summary.txt" - ; then
    if [ -z "$(git status --porcelain)" ]; then
      echo "== $name: no changes made"; failed="$failed $name"; continue
    fi
    git add -A
    { echo "feat: luna $name"; echo; cat "../$name.summary.txt" 2>/dev/null; } | git commit -q -F - || exit 1
    push || echo "== push failed; the commit is kept and the next push includes it"
  else
    echo "== $name: Codex stopped with an error"
    if [ -n "$(git status --porcelain)" ]; then git stash push -q -u -m "unfinished $name"; fi
    failed="$failed $name"
  fi
done

if ! push; then
  echo; echo "NOT PUSHED. Work is committed in $ROOT on luna/parity. Run this again to retry."; exit 1
fi
echo
if [ -n "$failed" ]; then echo "Pushed, but these did not finish:$failed. Run this again to retry them."; exit 1; fi
echo "All jobs done and pushed to luna/parity."
