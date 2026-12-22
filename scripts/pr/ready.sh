#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Passe une PR en « prête » (gh pr ready) et, pour une PR vers develop, ses
# tickets « Closes #N » en « En relecture » dans le Project « Job Tracker ».
# L'automatisation du Project « Pull request linked to
# issue → En relecture » ne fait rien ici : GitHub ne lie une PR à ses
# « Closes #N » que si elle vise la branche par défaut (main), jamais
# develop. Le statut se pose donc ici, au moment où la PR est soumise à la
# relecture humaine.
#
# - PR en brouillon : gh pr ready ; déjà prête : message, rien à faire ;
#   fermée, mergée ou venant d'un fork : refus (code 1).
# - Base develop : chaque ticket Closes/Fixes/Resolves #N du corps passe en
#   « En relecture », sauf s'il y est déjà ou s'il est « Fait » (laissé tel
#   quel, message). Base task/* ou main : la PR seulement.
# - Le statut est un plus (même mécanique que scripts/pr/new-task.sh, dans
#   scripts/pr/lib/project-status.sh) : sans scope `project` sur le jeton
#   gh, sans Project ou sans option, ou si une commande gh échoue, un
#   message le dit et le script sort 0 ; la PR prête est le résultat
#   principal.
#
#   scripts/pr/ready.sh <numéro de PR>
set -euo pipefail

# set_project_status, status_skipped, constantes du Project ;
# closing_issue_numbers, read_issue.
# shellcheck source=lib/project-status.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/project-status.sh"
# shellcheck source=lib/closing-issues.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/closing-issues.sh"

pr="${1:?numéro de PR}"
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
info="$(gh pr view "$pr" --repo "$repo" --json baseRefName,body,isCrossRepository,isDraft,state,title)"
base="$(jq -r .baseRefName <<<"$info")"
state="$(jq -r .state <<<"$info")"
[[ "$state" == "OPEN" ]] || { echo "PR #$pr n'est pas ouverte (état : $state)" >&2; exit 1; }
# Dépôt public : le « Closes #N » d'un fork ne doit pas bouger nos tickets.
[[ "$(jq -r .isCrossRepository <<<"$info")" == "false" ]] || { echo "PR #$pr : vient d'un fork (ou origine inconnue), jamais traitée par ce script" >&2; exit 1; }

if [[ "$(jq -r .isDraft <<<"$info")" == "true" ]]; then
  gh pr ready "$pr" --repo "$repo"
  echo "PR #$pr passée en « prête » : $(jq -r .title <<<"$info")"
else
  echo "PR #$pr déjà prête : $(jq -r .title <<<"$info")"
fi

[[ "$base" == "develop" ]] || exit 0

# Tickets de la PR en « En relecture ». Appel en « || » : set -e y est
# suspendu, chaque échec est un message.
review_tickets() {
  local numbers number
  numbers="$(closing_issue_numbers "$(jq -r '.body // ""' <<<"$info")")"
  if [[ -z "$numbers" ]]; then
    echo "Aucun « Closes #N » dans la PR #$pr : aucun ticket à passer « $status_in_review »." >&2
    return 0
  fi
  while read -r number; do
    echo "Ticket #$number :"
    if ! read_issue "$number" "$repo"; then
      status_skipped "$status_in_review" "$issue_error"; continue
    fi
    if [[ "$issue_state" != "OPEN" ]]; then
      echo "Ticket #$number déjà dans l'état $issue_state : statut laissé tel quel."; continue
    fi
    set_project_status "$issue_url" "$status_in_review" "$status_done" \
      || status_skipped "$status_in_review" "erreur inattendue"
  done <<<"$numbers"
}
review_tickets || status_skipped "$status_in_review" "erreur inattendue"
