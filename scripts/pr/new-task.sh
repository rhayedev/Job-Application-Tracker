#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Travail par ticket : une issue GitHub n°N = une
# branche de ticket task/N-<slug> tirée de develop, travaillée dans le
# worktree .claude/worktrees/task-N ; les sous-travaux passent par des PR
# intermédiaires feat/N-… → task/N-… (scripts/pr/new-subtask.sh), puis une
# PR finale task/N-… → develop, mergée après accord de l'utilisateur.
#
# Ce script prépare le ticket : vérifie que l'issue est ouverte et porte
# le label plan-validé, crée la branche liée à l'issue (gh issue develop)
# ou réutilise celle qui existe, passe le ticket en « En cours » dans le
# Project « Job Tracker » (aucune automatisation GitHub ne le fait à la création
# d'une branche), crée le worktree. Idempotent : relancé, il réimprime le
# même résultat.
#
# Plan validé avant la branche : le
# plan-agent publie le plan technique en commentaire du ticket,
# l'utilisateur le valide, le product-owner-agent pose le label
# plan-validé. Sans ce label, le script s'arrête avant toute action.
# --sans-plan (à n'importe quelle place parmi les arguments) saute ce
# contrôle avec un avertissement. Le contrôle s'applique à chaque
# lancement, y compris une relance pour retrouver le worktree d'une
# branche déjà créée : c'est voulu, le label reste normalement posé
# jusqu'à la fin du ticket, et --sans-plan couvre les tickets ouverts
# avant la règle.
#
# Le statut est un plus : sans scope `project` sur le jeton gh, sans
# Project ou sans option « En cours », ou si une commande gh échoue, un
# message le dit et le script continue (la branche et le worktree sont le
# résultat principal). La mécanique du statut est partagée avec
# scripts/pr/ready.sh (« En relecture ») dans scripts/pr/lib/project-status.sh.
#
#   scripts/pr/new-task.sh <numéro d'issue> [slug] [--sans-plan]
set -euo pipefail

max_slug_length=40
# Nom en dur, à changer avec scripts/pr/setup-tracker.sh.
plan_label="plan-validé"

# gh_capture, status_skipped, set_project_status, constantes du Project.
# shellcheck source=lib/project-status.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/project-status.sh"

usage() { echo "usage : scripts/pr/new-task.sh <numéro d'issue> [slug] [--sans-plan]" >&2; exit 2; }

# Minuscules, ASCII sans accents, tirets, 40 caractères au plus, coupé
# entre deux mots. Apostrophes supprimées.
slugify() {
  MAX="$max_slug_length" perl -CSA -MUnicode::Normalize -e '
    my $s = NFD($ARGV[0]);
    $s =~ s/\p{Mn}//g; $s =~ s/[\x{153}\x{152}]/oe/g; $s =~ s/[\x{E6}\x{C6}]/ae/g; $s =~ s/[\x{27}\x{2019}]//g;
    $s = lc $s; $s =~ s/[^a-z0-9]+/-/g; $s =~ s/^-+|-+$//g;
    if (length($s) > $ENV{MAX}) {
      my $cut = substr($s, 0, $ENV{MAX} + 1);
      $s = $cut =~ /-/ ? ($cut =~ s/-[^-]*$//r) : substr($s, 0, $ENV{MAX});
    }
    print $s;' "$1"
}

# Arguments : le numéro, le slug facultatif, et --sans-plan à n'importe
# quelle place. Pas de tableau : bash 3.2 (macOS) refuse un tableau vide
# sous set -u.
issue=""
slug_arg=""
skip_plan=false
positional=0
for arg in "$@"; do
  case "$arg" in
    --sans-plan) skip_plan=true ;;
    -*) usage ;;
    *)
      positional=$((positional + 1))
      case "$positional" in
        1) issue="$arg" ;;
        2) slug_arg="$arg" ;;
        *) usage ;;
      esac
      ;;
  esac
done
[[ "$issue" =~ ^[0-9]+$ ]] || usage

# Racine du dépôt principal, même lancé depuis un autre worktree : le
# répertoire git commun est <racine>/.git.
common_dir="$(git rev-parse --path-format=absolute --git-common-dir)"
[[ "$common_dir" == */.git ]] || { echo "dépôt inattendu : répertoire git commun $common_dir (dépôt nu ?)" >&2; exit 1; }
root="${common_dir%/.git}"
worktree="$root/.claude/worktrees/task-$issue"

info="$(gh issue view "$issue" --json state,title,url,labels)" \
  || { echo "issue #$issue introuvable" >&2; exit 1; }
state="$(jq -r .state <<<"$info")"
title="$(jq -r .title <<<"$info")"
# gh issue view répond aussi pour un numéro de PR : on exige une issue.
[[ "$(jq -r .url <<<"$info")" == */issues/* ]] || { echo "#$issue est une PR, pas une issue" >&2; exit 1; }
[[ "$state" == "OPEN" ]] || { echo "issue #$issue n'est pas ouverte (état : $state)" >&2; exit 1; }

# Plan technique validé avant la branche.
if ! jq -e --arg l "$plan_label" 'any(.labels[]?; .name == $l)' <<<"$info" >/dev/null; then
  if [[ "$skip_plan" == true ]]; then
    echo "Avertissement : issue #$issue sans label $plan_label, contrôle du plan sauté (--sans-plan)." >&2
  else
    echo "issue #$issue sans label $plan_label : faire produire le plan par le plan-agent, le faire valider par l'utilisateur, puis poser le label (product-owner-agent). Contournement : --sans-plan." >&2
    exit 1
  fi
fi

git -C "$root" fetch -q origin

# Branche de ticket déjà créée (même avec un autre slug, si le titre a
# changé depuis) : on la réutilise.
existing="$(git -C "$root" ls-remote --heads origin "task/$issue-*" | sed -e 's|.*refs/heads/||')"
count="$(grep -c . <<<"$existing" || true)"
if (( count > 1 )); then
  echo "plusieurs branches de ticket pour #$issue sur origin, à trier à la main :" >&2
  echo "$existing" >&2
  exit 1
elif (( count == 1 )); then
  branch="$existing"
  echo "Branche de ticket existante réutilisée : $branch"
else
  if [[ -n "$slug_arg" ]]; then
    slug="$(slugify "$slug_arg")"
  else
    slug="$(slugify "$title")"
  fi
  [[ -n "$slug" ]] || { echo "slug vide (titre : $title), en passer un en second argument" >&2; exit 1; }
  branch="task/$issue-$slug"
  # Lancé depuis la racine : gh déduit le dépôt du remote origin.
  (cd "$root" && gh issue develop "$issue" --base develop --name "$branch" >/dev/null)
  echo "Branche de ticket créée depuis develop et liée à l'issue #$issue : $branch"
fi

git -C "$root" fetch -q origin "refs/heads/$branch:refs/remotes/origin/$branch"

# Appel en « || » : set -e y est suspendu, une sortie inattendue (jq sur
# une réponse illisible…) devient un message au lieu d'un arrêt. Un ticket
# déjà « En relecture » ou « Fait » n'est pas ramené en arrière (relance du
# script pour retrouver le worktree, par exemple).
set_project_status "$(jq -r .url <<<"$info")" "$status_in_progress" "$status_in_review" "$status_done" \
  || status_skipped "$status_in_progress" "erreur inattendue"

if [[ -e "$worktree" ]]; then
  current="$(git -C "$worktree" rev-parse --abbrev-ref HEAD 2>/dev/null)" \
    || { echo "$worktree existe mais n'est pas un worktree git" >&2; exit 1; }
  # Sur la branche de ticket ou sur une de ses sous-branches feat/N-… : normal.
  case "$current" in
    "$branch"|"feat/$issue-"*) echo "Worktree existant réutilisé (branche courante : $current)" ;;
    *) echo "$worktree existe sur une branche inattendue : $current" >&2; exit 1 ;;
  esac
else
  mkdir -p "$(dirname "$worktree")"
  if git -C "$root" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$root" worktree add -q "$worktree" "$branch"
  else
    git -C "$root" worktree add -q --track -b "$branch" "$worktree" "origin/$branch"
  fi
  echo "Worktree créé."
fi

echo "worktree : $worktree"
echo "branche : $branch"
