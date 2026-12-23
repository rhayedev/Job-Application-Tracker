# Suivi des tâches

Origine et choix : `docs/decisions/0001-outillage-claude-code.md`. Le backlog vit dans GitHub : Issues et Project utilisateur « Job Tracker » (n° 4 de `rhayedev`). Pas de miroir Notion.

## Le ticket

Gabarit « Tâche » (`.github/ISSUE_TEMPLATE/tache.yml`), sections dans l'ordre : Contexte, Critères d'acceptation, Hors périmètre, Systèmes touchés, Décisions prises, Thème. Le dépôt est public : jamais de donnée d'une vraie candidature dans un ticket.

Labels :

- `tâche` sur tout ticket ;
- un thème : `thème:domaine`, `thème:backend`, `thème:next`, `thème:angular`, `thème:design`, `thème:infra`, `thème:produit` ;
- une priorité : `priorité:haute`, `priorité:normale`, `priorité:basse` ;
- `plan-validé` quand Romain a validé le plan technique du `plan-agent`.

Un ticket par sujet ; une livraison en plusieurs étapes devient des cases à cocher dans le ticket, pas plusieurs tickets.

## Cycle de vie

```
Backlog  ->  Prêt  ->  (label plan-validé)  ->  En cours  ->  En relecture  ->  Fait
```

1. **Backlog** : idée ou retour consigné, spec non validée.
2. **Prêt** : Romain a validé la spec avec la session.
3. **Plan validé** (label, pas un statut) : le `plan-agent` publie le plan en commentaire, Romain le valide, le `product-owner-agent` pose le label. Un replanning ajoute un commentaire.
4. **En cours** : `scripts/pr/new-task.sh N` crée la branche du ticket et pose ce statut. **Jamais « En cours » sans `plan-validé`**, `--sans-plan` étant la seule exception (petit ticket d'infra, sur décision de Romain).
5. **En relecture** : la PR finale vers `develop` est ouverte ; `scripts/pr/ready.sh <pr>` pose le statut.
6. **Fait** : la PR finale est mergée dans `develop` ; `scripts/pr/merge.sh` ferme les tickets « Closes #N » (GitHub ne le fait qu'au merge dans `main`) et l'automatisation « Item closed » passe le ticket en « Fait ». Le `product-owner-agent` ajoute la note de clôture.

## Branches

```
main     o--------------------------------------o  release (commit de merge)
          \                                    /
develop    o----o-----------------o----------o      PR finale (squash, accord)
                 \               /
task/12-xyz       o-----o-------o----o              branche du ticket
                         \     /     ^
feat/12-badge             o---o      | merge régulier de develop
                (PR intermédiaire)   | (jamais de rebase)
```

- `task/N-slug` tirée de `develop`, worktree `.claude/worktrees/task-N`.
- `feat/N-sujet` tirée de la branche du ticket, une par unité de travail confiée à un agent, PR intermédiaire vers `task/N-slug`. Un ticket mené d'un bloc par la session peut s'en passer et pousser directement sur `task/N-slug`.
- PR finale `task/N-slug` vers `develop` avec « Closes #N ». Livraison partielle : « Refs #N », et la branche du ticket est conservée.
- La branche du ticket reçoit `develop` par merge, jamais par rebase. Jamais de branche tirée d'une PR vers `develop`.

## Commandes

```
scripts/pr/setup-tracker.sh [--dry-run]       # une fois : labels, Project, statuts (fait le 2026-12-22)
scripts/pr/new-task.sh N [slug] [--sans-plan]  # exige plan-validé ; task/N-slug + worktree, ticket « En cours »
scripts/pr/new-subtask.sh N <sujet>            # feat/N-sujet depuis la branche du ticket
gh pr create --base task/N-slug                # PR intermédiaire, prête d'emblée
gh pr create --base develop                    # PR finale, prête d'emblée, « Closes #N »
scripts/pr/ready.sh <pr>                       # vers develop : tickets « En relecture »
scripts/pr/wait-checks.sh <pr> [intervalle] [délai]  # attend les checks, imprime les remarques des bots
scripts/pr/merge.sh <pr>                       # squash vers develop ou task/*, commit de merge vers main et de main vers develop
scripts/pr/release.sh "<titre>"                # PR de release develop vers main
```

Les scripts ont leurs tests (`scripts/pr/pr-scripts.test.mjs`, `pnpm test:scripts`) : un changement de script commence par un test.

## Vérifications par type de PR

| PR                        | CI (`ci.yml`) | Relecture de code | Relecture de sécurité                          | Au merge                                                |
| ------------------------- | ------------- | ----------------- | ---------------------------------------------- | ------------------------------------------------------- |
| `feat/N-…` vers `task/**` | oui           | oui               | si un chemin sensible change                   | rien                                                    |
| `task/N-…` vers `develop` | oui           | oui               | si un chemin sensible change                   | déploiement en dev                                      |
| `develop` vers `main`     | oui           | oui               | non : `/release` vérifie que chaque PR l'a eue | déploiement en production et en dev, sans ordre garanti |

La relecture tourne à l'ouverture, au passage en prête et à chaque push d'une PR prête, sauf si la PR ne touche que `docs/`. Les deux relectures sautent toute PR dont leur workflow diffère de la version de `main` (garde de `claude-code-action`) : après un changement de workflow, une release `develop` vers `main`. D'ici là, la relecture se fait en local (`/cloture` § 5).

## Règles de merge

`main` est protégée sur GitHub (check `ci` vert, branche à jour, administrateurs compris). `develop` et `task/**` ne le sont pas : là, la règle vit dans les scripts et les agents.

- **Vers `task/**`** : squash par le `release-agent` ou la session, sans accord humain, quand la CI est verte et que chaque remarque de `claude[bot]` a reçu un correctif ou une justification.
- **Vers `develop`** : squash, accord explicite de Romain pour cette PR.
- **Release `develop` vers `main`** : commit de merge (jamais de squash, il casserait l'histoire), accord explicite. `merge.sh` fait ensuite avancer `develop` sur ce commit, sans `--force` : `main` exige une branche à jour, la release suivante serait sinon refusée. C'est le seul push direct admis sur `develop`.
- **Rattrapage `main` vers `develop`**, si `develop` a avancé pendant la release : PR fusionnée par un commit de merge, accord explicite.

Dans tous les cas, `merge.sh` ne fusionne que le commit vérifié et exige un `ci` réussi sur la PR elle-même : celui du push de la branche ne suffit pas.

Un déploiement dev en échec sur `develop` bloque la release : `merge.sh` exige tous les checks verts. C'est voulu, on ne met pas en production ce qui ne se déploie pas en dev.

## Rôles

| Qui                   | Fait                                                                        | Ne fait pas                                                   |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Romain                | valide la spec et le plan, donne l'accord de merge vers `develop` et `main` |                                                               |
| Session               | concerte, fait planifier, briefe les agents, vérifie, transmet les accords  | écrire le ticket, le plan                                     |
| `plan-agent`          | plan technique en commentaire du ticket                                     | décider du périmètre, écrire du code, poser un label          |
| `product-owner-agent` | tickets, statuts, labels, notes de clôture                                  | décider du périmètre, merger, « En cours » sans `plan-validé` |
| `release-agent`       | branches, PR, checks, merges autorisés, releases                            | juger une relecture, toucher au code                          |
| Agents de code        | livrent dans leur sous-branche                                              | ouvrir une PR, merger                                         |

## Mise en place restante (manuelle)

1. Automatisations du Project (interface GitHub, menu « … », Workflows) : Auto-add (dépôt `rhayedev/Job-Application-Tracker`, `is:issue is:open`), Item added → Backlog, Item closed → Fait, Auto-close issue quand Status passe à Fait, Auto-archive éteint.
2. Application GitHub Claude installée sur le dépôt (https://github.com/apps/claude), et le secret `CLAUDE_CODE_OAUTH_TOKEN` : `claude setup-token`, puis `gh secret set CLAUDE_CODE_OAUTH_TOKEN -R rhayedev/Job-Application-Tracker`.
3. Branche par défaut : rester sur `main` (les actions Claude lisent leur workflow sur la branche par défaut).
4. Une première release `develop` vers `main` : les deux relectures ne tournent qu'une fois leurs workflows sur `main`.
