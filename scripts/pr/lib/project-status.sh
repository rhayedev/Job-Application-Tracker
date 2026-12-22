# shellcheck shell=bash source-path=SCRIPTDIR
# Statut d'un ticket dans le Project « Job Tracker » (n° 4 de rhayedev, créé par scripts/pr/setup-tracker.sh), partagé
# par scripts/pr/new-task.sh (« En cours ») et scripts/pr/ready.sh
# (« En relecture »). Aucune automatisation du Project ne
# réagit à la création d'une branche, ni à une PR vers develop : GitHub ne
# lie une PR à ses « Closes #N » que si elle vise la branche par défaut
# (main). Les scripts posent donc ces deux statuts eux-mêmes.
#
# Le statut est un plus : sans scope `project` sur le jeton gh, sans
# Project ou sans l'option voulue, ou si une commande gh échoue, un message
# le dit sur stderr et la fonction rend la main sans erreur ; le script
# appelant continue.
#
# À sourcer : source "$(dirname "${BASH_SOURCE[0]}")/lib/project-status.sh"
set -euo pipefail

project_owner="rhayedev"
project_number=4
# Éléments lus par gh project item-list : au-delà, l'élément est retrouvé
# par gh project item-add (idempotent). Champs lus par field-list.
project_item_limit=200
project_field_limit=100
# Statuts du champ Status, lus par les scripts appelants (d'où SC2034).
# shellcheck disable=SC2034
status_in_progress="En cours"
# shellcheck disable=SC2034
status_in_review="En relecture"
# shellcheck disable=SC2034
status_done="Fait"

# Lance gh : sortie standard dans $gh_out, erreur dans $gh_err, code de
# retour de gh.
gh_capture() {
  local err_file rc=0
  err_file="$(mktemp)"
  gh_out="$(gh "$@" 2>"$err_file")" || rc=$?
  gh_err="$(cat "$err_file")"
  rm -f "$err_file"
  return "$rc"
}

# Raison lisible d'un échec de gh_capture ($1 : la commande, pour le message).
gh_failure() {
  if grep -q "missing required scopes" <<<"$gh_err"; then
    echo "le jeton gh n'a pas le scope project (gh auth refresh -s project,read:project)"
  else
    local first_line
    first_line="$(head -n 1 <<<"$gh_err")"
    echo "$1 a échoué (${first_line:-sans message})"
  fi
}

# status_skipped <statut visé> <raison>
status_skipped() {
  echo "Statut « $1 » non posé dans le Project n° $project_number : $2. À régler à la main si besoin." >&2
}

# set_project_status <url de l'issue> <statut visé> [statut protégé…]
# Passe l'issue dans le statut visé. Un ticket déjà dans un statut protégé
# n'est pas ramené en arrière (« En cours » ne remplace ni « En relecture »
# ni « Fait » ; « En relecture » ne remplace pas « Fait »). Ne fait jamais
# échouer l'appelant : chaque échec imprime un message et rend la main.
# Appeler en « set_project_status … || status_skipped … "erreur inattendue" » :
# set -e y est suspendu, une sortie inattendue (jq sur une réponse
# illisible…) devient un message au lieu d'un arrêt.
set_project_status() {
  local url="$1" target="$2" item_id status project_id field_id option_id protected
  shift 2
  if ! gh_capture project item-list "$project_number" --owner "$project_owner" --format json --limit "$project_item_limit"; then
    status_skipped "$target" "$(gh_failure "gh project item-list")"; return 0
  fi
  item_id="$(jq -r --arg url "$url" '[.items[] | select(.content.url == $url)][0].id // empty' <<<"$gh_out" 2>/dev/null)"
  status="$(jq -r --arg url "$url" '[.items[] | select(.content.url == $url)][0].status // empty' <<<"$gh_out" 2>/dev/null)"
  if [[ -z "$item_id" ]]; then
    # Absent (auto-ajout éteint, ou au-delà des premiers éléments) :
    # item-add est idempotent et rend l'id de l'élément, nouveau ou non.
    if ! gh_capture project item-add "$project_number" --owner "$project_owner" --url "$url" --format json; then
      status_skipped "$target" "$(gh_failure "gh project item-add")"; return 0
    fi
    item_id="$(jq -r '.id // empty' <<<"$gh_out" 2>/dev/null)"
    [[ -n "$item_id" ]] || { status_skipped "$target" "id de l'élément introuvable après gh project item-add"; return 0; }
    echo "Ticket ajouté au Project n° $project_number."
  fi
  if [[ "$status" == "$target" ]]; then
    echo "Ticket déjà « $target » dans le Project."; return 0
  fi
  for protected in "$@"; do
    if [[ "$status" == "$protected" ]]; then
      echo "Ticket « $status » dans le Project : statut laissé tel quel."; return 0
    fi
  done
  if ! gh_capture project field-list "$project_number" --owner "$project_owner" --format json --limit "$project_field_limit"; then
    status_skipped "$target" "$(gh_failure "gh project field-list")"; return 0
  fi
  field_id="$(jq -r '[.fields[] | select(.name == "Status")][0].id // empty' <<<"$gh_out" 2>/dev/null)"
  option_id="$(jq -r --arg o "$target" '[.fields[] | select(.name == "Status")][0].options // [] | map(select(.name == $o))[0].id // empty' <<<"$gh_out" 2>/dev/null)"
  [[ -n "$field_id" ]] || { status_skipped "$target" "champ Status introuvable"; return 0; }
  [[ -n "$option_id" ]] || { status_skipped "$target" "option « $target » introuvable dans le champ Status"; return 0; }
  if ! gh_capture project view "$project_number" --owner "$project_owner" --format json --jq .id; then
    status_skipped "$target" "$(gh_failure "gh project view")"; return 0
  fi
  project_id="$gh_out"
  [[ -n "$project_id" ]] || { status_skipped "$target" "id du Project introuvable"; return 0; }
  if ! gh_capture project item-edit --project-id "$project_id" --id "$item_id" \
      --field-id "$field_id" --single-select-option-id "$option_id"; then
    status_skipped "$target" "$(gh_failure "gh project item-edit")"; return 0
  fi
  echo "Ticket passé « $target » dans le Project n° $project_number (avant : ${status:-sans statut})."
}
