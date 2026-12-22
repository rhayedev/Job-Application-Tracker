#!/usr/bin/env bash
# Attend la fin de tous les checks d'une PR et imprime, au fil de l'eau,
# chaque check terminé et chaque nouvelle remarque de relecture (bots).
# Sort 0 si tout est vert (les checks « skipping » comptent comme verts),
# 1 si un check a échoué, 2 si tout est vert mais qu'une relecture ne s'est
# pas exécutée (claude-code-action saute une PR dont le workflow diffère de
# celui de main : le check reste vert, seule une annotation le dit) ou que
# ses annotations sont illisibles. Utilisé par le release-agent (.claude/agents/release-agent.md)
# à la place d'une boucle improvisée à chaque PR.
#
#   scripts/pr/wait-checks.sh <numéro de PR> [intervalle en s, défaut 60]
set -euo pipefail
pr="${1:?numéro de PR}"
interval="${2:-60}"
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
prev=""
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# Imprime les relectures vertes qui n'ont pas eu lieu, ou dont on ne sait rien.
missing_reviews() {
  local name job titles
  while IFS=$'\t' read -r name job; do
    if ! titles="$(gh api "repos/$repo/check-runs/$job/annotations" --jq '.[].title // empty' 2>/dev/null)"; then
      echo "check $name : vert, mais relecture invérifiable (annotations illisibles)"
    elif grep -q "Relecture non exécutée" <<<"$titles"; then
      echo "check $name : vert, mais relecture non exécutée"
    fi
  done < <(jq -r '.[] | select(.bucket=="pass" and (.name=="review" or .name=="security-review"))
    | [.name, (.link | split("/") | last)] | @tsv' <<<"$1")
}
while true; do
  checks="$(gh pr checks "$pr" --json name,bucket,link 2>/dev/null || echo '[]')"
  cur="$(jq -r '.[] | select(.bucket!="pending") | "check \(.name): \(.bucket)"' <<<"$checks" | sort)"
  comm -13 <(echo "$prev") <(echo "$cur")
  prev="$cur"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  gh api "repos/$repo/pulls/$pr/comments?since=$since" \
    --jq '.[] | select(.user.type=="Bot") | "remarque \(.user.login) \(.path):\(.line): \(.body[0:300] | gsub("\n";" "))"' 2>/dev/null || true
  since="$now"
  if jq -e 'length > 0 and all(.bucket!="pending")' <<<"$checks" >/dev/null; then
    if jq -e 'all(.bucket=="pass" or .bucket=="skipping")' <<<"$checks" >/dev/null; then
      missing="$(missing_reviews "$checks")"
      if [[ -n "$missing" ]]; then
        echo "$missing"
        echo "PR #$pr : checks verts, relecture à faire en local (/cloture § 5)"; exit 2
      fi
      echo "PR #$pr : tous les checks sont verts"; exit 0
    fi
    echo "PR #$pr : au moins un check a échoué"; exit 1
  fi
  sleep "$interval"
done
