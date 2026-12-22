#!/usr/bin/env bash
# Attend la fin de tous les checks d'une PR et imprime, au fil de l'eau,
# chaque check terminé et chaque nouvelle remarque de relecture (bots).
# Utilisé par le release-agent (.claude/agents/release-agent.md) à la place
# d'une boucle improvisée à chaque PR.
#
# Sort :
# - 0 si tout est vert (les checks « skipping » comptent comme verts), dont
#   un check ci réussi pour la PR (événement pull_request) : juste après
#   l'ouverture, seul celui du push de la branche peut exister ;
# - 1 si un check a échoué (message sur stdout), ou s'il est impossible de
#   conclure (message sur stderr) : ci de la PR sauté, ou pas encore apparu
#   après le délai donné, compté depuis le lancement ;
# - 2 si tout est vert mais qu'une relecture ne s'est pas exécutée
#   (claude-code-action saute une PR dont le workflow diffère de celui de
#   main : le check reste vert, seule une annotation le dit) ou que ses
#   annotations sont illisibles.
#
#   scripts/pr/wait-checks.sh <numéro de PR> [intervalle en s, défaut 60] [délai d'apparition de ci en s, défaut 600]
set -euo pipefail
pr="${1:?numéro de PR}"
interval="${2:-60}"
appear_limit="${3:-600}"
# Vérifié ici : une valeur illisible rendrait la limite sans effet.
[[ "$appear_limit" =~ ^(0|[1-9][0-9]*)$ ]] || { echo "délai d'apparition de ci : nombre entier de secondes attendu, pas « $appear_limit »" >&2; exit 1; }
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
  checks="$(gh pr checks "$pr" --json name,bucket,event,link 2>/dev/null || echo '[]')"
  cur="$(jq -r '.[] | select(.bucket!="pending") | "check \(.name): \(.bucket)"' <<<"$checks" | sort)"
  comm -13 <(echo "$prev") <(echo "$cur")
  prev="$cur"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  gh api "repos/$repo/pulls/$pr/comments?since=$since" \
    --jq '.[] | select(.user.type=="Bot") | "remarque \(.user.login) \(.path):\(.line): \(.body[0:300] | gsub("\n";" "))"' 2>/dev/null || true
  since="$now"
  # État du check ci de la PR, « absent » tant que GitHub ne l'a pas créé.
  pr_ci="$(jq -r 'map(select(.name=="ci" and .event=="pull_request") | .bucket)
    | if any(.=="pass") then "pass" else .[0] // "absent" end' <<<"$checks")"
  if jq -e 'length > 0 and all(.bucket!="pending")' <<<"$checks" >/dev/null; then
    if jq -e 'any(.bucket!="pass" and .bucket!="skipping")' <<<"$checks" >/dev/null; then
      echo "PR #$pr : au moins un check a échoué"; exit 1
    fi
    if [[ "$pr_ci" == "skipping" ]]; then
      echo "PR #$pr : check ci de la PR sauté, rien ne prouve qu'elle est verte" >&2; exit 1
    fi
    if [[ "$pr_ci" == "pass" ]]; then
      missing="$(missing_reviews "$checks")"
      if [[ -n "$missing" ]]; then
        echo "$missing"
        echo "PR #$pr : checks verts, relecture à faire en local (/cloture § 5)"; exit 2
      fi
      echo "PR #$pr : tous les checks sont verts"; exit 0
    fi
  fi
  if [[ "$pr_ci" == "absent" ]] && ((SECONDS >= appear_limit)); then
    only_push=""
    if jq -e 'any(.name=="ci")' <<<"$checks" >/dev/null; then only_push=" (seul le ci du push existe)"; fi
    echo "PR #$pr : aucun check ci de la PR après $appear_limit s$only_push. PR en conflit avec sa base, ou run en attente d'approbation ?" >&2
    exit 1
  fi
  sleep "$interval"
done
