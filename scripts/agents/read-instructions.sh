#!/usr/bin/env bash
# Passe les consignes d'un agent de CI (scripts/agents/*.md) à
# claude-code-action, appelé par claude-code-review.yml :
#
#   scripts/agents/read-instructions.sh scripts/agents/code-review.md
#
# Écrit le fichier entier dans la sortie `body` de l'étape ($GITHUB_OUTPUT),
# que le workflow place après son en-tête dans `prompt:` : l'agent reçoit
# ses consignes en entier, sans dépendre d'un appel d'outil `Read`. Une
# expression `${{ steps.x.outputs.body }}` dans `with:` n'est pas
# interprétée par un shell, contrairement à un `run:` : pas d'injection.
#
# Le délimiteur du bloc multiligne est aléatoire : le fichier ne peut ni
# clore la sortie avant la fin ni ajouter d'autres sorties à l'étape.
#
# Le fichier et ce script viennent du checkout de la PR : une PR peut
# réécrire les consignes de l'agent qui la relit, et ce script s'exécute
# avec le jeton du job. Risque accepté pour les PR du dépôt ; le
# workflow refuse les forks. Les garde-fous (modèle, outils permis, forks,
# brouillons) restent dans les workflows.
set -euo pipefail

file="${1:-}"
if [[ -z "$file" || ! -f "$file" ]]; then
  echo "::error title=Consignes de l'agent::Fichier introuvable : '${file}'"
  echo "usage : scripts/agents/read-instructions.sh scripts/agents/<agent>.md" >&2
  exit 1
fi
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT absent : script prévu pour une étape GitHub Actions}"

delim="$(openssl rand -hex 8)"
if grep -qF -- "$delim" "$file"; then
  echo "::error title=Consignes de l'agent::Délimiteur présent dans $file, relancer le job."
  exit 1
fi
{
  echo "body<<$delim"
  cat "$file"
  echo
  echo "$delim"
} >> "$GITHUB_OUTPUT"
