---
name: release
description: "Livre develop dans main pour Job Tracker : vérifie les prérequis (aucune autre release en cours, CI verte sur develop, PR attendues mergées), ouvre ou met à jour la PR de release par release.sh, suit les checks et la relecture, fait traiter les remarques, puis merge en commit de merge par merge.sh sur accord explicite de Romain, et vérifie main. Déclencheur : /release, /release <titre court>."
argument-hint: "[titre court]"
---

# /release : livrer `develop` dans `main`

Usage : `/release <titre court>`, ou `/release` (vérifications, puis titre proposé à Romain).

Une release ne se décide jamais seule : le merge attend l'accord explicite de Romain pour cette PR. Une commande refusée par le classifieur du mode auto n'est pas contournée : Romain la lance lui-même avec `!`. Références : `docs/suivi-des-taches.md`, `CLAUDE.md` § Git et CI.

**Merger une release met en production** (`deploy.yml`, job `deploy-prod`) : le rappeler à Romain en demandant l'accord. C'est aussi ce qui remet les actions Claude en route après un changement de workflow.

## 1. Prérequis

0. Dernier déploiement dev réussi : `gh run list --workflow deploy.yml --branch develop --limit 1`. En échec, il bloque `merge.sh` : ses checks sont sur la tête de la PR de release. Réparer d'abord.
1. Une seule release à la fois : `gh pr list --base main --head develop --state open --json number,title,author,isCrossRepository`. `isCrossRepository: true` : PR d'un fork, à signaler à Romain, jamais la release. Une release que cette session n'a pas ouverte : demander qui la mène.
2. CI verte sur `develop` : `gh run list --branch develop --workflow ci.yml --event push --limit 1`.
3. PR attendues mergées : `gh pr list --base develop --state open`.
4. Quelque chose à livrer : `git fetch -q origin && git log --oneline origin/main..origin/develop`.

## 2. Ouvrir

`scripts/pr/release.sh "<titre court>"` (ouvre ou met à jour la PR avec la liste des PR mergées). Montrer le corps à Romain.

## 3. Checks et remarques

`scripts/pr/wait-checks.sh <pr>`, puis `/remarques <pr>`. Un correctif passe par une PR vers `develop`, jamais par un push sur `develop` ou `main`. La relecture de sécurité ne tourne pas ici : chaque PR de la release qui touche un chemin sensible doit porter une synthèse « Relecture de sécurité (consultative) » en commentaire. Un check vert ne le prouve pas. Sinon, la faire (`/cloture` § 5).

## 4. Merge, sur accord explicite

Présenter : numéro, checks, remarques traitées, et le fait que le merge déploie en production, et redéploie le même code en dev. Pas d'accord pour cette PR : s'arrêter. Sinon `scripts/pr/merge.sh <pr>`, seul chemin (commit de merge ; jamais de squash vers `main`, il casse l'histoire et met la release suivante en conflit). État `UNKNOWN` : attendre 30 s et relancer.

## 5. Après

`git fetch -q origin && git log origin/main -1 --format='%h %p %s'` : deux parents, sujet « Merge pull request #<pr> from …/develop ». `merge.sh` fait avancer `develop` sur ce commit (main est protégée en mode strict) ; s'il dit « non avancée », le signaler et proposer une PR `main` vers `develop`. Suivre les deux déploiements : `gh run list --workflow deploy.yml --limit 2`. Dire ce que la release débloque.
