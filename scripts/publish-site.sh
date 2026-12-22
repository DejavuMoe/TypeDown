#!/usr/bin/env bash
# Puts dist/site on the branch `site`, which Cloudflare Pages serves. The branch is always one commit with no parent,
# pushed over the one before it, so the installers it carries never pile up in the repository.
#   scripts/publish-site.sh <remote>
set -euo pipefail
remote="${1:?Usage: publish-site.sh <remote>}"
cd dist/site
version="$(cat latest-version.txt)"
rm -rf .git
git init -q -b site
git add -A
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -q -m "site: TypeDown $version"
git push -q --force "$remote" site:site
rm -rf .git
echo "Pushed the site of TypeDown $version"
