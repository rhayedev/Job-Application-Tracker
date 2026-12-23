---
name: cloture
description: "Ferme une tranche ouverte par /tache : met la branche à jour par merge, relance build et tests dans le worktree, ouvre la PR prête d'emblée (intermédiaire feat/N-<sujet> vers task/N-…, ou finale task/N-… vers develop), suit les checks, fait traiter les remarques (/remarques), merge sans accord humain vers task/** et sur accord explicite de Romain vers develop, puis fait écrire la note de clôture. Déclencheur : /cloture 12 badge, /cloture 12."
argument-hint: "<N> [sujet]"
---

# /cloture : fermer une tranche sur un ticket

Usage, avec `$ARGUMENTS` :

- `/cloture N <sujet>` : la sous-branche `feat/N-<sujet>` est finie. PR intermédiaire vers `task/N-…`, mergée sans accord humain quand la CI est verte et les remarques traitées.
- `/cloture N` : le ticket, ou une livraison partielle, est fini. PR finale `task/N-…` vers `develop`, mergée seulement sur accord explicite de Romain.
- Sans argument : demander le numéro.

La skill ne décide jamais d'un merge vers `develop` ou `main`. Références qui font foi : `docs/suivi-des-taches.md` (§ Branches, § Commandes, § Règles de merge), `CLAUDE.md` § Git et CI, `.claude/agents/release-agent.md`.

## 1. Situer la tranche

1. Worktree `.claude/worktrees/task-N-<sujet>` ou `.claude/worktrees/task-N`. `git status --short` vide ; `git log --oneline origin/<base>..HEAD` montre ce que la PR portera.
2. PR existante pour cette tête (`gh pr list --state all --head <branche> --json number,state,isCrossRepository`, `isCrossRepository: false` seulement) : reprendre au § 5.
3. Sans sujet : plus aucune PR ouverte vers `task/N-…` (`gh pr list --state open --base task/N-<slug> --json number,title,isCrossRepository`), sinon les clôturer d'abord ; une PR de fork se signale à Romain, elle ne se clôture pas.

## 2. Mettre à jour : merge, jamais rebase

- Avec sujet : `git merge --no-edit origin/task/N-<slug>`.
- Sans sujet : `git merge --no-edit origin/develop` (obligatoire après une livraison partielle).
- Conflit : résoudre, relancer le § 3, commiter le merge. Jamais de rebase ni de `push --force`.
- `git push` (libre sur toute branche autre que `develop` et `main`).

## 3. Vérifier, ne pas croire

Dans le worktree : les vérifications de `CLAUDE.md` § Commandes. Rouge : corriger ou renvoyer à l'agent de la tranche avant toute PR.

## 4. Ouvrir la PR, prête d'emblée

Par le `release-agent` (brief : worktree, base, titre, corps, `## À signaler` de l'agent, lignes d'attribution et lien de session) ; la session ne reprend les commandes que s'il échoue.

- Avec sujet : `gh pr create --base task/N-<slug> --title "#N <titre>" --body "Sous-travail du ticket #N. …"`.
- Sans sujet : `gh pr create --base develop --title "#N <titre>"`, corps « Pourquoi », « Ce qui change », « Vérifié », « Closes #N » (ou « Refs #N »), puis `scripts/pr/ready.sh <pr>`.
- Jamais `--draft`.

## 5. Checks, remarques, merge

1. `scripts/pr/wait-checks.sh <pr>`. Sortie 1 : check rouge, corriger, pousser, relancer ; avec un message sur stderr, rien à corriger dans le code (`gh` en panne, `ci` de la PR sauté ou jamais apparu : conflit, run à approuver), lever la cause et relancer.
2. `/remarques <pr>` : chaque remarque de `claude[bot]` reçoit un correctif ou une justification, et une réponse. Après un push, `wait-checks.sh` à nouveau.
3. `wait-checks.sh` sort 2 : une relecture n'a pas tourné malgré son check vert (workflow différent de celui de `main`). Lancer un sous-agent neuf en lecture seule avec les consignes de `scripts/agents/` concernées sur le diff, traiter ses constats, et publier la synthèse en commentaire de la PR, avant tout merge.
4. `scripts/pr/merge.sh <pr>`, seul chemin :
   - base `task/**` : sans accord humain, CI verte et remarques traitées ;
   - base `develop` : **accord explicite de Romain pour cette PR précise**, demandé avec son numéro. Pas d'accord, pas de merge. Rappeler que ce merge déploie en dev.

## 6. Après le merge

- Sous-branche : `git worktree remove .claude/worktrees/task-N-<sujet>`, `git branch -d feat/N-<sujet>`. Dire ce qui suit dans le plan.
- PR finale : `merge.sh` ferme les tickets « Closes ». Note de clôture par le `product-owner-agent` (livré, vérifié, reste hors périmètre). Ticket terminé : `git worktree remove .claude/worktrees/task-N`, `git branch -d task/N-<slug>`.
- Un fichier de `.github/workflows/` a changé (`git log --oneline origin/main..origin/develop -- .github/workflows/`) : le dire, une release est nécessaire (`/release`).
