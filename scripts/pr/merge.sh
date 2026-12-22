#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Merge une PR selon la règle du dépôt :
# - vers develop : squash, develop local resynchronisé s'il est la branche
#   courante (détail plus bas) ; branche de tête supprimée seulement pour
#   une livraison finale : tête task/N-… dont le ticket N est cité par
#   Closes/Fixes/Resolves #N dans le corps de la PR, ou autre tête qui cite
#   au moins un ticket ainsi. Sinon (« Refs #N », livraison partielle d'un
#   ticket en plusieurs fois ; « Closes » des seuls
#   sous-tickets), la branche est conservée sur origin et en local, pour
#   les PR feat/N-… suivantes ;
# - de main vers develop (remise à jour de develop) : commit de merge, un
#   squash laisserait develop en retard sur main ; main n'est jamais
#   supprimée, ni sur origin ni en local ;
# - vers main : commit de merge (release, seule develop est acceptée), puis
#   develop avance sur ce commit : main est protégée en mode strict, sans
#   cela la release suivante serait « en retard » et refusée. Avance rapide
#   seulement (contenu identique), jamais de --force ;
# - vers une branche de ticket task/* : squash, branche supprimée (PR
#   intermédiaire feat/N-… → task/N-…), sans toucher à develop.
# Refuse si un check n'est pas vert, si `ci` n'a pas réussi pour la PR
# (événement pull_request ; celui du push ne suffit pas), si la PR vient
# d'un fork, est en brouillon ou en conflit, ou si son commit de tête est
# inconnu. Ce commit, lu avant les checks, est passé à gh pr merge
# (--match-head-commit) : un push survenu entre-temps fait refuser le merge.
# Ne décide jamais, la décision
# reste en amont : accord explicite de l'utilisateur pour CETTE PR vers develop ou main (CLAUDE.md) ; règle
# « CI verte + remarques de relecture traitées » pour une PR vers task/*,
# appliquée par le release-agent. Ce script ne fait que l'exécuter.
#
# Côté local : le script tourne souvent dans un worktree, où
# la branche de base peut être sortie ailleurs (« 'develop' is already used
# by worktree »). gh pr merge reçoit donc --repo, qui lui fait sauter toute
# opération locale (checkout de la base, pull, suppression de la branche
# locale) : seule la branche distante est supprimée. Ce script fait le
# reste lui-même, sans jamais échouer une fois le merge distant réussi :
# - branche courante = head supprimée : passage sur la base si elle n'est
#   sortie dans aucun autre worktree (ce que faisait gh), message sinon ;
#   head conservée (livraison partielle) : on reste dessus ;
# - branche courante = base : avance rapide sur origin/<base> ;
# - sinon : git fetch seulement et message « <base> local non resynchronisé » ;
# - branche locale head supprimée avec la distante, sauf si elle est sortie
#   dans un worktree ou ne pointe pas sur le commit fusionné (elle peut
#   porter des commits non poussés ; message) ; conservée avec la distante.
#
# Tickets : GitHub ne ferme un ticket « Closes #N » qu'au
# merge dans la branche par défaut (main), et ne lie même pas la PR au
# ticket quand elle vise develop. Après le merge d'une PR vers develop, ce
# script ferme donc lui-même chaque ticket cité par Closes/Fixes/Resolves #N
# dans le corps de la PR (raison « completed », commentaire qui cite la PR
# et le commit de merge) ; l'automatisation du Project « Item closed » le
# passe ensuite en « Fait ». Ni vers task/* (PR intermédiaire, le ticket
# n'est pas livré) ni vers main (release, tickets déjà fermés). Un échec
# (ticket déjà fermé, numéro de PR, droits…) est un message, jamais un échec
# du script.
#
#   scripts/pr/merge.sh <numéro de PR>
set -euo pipefail

# closing_issue_numbers, read_issue, gh_capture, gh_failure.
# shellcheck source=lib/closing-issues.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/closing-issues.sh"

pr="${1:?numéro de PR}"
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
info="$(gh pr view "$pr" --repo "$repo" --json baseRefName,body,headRefName,headRefOid,isCrossRepository,isDraft,mergeStateStatus,mergeable,title)"
base="$(jq -r .baseRefName <<<"$info")"
head="$(jq -r .headRefName <<<"$info")"
# Lu avant les checks : un commit poussé ensuite fait refuser le merge par
# GitHub (--match-head-commit), même si ses propres checks sont verts.
head_oid="$(jq -r '.headRefOid // empty' <<<"$info")"
title="$(jq -r .title <<<"$info")"
# Dépôt public : une PR de fork peut porter n'importe quel nom de branche,
# develop compris. Refus aussi si l'origine est inconnue.
[[ "$(jq -r .isCrossRepository <<<"$info")" == "false" ]] || { echo "PR #$pr : vient d'un fork (ou origine inconnue), jamais mergée par ce script" >&2; exit 1; }
[[ "$(jq -r .isDraft <<<"$info")" == "false" ]] || { echo "PR #$pr est en brouillon" >&2; exit 1; }
[[ "$(jq -r .mergeable <<<"$info")" == "MERGEABLE" ]] || { echo "PR #$pr n'est pas mergeable ($(jq -r .mergeStateStatus <<<"$info"))" >&2; exit 1; }
[[ -n "$head_oid" ]] || { echo "PR #$pr : commit de tête inconnu (headRefOid absent), merge impossible à lier au commit vérifié" >&2; exit 1; }
checks="$(gh pr checks "$pr" --repo "$repo" --json name,bucket,event)"
jq -e 'length > 0 and all(.bucket=="pass" or .bucket=="skipping")' <<<"$checks" >/dev/null \
  || { echo "PR #$pr : checks non verts :" >&2; jq -r '.[] | select(.bucket!="pass" and .bucket!="skipping") | "  \(.name): \(.bucket)"' <<<"$checks" >&2; exit 1; }
# Un check sauté compte comme vert ci-dessus : ci, lui, doit avoir tourné,
# et pour la PR. Celui du push ne teste pas la fusion avec la base et peut
# être vert avant que les checks de la PR n'existent.
ci_failure="$(jq -r 'map(select(.name=="ci")) as $ci
  | ($ci | map(select(.event=="pull_request"))) as $pr_ci
  | if ($pr_ci | any(.bucket=="pass")) then empty
    elif ($pr_ci | length) > 0 then "sauté"
    elif ($ci | length) > 0 then "absent : seul le ci du push existe"
    else "absent" end' <<<"$checks")"
[[ -z "$ci_failure" ]] || { echo "PR #$pr : le check ci de la PR n'a pas réussi ($ci_failure)" >&2; exit 1; }
# Tickets cités par « Closes #N » : décident, vers develop, de la
# suppression de la branche de tête et des tickets à fermer.
closing="$(closing_issue_numbers "$(jq -r '.body // ""' <<<"$info")")"
# Branche de tête supprimée (sur origin, puis en local) : vrai partout sauf
# livraison partielle vers develop, main vers develop et release vers main.
delete_head=true
# Livraison partielle vers develop (vide si finale) : tête task/N-… dont le
# ticket N n'est pas cité par « Closes » (une PR qui ne ferme que des
# sous-tickets garde la branche), ou autre tête sans aucun
# « Closes ».
partial=""
if [[ "$head" =~ ^task/([0-9]+)(-|$) ]]; then
  grep -qx "${BASH_REMATCH[1]}" <<<"$closing" \
    || partial="le ticket #${BASH_REMATCH[1]} de la branche n'est pas dans les Closes"
elif [[ -z "$closing" ]]; then
  partial="pas de Closes #N"
fi
# merge_pr <options de gh pr merge…> : seul le commit vérifié est fusionné.
merge_pr() {
  gh pr merge "$pr" --repo "$repo" --match-head-commit "$head_oid" "$@"
}
case "$base" in
  develop) if [[ "$head" == "main" ]]; then
             delete_head=false
             merge_pr --merge
           elif [[ -z "$partial" ]]; then
             merge_pr --squash --delete-branch
           else
             delete_head=false
             merge_pr --squash
             echo "branche conservée : livraison partielle, $partial ($head reste sur origin)."
           fi ;;
  main)    [[ "$head" == "develop" ]] || { echo "vers main, seule develop est mergée (release)" >&2; exit 1; }
           delete_head=false
           merge_pr --merge ;;
  task/*)  [[ "$head" != "develop" && "$head" != "main" ]] || { echo "vers $base, $head ne se merge pas (branche protégée par convention)" >&2; exit 1; }
           merge_pr --squash --delete-branch ;;
  *)       echo "base inattendue : $base" >&2; exit 1 ;;
esac

# Merge distant réussi : à partir d'ici, rien ne fait échouer le script.

# Chemin du worktree où la branche locale $1 est sortie, vide sinon. awk lit
# tout (pas d'exit anticipé, qui ferait échouer le tube sous pipefail).
worktree_of() {
  git worktree list --porcelain 2>/dev/null | awk -v ref="refs/heads/$1" '
    /^worktree / { path = substr($0, 10) }
    $0 == "branch " ref && found == "" { found = path }
    END { if (found != "") print found }' || true
}

git fetch -q origin || echo "git fetch origin a échoué : références locales non rafraîchies" >&2

# Ferme les tickets cités par « Closes #N » dans le corps de la PR (base
# develop seulement, voir l'en-tête). Appel en « || » : set -e y est
# suspendu, chaque échec est un message sur stderr.
close_tickets() {
  local number merge_oid merge_commit comment
  [[ -n "$closing" ]] || return 0
  # Commit de merge exact (un autre merge a pu suivre sur develop) ; à
  # défaut, la pointe d'origin/develop tout juste rafraîchie.
  merge_oid=""
  if gh_capture pr view "$pr" --repo "$repo" --json mergeCommit; then
    merge_oid="$(jq -r '.mergeCommit.oid // empty' <<<"$gh_out" 2>/dev/null)" || merge_oid=""
  fi
  merge_commit="$(git rev-parse --short "${merge_oid:-origin/$base}" 2>/dev/null || echo "${merge_oid:-inconnu}")"
  comment="Livré par la PR #$pr « $title », mergée dans $base (commit $merge_commit). Fermé par scripts/pr/merge.sh : GitHub ne ferme un ticket « Closes #N » qu'au merge dans la branche par défaut."
  while read -r number; do
    if ! read_issue "$number" "$repo"; then
      echo "Ticket #$number non fermé : $issue_error." >&2; continue
    fi
    if [[ "$issue_state" != "OPEN" ]]; then
      echo "Ticket #$number non fermé : déjà dans l'état $issue_state." >&2; continue
    fi
    if gh_capture issue close "$number" --repo "$repo" --reason completed --comment "$comment"; then
      echo "Ticket #$number fermé (« Fait » suit par l'automatisation du Project)."
    else
      echo "Ticket #$number non fermé : $(gh_failure "gh issue close"). À fermer à la main." >&2
    fi
  done <<<"$closing"
}

# Release : develop distante avancée sur le commit de merge. Un push sans
# --force est refusé si develop a reçu autre chose entre-temps.
if [[ "$base" == "main" ]]; then
  if git push -q origin "refs/remotes/origin/main:refs/heads/develop"; then
    echo "develop avancée sur main (commit de release)."
  else
    echo "develop non avancée sur main : elle a bougé entre-temps ou origin est injoignable. À fusionner par un commit de merge avant la prochaine release." >&2
  fi
fi

# Pour main (release), rien en local : main ne se travaille pas en local.
case "$base" in
  develop|task/*)
    current="$(git branch --show-current 2>/dev/null || true)"
    # Branche de tête conservée (livraison partielle) : on y reste, comme
    # gh pr merge sans --delete-branch.
    if [[ "$delete_head" == "true" && -n "$current" && "$current" == "$head" ]]; then
      elsewhere="$(worktree_of "$base")"
      if [[ -n "$elsewhere" ]]; then
        echo "$base est sortie dans le worktree $elsewhere : on reste sur $head ici." >&2
      elif git switch -q "$base"; then
        current="$base"
      else
        echo "passage sur $base impossible : on reste sur $head." >&2
      fi
    fi
    if [[ -n "$current" && "$current" == "$base" ]]; then
      if git merge -q --ff-only "origin/$base"; then
        echo "$base local resynchronisé."
      else
        echo "$base local non resynchronisé (avance rapide sur origin/$base impossible)." >&2
      fi
    else
      echo "$base local non resynchronisé (branche courante : ${current:-HEAD détachée})." >&2
    fi
    # Branche de travail supprimée sur origin : on retire aussi la copie
    # locale, sauf si un worktree l'a encore sortie, ou si elle ne pointe
    # pas sur le commit fusionné : elle peut porter des commits jamais
    # poussés. Conservée sur origin (livraison partielle) : conservée aussi
    # en local.
    if [[ "$delete_head" == "true" ]] && git show-ref --verify --quiet "refs/heads/$head"; then
      elsewhere="$(worktree_of "$head")"
      if [[ -n "$elsewhere" ]]; then
        echo "branche locale $head conservée : sortie dans le worktree $elsewhere." >&2
      elif [[ "$(git rev-parse "refs/heads/$head")" != "$head_oid" ]]; then
        echo "branche locale $head conservée : elle ne pointe pas sur le commit fusionné (${head_oid:0:7}). À comparer (git log $head), puis à supprimer à la main." >&2
      elif ! git branch -q -D "$head"; then
        echo "branche locale $head non supprimée." >&2
      fi
    fi
    ;;
esac
if [[ "$base" == "develop" ]]; then
  close_tickets || echo "Fermeture des tickets interrompue (erreur inattendue) : à vérifier à la main." >&2
fi
echo "PR #$pr mergée dans $base : $title ($(git rev-parse --short "origin/$base" 2>/dev/null || echo "origin/$base inconnue en local"))"
