#!/usr/bin/env bash
# Vérifie, avant un déploiement, que chaque adresse publique renvoie vers la
# page d'authentification de Cloudflare Access. L'application n'a pas de
# connexion : toute autre réponse, même une erreur de l'application, veut dire
# que l'adresse est ouverte à tous ou injoignable. Ne dit pas qui est autorisé.
#
# La page d'Access répond même si le tunnel est coupé : la connexion du tunnel
# est vérifiée à part, par le healthcheck du conteneur cloudflared.
#
#   scripts/ci/check-access.sh <nom de domaine>...
#   CHECK_ATTEMPTS (12) et CHECK_INTERVAL (5 s) règlent l'attente.
set -euo pipefail

attempts="${CHECK_ATTEMPTS:-12}"
interval="${CHECK_INTERVAL:-5}"
login_page='^30[0-9] https://[a-z0-9-]+\.cloudflareaccess\.com/'

[[ $# -gt 0 ]] || { echo "usage : scripts/ci/check-access.sh <nom de domaine>..." >&2; exit 2; }

failed=0
for host in "$@"; do
  answer=""
  for ((i = 1; i <= attempts; i++)); do
    answer="$(curl --silent --max-time 10 --output /dev/null --write-out '%{http_code} %{redirect_url}' "https://$host/")" || true
    [[ "$answer" =~ $login_page ]] && break
    ((i == attempts)) || sleep "$interval"
  done

  if [[ "$answer" =~ $login_page ]]; then
    echo "$host : authentification demandée"
  else
    # Le code seul : l'adresse de redirection peut porter un jeton.
    echo "$host : ne demande pas de s'authentifier (réponse ${answer%% *})" >&2
    failed=1
  fi
done

exit "$failed"
