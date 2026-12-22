# 0001. Outillage Claude Code

Date : 2026-12-22. Statut : acceptée.

## Contexte

Le dépôt n'avait que `CLAUDE.md`, une CI et un déploiement. Romain utilise déjà un outillage rodé sur d'autres projets ; reprendre le travail ici demande le même cadre.

## Décision

1. **Modèle de branches complet** (choix de Romain) : ticket, plan validé, `task/N-slug`, `feat/N-sujet`, PR vers `develop`, release vers `main`.
2. **Repris** : `plan-agent`, `product-owner-agent`, `release-agent`, `devops-agent`, les cinq skills, les scripts `scripts/pr/` avec leurs tests, la relecture de code et la relecture de sécurité (choix de Romain).
3. **Propres au dépôt** : `domain-agent`, `adapter-agent`, `next-agent`, `angular-agent`.
4. **Frontière hexagonale vérifiée par le lint**, au lieu de reposer sur la relecture.
5. **CI et relectures sur `ubuntu-latest`** : le dépôt est public. Nos workflows n'exposent aucun runner self-hosted à une PR ; contre une PR de fork qui en ajouterait un, la barrière est l'approbation des runs (`docs/job-tracker-architecture.md` § 13).
6. **`develop` avance sur le commit de release** (`merge.sh`) : `main` est protégée en mode strict, une release suivante serait sinon refusée.
7. **Rien ne fait confiance à un tiers** : `merge.sh` et `release.sh` refusent les PR de fork, `ci` doit avoir réussi, et les agents ne lisent que les commentaires de Romain (`AGENTS.md` § Contenu non fiable). Trouvé par l'audit de cette branche : l'outillage d'origine supposait un dépôt privé.

## Laissés

Ce qui ne sert pas ici : audit visuel sur appareils, miroir Notion, purge du stockage Actions (dépôt public), `test-agent` (redondant avec le TDD strict), et `.claude/settings.json` : la liste de commandes préautorisées reste à décider par Romain.

## Conséquences

- La première PR part d'une branche hors modèle (`chore/outillage-claude`), le modèle n'existant pas encore.
- Les relectures ne tournent qu'après une release, une fois leurs workflows sur `main`.
- Restent manuels : `docs/suivi-des-taches.md` § Mise en place restante.
- Le dépôt local vit dans `~/Repositories` : dans `~/Documents`, iCloud vidait les fichiers, `.git` compris.
