#!/usr/bin/env bash
# Safety net: at the end of each Claude turn, commit anything Claude left uncommitted.
# Respects .gitignore, never commits .env files, and does nothing when the tree is clean.
cd "$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0

# Skip while a merge, rebase or cherry-pick is in progress.
gitdir=$(git rev-parse --git-dir)
for f in MERGE_HEAD REBASE_HEAD CHERRY_PICK_HEAD rebase-merge rebase-apply; do
  [ -e "$gitdir/$f" ] && exit 0
done

[ -z "$(git status --porcelain)" ] && exit 0

git add -A
# Never commit secrets, even if a .gitignore is missing.
git diff --cached --name-only | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example$' | while IFS= read -r f; do
  git reset -q -- "$f"
done

git diff --cached --quiet && exit 0

files=$(git diff --cached --name-only | head -n 5 | sed 's#.*/##' | paste -sd, - | sed 's/,/, /g')
count=$(git diff --cached --name-only | wc -l | tr -d ' ')
git commit -q -m "Auto-commit: update ${files}$([ "$count" -gt 5 ] && echo " and $((count - 5)) more")" \
  -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" || exit 0

echo "{\"systemMessage\": \"Auto-committed $count file(s)\"}"
