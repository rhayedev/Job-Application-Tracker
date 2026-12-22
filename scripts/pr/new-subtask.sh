#!/usr/bin/env bash
# Travail par ticket : une issue n°N = une branche
# de ticket task/N-<slug> (scripts/pr/new-task.sh) ; chaque sous-travail est
# une branche feat/N-<sujet> tirée de la branche de ticket à jour, avec une
# PR intermédiaire vers task/N-…, mergée en squash sur CI verte et
# remarques traitées (scripts/pr/merge.sh), sans accord humain.
#
# Ce script, depuis le worktree du ticket (.claude/worktrees/task-N, trouvé
# depuis n'importe quel worktree du dépôt), crée la sous-branche à partir
# d'origin/task/N-…, la pousse avec suivi et imprime la commande de PR.
# Il ne la sort pas (pas de checkout) : plusieurs sous-travaux d'un même
# ticket peuvent avancer en parallèle, chacun dans son worktree, et git
# refuse qu'une branche soit sortie dans deux worktrees à la fois.
# Idempotent : une sous-branche existante est reprise telle quelle.
#
#   scripts/pr/new-subtask.sh <numéro d'issue> <sujet>
set -euo pipefail

max_slug_length=40

usage() { echo "usage : scripts/pr/new-subtask.sh <numéro d'issue> <sujet>" >&2; exit 2; }

# Même règle que new-task.sh : minuscules, ASCII sans accents, tirets,
# 40 caractères au plus, coupé entre deux mots, apostrophes supprimées.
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

issue="${1:-}"
[[ "$issue" =~ ^[0-9]+$ ]] || usage
[[ -n "${2:-}" ]] || usage
topic="$(slugify "$2")"
[[ -n "$topic" ]] || { echo "sujet vide après normalisation : $2" >&2; exit 1; }
sub="feat/$issue-$topic"

common_dir="$(git rev-parse --path-format=absolute --git-common-dir)"
[[ "$common_dir" == */.git ]] || { echo "dépôt inattendu : répertoire git commun $common_dir (dépôt nu ?)" >&2; exit 1; }
root="${common_dir%/.git}"
worktree="$root/.claude/worktrees/task-$issue"
[[ -d "$worktree" ]] || { echo "pas de worktree pour le ticket #$issue ($worktree) : lancer d'abord scripts/pr/new-task.sh $issue" >&2; exit 1; }

git -C "$worktree" fetch -q origin

# La branche de ticket fait foi sur origin (une seule par issue).
existing="$(git -C "$worktree" ls-remote --heads origin "task/$issue-*" | sed -e 's|.*refs/heads/||')"
count="$(grep -c . <<<"$existing" || true)"
(( count == 1 )) || { echo "branche de ticket task/$issue-… introuvable ou multiple sur origin :" >&2; echo "${existing:-(aucune)}" >&2; exit 1; }
task_branch="$existing"
git -C "$worktree" fetch -q origin "refs/heads/$task_branch:refs/remotes/origin/$task_branch"

if git -C "$worktree" show-ref --verify --quiet "refs/heads/$sub"; then
  echo "Sous-branche locale existante reprise : $sub"
elif git -C "$worktree" show-ref --verify --quiet "refs/remotes/origin/$sub"; then
  git -C "$worktree" branch -q --track "$sub" "origin/$sub"
  echo "Sous-branche existante sur origin reprise : $sub"
else
  # Base : la branche de ticket telle qu'elle est sur origin, PR
  # intermédiaires déjà mergées comprises.
  git -C "$worktree" branch -q --no-track "$sub" "origin/$task_branch"
  echo "Sous-branche créée depuis origin/$task_branch : $sub"
fi

git -C "$worktree" push -q -u origin "$sub"

echo "worktree du ticket : $worktree"
echo "branche : $sub (base : $task_branch)"
echo "Pour y travailler, au choix :"
echo "  git -C $worktree switch $sub"
echo "  git -C $root worktree add $root/.claude/worktrees/task-$issue-$topic $sub   # sous-travail en parallèle"
echo "PR intermédiaire, une fois le premier commit poussé :"
# Noms sûrs à citer tels quels : slugs [a-z0-9-] et numéro validé.
echo "  gh pr create --base $task_branch --head $sub --title \"<titre>\" --body \"Sous-travail du ticket #$issue.\""
