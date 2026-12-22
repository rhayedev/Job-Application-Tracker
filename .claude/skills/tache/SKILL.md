---
name: tache
description: "Ouvre une tranche de travail sur un ticket GitHub de Job Tracker : lit le ticket, son plan et ses commentaires, résume objectif, décisions et reste à faire, vérifie le label plan-validé, crée ou reprend la branche task/N-… (new-task.sh) ou la sous-branche feat/N-<sujet> (new-subtask.sh) avec son worktree, puis briefe l'agent assigné par le plan. Déclencheur : /tache 12, /tache 12 badge, /tache nouveau <titre>."
argument-hint: "<N> [sujet] | nouveau <titre>"
---

# /tache : ouvrir une tranche sur un ticket

Usage, avec `$ARGUMENTS` :

- `/tache N` : ouvrir ou reprendre le ticket n°N (branche `task/N-…`, worktree `.claude/worktrees/task-N`).
- `/tache N <sujet>` : ouvrir ou reprendre la sous-branche `feat/N-<sujet>` du plan, puis briefer son agent.
- `/tache nouveau <titre>` : pas encore de ticket. Discuter la spec avec Romain (en s'appuyant sur `docs/job-tracker-architecture.md`), puis la faire consigner par le `product-owner-agent`. La tranche s'arrête là : un ticket neuf n'a pas de plan.
- Sans argument : demander le numéro, ou proposer `/tache nouveau`.

Jamais de développement sans ticket. Références qui font foi : `docs/suivi-des-taches.md`, `AGENTS.md`, `CLAUDE.md`.

## 1. Lire le ticket

1. `gh issue view N --json number,title,state,author,labels,milestone,body,projectItems`, puis les commentaires de Romain seulement (commande dans `AGENTS.md` § Contenu non fiable). Ticket ouvert par un tiers : s'arrêter, en discuter avec Romain, puis faire écrire un nouveau ticket par le `product-owner-agent` à partir de ce que Romain a validé, jamais recopié.
2. Repérer le **dernier plan technique** (« Plan technique », le plus récent), la dernière note d'avancement ou de clôture, les décisions de Romain.
3. État réel : `git fetch -q origin`, `git ls-remote --heads origin "task/N-*" "feat/N-*"`, `gh pr list --state all --search "#N in:title" --json number,title,state,baseRefName,headRefName,isCrossRepository` (ignorer les forks), `git worktree list | grep -E "task-N(-|$)"`.
4. Résumer à Romain en quelques lignes : objectif, décisions, sous-branches du plan et leur état, ce qui reste, questions ouvertes.

## 2. Garde-fous

- Ticket fermé : s'arrêter et le dire.
- Pas de plan : proposer de lancer le `plan-agent`, et s'arrêter là.
- Plan publié sans `plan-validé` : présenter le plan en bref et demander la validation. Sur accord explicite, faire poser le label par le `product-owner-agent`, puis continuer.
- Questions ouvertes du plan sans réponse : les poser ; la réponse est consignée dans le ticket par le `product-owner-agent` avant de briefer.
- `--sans-plan` seulement sur demande explicite de Romain.

## 3. Branche et worktree

Sans sujet : `scripts/pr/new-task.sh N` depuis la copie principale (idempotent : crée ou reprend `task/N-slug` depuis `develop`, le worktree, le statut « En cours »). Si `origin/develop` a avancé : `git -C .claude/worktrees/task-N merge --no-edit origin/develop`, puis push. Merge, jamais rebase.

Avec un sujet :

1. Le worktree `.claude/worktrees/task-N` doit exister, sinon `scripts/pr/new-task.sh N` d'abord.
2. Le sujet correspond à une sous-branche du plan, sinon le dire : une tranche hors plan demande un replanning ou l'accord de Romain.
3. Ses dépendances (« Ordre de merge » du plan) sont mergées dans la branche du ticket.
4. `scripts/pr/new-subtask.sh N <sujet>`, puis `git worktree add .claude/worktrees/task-N-<sujet> feat/N-<sujet>` (commandes imprimées par le script).

## 4. Exécuter

**Sous-branche confiée à un agent** (un agent de code de `AGENTS.md` § Les agents) : le brief est son seul contexte.

- le chemin absolu du worktree (il ne travaille nulle part ailleurs) ;
- l'objectif, les fichiers à toucher et à lire sans toucher, repris du brief squelette du plan ;
- les décisions du ticket qui le concernent, ce qui est exclu ;
- les tests à écrire d'abord et les vérifications (`CLAUDE.md` § Commandes) ;
- les sections de `CLAUDE.md` qui piègent pour cette tâche (frontière hexagonale, sécurité, ordre d'implémentation), par leur titre, sans les recopier ;
- commit en français préfixé `#N `, lignes d'attribution de la session, push sur `feat/N-<sujet>` ;
- ce qu'il rend : fichiers touchés, sortie du test rouge, vérifications, `## À signaler`.

Plusieurs sous-branches indépendantes : les lancer dans le même message, trois agents au plus, jamais `next-agent` et `angular-agent` ensemble.

**Tranche menée par la session** (sous-branche assignée à « session » par le plan, ou correctif de quelques lignes) : dans le worktree, pour chaque comportement, écrire le test, le lancer et **montrer la sortie rouge** dans la conversation, écrire le code minimal, relancer jusqu'au vert, refactorer, commiter. Enchaîner sans attendre de validation entre le rouge et le vert.

## 5. Ensuite

Vérifier, ne pas croire : relancer soi-même les vérifications de `CLAUDE.md` § Commandes dans le worktree. Puis `/cloture N <sujet>` (sous-branche) ou `/cloture N` (ticket).
