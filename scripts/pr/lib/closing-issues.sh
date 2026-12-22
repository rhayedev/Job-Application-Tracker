# shellcheck shell=bash source-path=SCRIPTDIR
# Tickets fermés par une PR (« Closes #N »), partagé par scripts/pr/merge.sh
# (fermeture au merge dans develop) et scripts/pr/ready.sh (« En relecture »
# au passage en prête). GitHub n'interprète ces mots-clés que
# pour une PR vers la branche par défaut (main) : vers develop, la PR n'est
# liée à aucun ticket (closingIssuesReferences vide), rien ne se ferme ni
# ne bouge dans le Project. Les scripts relisent donc le corps de la PR eux-mêmes.
#
# À sourcer : source "$(dirname "${BASH_SOURCE[0]}")/lib/closing-issues.sh"
# (source aussi lib/project-status.sh pour gh_capture et gh_failure).
set -euo pipefail

# shellcheck source=project-status.sh
source "$(dirname "${BASH_SOURCE[0]}")/project-status.sh"

# closing_issue_numbers [corps] : numéros des tickets cités par un mot-clé
# de fermeture GitHub (close, closes, closed, fix, fixes, fixed, resolve,
# resolves, resolved ; casse indifférente ; deux-points facultatif), un par
# ligne, dédoublonnés, triés. Corps en argument, sinon lu sur stdin. Les
# références à un autre dépôt (owner/repo#N) sont ignorées : le mot-clé
# doit être suivi directement de #N.
closing_issue_numbers() {
  local body
  if (($# > 0)); then body="$1"; else body="$(cat)"; fi
  perl -ne 'while (/(?<![\w\/])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+#(\d+)(?![\w\/])/gi) { print "$1\n" }' <<<"$body" \
    | sort -nu
}

# read_issue <numéro> <dépôt> : vérifie que le numéro est une issue (gh
# issue view répond aussi pour une PR) et pose $issue_url, $issue_state.
# En échec, rend 1 et pose $issue_error (raison lisible), sans rien imprimer.
read_issue() {
  issue_url="" issue_state="" issue_error=""
  if ! gh_capture issue view "$1" --repo "$2" --json state,url; then
    issue_error="$(gh_failure "gh issue view")"; return 1
  fi
  issue_url="$(jq -r '.url // empty' <<<"$gh_out" 2>/dev/null)" || true
  # Variables de sortie, lues par l'appelant (d'où SC2034).
  # shellcheck disable=SC2034
  issue_state="$(jq -r '.state // empty' <<<"$gh_out" 2>/dev/null)" || true
  if [[ "$issue_url" != */issues/* ]]; then
    # shellcheck disable=SC2034
    issue_error="#$1 n'est pas une issue (${issue_url:-réponse illisible})"; return 1
  fi
}
