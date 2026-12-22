# REVIEW.md

Ce qu'un relecteur vérifie dans ce dépôt, lu par `/code-review`, par les skills de relecture et par la relecture de code en CI. Ce qui se vérifie par du code va dans ESLint ou un test, pas ici.

## Ce qui bloque une fusion

- Une règle métier ailleurs que dans `packages/core`.
- Un comportement ajouté ou changé sans test, ou un test modifié pour faire passer le code.
- Une règle de frontière ESLint assouplie ou désactivée.
- Une valeur reçue de l'extérieur dans une requête MongoDB sans type ni champ explicite.
- Le contenu de `notes`, une URI MongoDB ou un secret dans un journal, une erreur ou un fichier suivi.
- Un job de PR sur un runner self-hosted, ou `pull_request_target` : le dépôt est public.
- Un changement du format stocké dans MongoDB sans lecture prévue des documents existants.

## Ce qui mérite une question

- Une dépendance, un service externe ou un appel réseau au démarrage en plus.
- Une transition de statut qui diffère de `docs/job-tracker-architecture.md` § 2.
- Une règle appliquée dans une seule des deux apps.
- Une préparation de l'authentification ou d'un `userId` : hors périmètre du MVP.

## À ignorer

- Formatage, ordre des imports, nombres en dur : Prettier et ESLint s'en chargent.
- La sophistication de l'architecture : elle est voulue (`README.md`).

## Contexte utile

- Commandes : `CLAUDE.md` § Commandes.
- Zones sensibles : `packages/infrastructure`, `apps/api-nest`, les Server Actions d'`apps/web-next`, `.github/workflows/`, `infra/`, `docker-compose*.yml`.
