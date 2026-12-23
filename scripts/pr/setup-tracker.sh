#!/usr/bin/env bash
# Prépare le suivi par ticket côté GitHub : labels
# du dépôt, Project utilisateur « Job Tracker » lié au dépôt, statuts Backlog,
# Prêt, En cours, En relecture, Fait. Idempotent : ne crée que ce qui
# manque, ne réécrit les statuts que s'ils diffèrent (et jamais si des
# éléments du Project en perdraient la valeur).
#
# Le jeton gh doit avoir le scope `project` :
#   gh auth refresh -s project,read:project
#
#   scripts/pr/setup-tracker.sh [--dry-run]
#   --dry-run : lit l'état actuel, imprime les commandes d'écriture au lieu
#               de les exécuter.
set -euo pipefail

owner="rhayedev"
repo="rhayedev/Job-Application-Tracker"
project_title="Job Tracker"

dry_run=false
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=true ;;
  *) echo "usage : scripts/pr/setup-tracker.sh [--dry-run]" >&2; exit 2 ;;
esac

# Écriture : exécutée, ou imprimée en --dry-run.
run() {
  if $dry_run; then
    # Citation lisible (printf %q abîme les caractères accentués selon
    # la locale) : chaque argument entre apostrophes simples.
    local arg q="'" line="[dry-run]"
    for arg in "$@"; do
      line+=" $q${arg//$q/$q\\$q$q}$q"
    done
    printf '%s\n' "$line"
  else
    "$@"
  fi
}

scope_message="Le jeton gh n'a pas le scope project. Lancer : gh auth refresh -s project,read:project"

has_project_scope() {
  local status
  status="$(gh auth status --hostname github.com 2>&1 || true)"
  if grep -q "Token scopes:" <<<"$status"; then
    grep "Token scopes:" <<<"$status" | grep -q "'project'"
  else
    # Jeton sans liste de scopes (GH_TOKEN, jeton fin) : on essaie.
    gh project list --owner "$owner" --limit 1 >/dev/null 2>&1
  fi
}

project_scope=true
has_project_scope || project_scope=false
if ! $project_scope && ! $dry_run; then
  echo "$scope_message" >&2
  exit 1
fi

# --- Labels ---------------------------------------------------------------
# nom|couleur|description
labels=(
  "tâche|1D76DB|Ticket suivi dans le Project Job Tracker (branche task/N-…)"
  "thème:domaine|D4C5F9|packages/core : entité, value objects, use cases, ports"
  "thème:backend|5319E7|packages/infrastructure et apps/api-nest"
  "thème:next|BFDADC|apps/web-next : React, Server Actions, Storybook"
  "thème:angular|C2E0C6|apps/web-angular : client HTTP d'api-nest, Storybook"
  "thème:design|F9D0C4|packages/design-tokens, design system"
  "thème:infra|FEF2C0|CI, déploiement, Docker, tunnel, runners"
  "thème:produit|C5DEF5|Parcours, priorités, décisions produit"
  "priorité:haute|B60205|À traiter avant le reste"
  "priorité:normale|FBCA04|Dans l'ordre de la file"
  "priorité:basse|0E8A16|Quand le reste est fait"
  # Plan technique validé avant la branche. Nom en dur, à changer
  # ensemble : ici et plan_label de scripts/pr/new-task.sh.
  "plan-validé|0E8A16|Plan technique du plan-agent validé par l'utilisateur, la branche task/N peut être créée"
)

existing_labels="$(gh label list --repo "$repo" --limit 500 --json name --jq '.[].name')"
for entry in "${labels[@]}"; do
  IFS='|' read -r name color description <<<"$entry"
  if grep -qxF -- "$name" <<<"$existing_labels"; then
    echo "label présent : $name"
  else
    run gh label create "$name" --repo "$repo" --color "$color" --description "$description"
  fi
done

# --- Project --------------------------------------------------------------
if ! $project_scope; then
  echo "$scope_message" >&2
  echo "[dry-run] arrêt avant le Project : en exécution réelle, le script s'arrêterait au début." >&2
  exit 0
fi

number="$(gh project list --owner "$owner" --limit 100 --format json \
  --jq "[.projects[] | select(.title == \"$project_title\")][0].number // empty")"
if [[ -z "$number" ]]; then
  if $dry_run; then
    run gh project create --owner "$owner" --title "$project_title"
    echo "[dry-run] Project absent : liaison et statuts à faire après sa création." >&2
    exit 0
  fi
  number="$(gh project create --owner "$owner" --title "$project_title" --format json --jq .number)"
  echo "Project créé : $project_title (n° $number)"
else
  echo "Project présent : $project_title (n° $number)"
fi

# Liaison au dépôt, seulement si absente.
# shellcheck disable=SC2016 # variables GraphQL, pas des variables shell
linked="$(gh api graphql -f query='
  query($owner: String!, $number: Int!) {
    user(login: $owner) { projectV2(number: $number) {
      repositories(first: 50) { nodes { nameWithOwner } } } }
  }' -F owner="$owner" -F number="$number" \
  --jq '.data.user.projectV2.repositories.nodes[].nameWithOwner')"
if grep -qxF -- "$repo" <<<"$linked"; then
  echo "Project déjà lié à $repo"
else
  run gh project link "$number" --owner "$owner" --repo "$repo"
fi

# Statuts : options du champ « Status » remplacées par les nôtres.
wanted_names='["Backlog","Prêt","En cours","En relecture","Fait"]'
wanted_options='[
  {"name":"Backlog","color":"GRAY","description":"Pas encore cadré"},
  {"name":"Prêt","color":"BLUE","description":"Cadré, prêt à démarrer"},
  {"name":"En cours","color":"YELLOW","description":"Branche de ticket ouverte"},
  {"name":"En relecture","color":"PURPLE","description":"PR finale vers develop ouverte"},
  {"name":"Fait","color":"GREEN","description":"Mergé dans develop"}
]'
fields="$(gh project field-list "$number" --owner "$owner" --limit 100 --format json)"
status_field="$(jq -c '[.fields[] | select(.name == "Status")][0] // empty' <<<"$fields")"
statut_field="$(jq -c '[.fields[] | select(.name == "Statut")][0] // empty' <<<"$fields")"

create_statut_field() {
  if [[ -n "$statut_field" ]]; then
    echo "champ Statut déjà présent"
    return
  fi
  run gh project field-create "$number" --owner "$owner" --name Statut \
    --data-type SINGLE_SELECT \
    --single-select-options "Backlog,Prêt,En cours,En relecture,Fait"
  echo "Repli : champ « Statut » créé à côté de « Status » (vues et automatisations à pointer dessus)."
}

if [[ -z "$status_field" ]]; then
  echo "Champ Status introuvable."
  create_statut_field
elif jq -e --argjson w "$wanted_names" '[.options[].name] == $w' <<<"$status_field" >/dev/null; then
  echo "Statuts déjà en place : Backlog, Prêt, En cours, En relecture, Fait"
else
  # Remplacer les options efface la valeur Status des éléments existants :
  # on ne le fait que sur un Project vide.
  items="$(gh project view "$number" --owner "$owner" --format json --jq '.items.totalCount')"
  if [[ "$items" != "0" ]]; then
    echo "Le Project contient $items éléments : statuts non remplacés (leur valeur serait perdue). À faire à la main dans l'interface." >&2
    exit 1
  fi
  field_id="$(jq -r .id <<<"$status_field")"
  body="$(jq -n --arg field "$field_id" --argjson opts "$wanted_options" '{
    query: "mutation($field: ID!, $opts: [ProjectV2SingleSelectFieldOptionInput!]!) { updateProjectV2Field(input: {fieldId: $field, singleSelectOptions: $opts}) { projectV2Field { ... on ProjectV2SingleSelectField { options { name } } } } }",
    variables: { field: $field, opts: $opts }
  }')"
  if $dry_run; then
    echo "[dry-run] gh api graphql --input - <<< $body"
  elif gh api graphql --input - <<<"$body" >/dev/null; then
    echo "Statuts remplacés : Backlog, Prêt, En cours, En relecture, Fait"
  else
    echo "Mutation updateProjectV2Field refusée." >&2
    create_statut_field
  fi
fi

echo "Rappel : les automatisations intégrées du Project (élément fermé → statut, ajout automatique) se règlent dans l'interface, pas par l'API."
