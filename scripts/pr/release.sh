#!/usr/bin/env bash
# Ouvre (ou met à jour) la PR de release develop → main, avec la liste des
# PR mergées dans develop depuis la dernière release. Merge en commit de
# merge, via scripts/pr/merge.sh après accord de l'utilisateur.
#
#   scripts/pr/release.sh "<titre court de la release>"
set -euo pipefail
summary="${1:?titre court}"
git fetch -q origin
merged="$(git log --oneline origin/main..origin/develop | grep -oE '#[0-9]+\)$' | tr -d '#)' | sort -un || true)"
lines=""
for n in $merged; do
  title="$(gh pr view "$n" --json title --jq .title)"
  lines="${lines}- #${n} : ${title}
"
done
[[ -n "$lines" ]] || lines="- (aucune PR identifiée dans l’historique)
"
body="## Contenu (depuis la dernière release)

${lines}
Merge en commit de merge, comme les releases précédentes. Nécessaire pour que les actions Claude (relecture de code) tournent avec la version des workflows de \`develop\` : elles exigent un workflow identique à celui de \`main\`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)"
# `--head develop` rend aussi les PR de forks dont la branche s'appelle
# develop : seule une PR de ce dépôt est la release.
existing="$(gh pr list --base main --head develop --state open --json number,isCrossRepository \
  --jq '[.[] | select(.isCrossRepository == false)][0].number // empty')"
if [[ -n "$existing" ]]; then
  gh pr edit "$existing" --title "Release : develop → main ($summary)" --body "$body" >/dev/null
  echo "PR de release #$existing mise à jour"
else
  gh pr create --base main --head develop --title "Release : develop → main ($summary)" --body "$body"
fi
