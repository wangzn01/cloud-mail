#!/usr/bin/env bash
set -euo pipefail

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

if git remote get-url upstream >/dev/null 2>&1; then
  git remote set-url upstream https://github.com/maillab/cloud-mail.git
else
  git remote add upstream https://github.com/maillab/cloud-mail.git
fi

git fetch --no-tags upstream main

if git merge-base --is-ancestor upstream/main HEAD; then
  echo "code_changed=false" >> "$GITHUB_OUTPUT"
  echo "merged=false" >> "$GITHUB_OUTPUT"
  echo "Upstream is already synchronized."
  exit 0
fi

code_changed=false
if git diff --name-only HEAD upstream/main -- mail-worker mail-vue | grep -q .; then
  code_changed=true
fi

set +e
git merge --no-commit --no-ff upstream/main
merge_status=$?
set -e

if [ "$merge_status" -ne 0 ]; then
  conflict_paths="$(git diff --name-only --diff-filter=U)"
  if [ "$conflict_paths" != ".github/workflows/deploy-cloudflare.yml" ]; then
    git merge --abort
    echo "::error::Upstream merge has conflicts outside the disabled upstream deployment workflow."
    printf '%s\n' "$conflict_paths"
    exit 1
  fi
  git rm -f --ignore-unmatch .github/workflows/deploy-cloudflare.yml
fi

# Keep one deployment path under this fork's control. The upstream workflow
# would otherwise deploy with settings that do not preserve this installation.
git rm -f --ignore-unmatch .github/workflows/deploy-cloudflare.yml
git commit --no-edit

echo "code_changed=$code_changed" >> "$GITHUB_OUTPUT"
echo "merged=true" >> "$GITHUB_OUTPUT"
