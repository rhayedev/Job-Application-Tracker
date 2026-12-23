# Job Tracker — règles essentielles

Conception complète : `docs/job-tracker-architecture.md`. Ce fichier ne résume que ce qui doit être respecté à chaque session.

## Frontière hexagonale — la règle qui ne doit jamais être cassée

- **`web-angular` n'importe JAMAIS `packages/core` (ni `packages/infrastructure`) directement.** Elle ne connaît que l'API HTTP exposée par `api-nest`, via `services/candidatures-api.service.ts`.
- Seuls `api-nest` et `web-next` ont le droit d'importer `packages/core` et `packages/infrastructure`.
- `packages/core` (domaine + use cases) a **zéro dépendance** à un framework (pas de Next.js, NestJS ou Angular dedans).
- Si une tâche impliquerait qu'Angular importe le domaine directement : s'arrêter et le signaler, ne pas contourner la règle même "temporairement".
- Garde-fou : ESLint refuse ces imports (`eslint.config.js`), vérifié par `scripts/ci/architecture-boundaries.test.mjs`. Ne jamais l'assouplir pour faire passer une tâche.

## TDD strict — non négociable

- Toujours test rouge → code minimal pour passer au vert → refactor. Jamais de code de production écrit avant son test.
- Cas invalides/interdits testés **avant** les cas valides (ex. transitions de statut invalides avant les valides).
- Ne jamais écrire un test après le code pour "confirmer" — le test doit précéder et échouer d'abord.

## Ordre d'implémentation (Phase A avant Phase B)

- **Phase A** (une seule fois, dans `packages/core` + `packages/infrastructure`) : value objects → entité `Candidature` (règles + transitions) → ports (interfaces seules, pas de test) → adapter en mémoire → use cases un par un → adapter MongoDB.
- **Ne jamais commencer la Phase B** (apps Next.js / NestJS / Angular) avant que la Phase A soit complète et testée.
- Ne jamais travailler sur les deux apps en même temps dans la même session — une app à la fois, en session dédiée.
- Utiliser le **Plan Mode** avant de toucher au code à chaque démarrage de nouvelle app ou sur une étape à forte décision métier (ex. règles de transition de statut).

## Stack — points à ne pas confondre

- Tests : Vitest partout (`packages/core`, `packages/infrastructure`, `web-next`, `web-angular`) **sauf** `api-nest` qui reste en Jest.
- Pas d'ODM MongoDB — driver natif `mongodb`. Le mapping domaine ↔ document est explicite dans l'adapter, jamais de magie de schéma.
- `app/layout.tsx` est obligatoire dans Next.js App Router ; dossiers co-localisés non-routés préfixés `_` (ex. `_components`).

## Sécurité — rappels systématiques

- Validation en deux couches : value objects du domaine (dernière ligne de défense) + DTOs/Server Actions en entrée. Le domaine ne fait jamais confiance à ce qui vient de l'extérieur.
- `api-nest` : le corps d'une route se déclare avec `@ValidatedBody(Dto)` (conception § 10, vérifié par ESLint).
- Jamais de valeur utilisateur brute dans un objet de requête MongoDB (pas de `collection.find(req.body)`).
- CORS NestJS : origine explicite de `web-angular`, jamais de wildcard `*`.
- Ne jamais logger le contenu du champ `notes` ni une chaîne de connexion MongoDB complète.
- `.env` jamais committé ; secrets jamais en dur, y compris dans `packages/infrastructure`.

## Hors scope MVP (ne pas anticiper)

- Pas d'authentification, pas de rôles, pas de champ `userId` "au cas où". Le point d'extension existe déjà via le pattern port/adapter — pas besoin de préparer quoi que ce soit maintenant.

## Git et CI

Détail : `docs/suivi-des-taches.md`.

- Chaque tâche naît d'un ticket GitHub n°N (Project « Job Tracker »), avec un plan validé par Romain (label `plan-validé`). Branche `task/N-slug` tirée de `develop`, sous-branches `feat/N-sujet`, PR finale vers `develop` avec « Closes #N », release `develop` vers `main`. Merge, jamais rebase, pour mettre une branche de ticket à jour.
- **Merge vers `develop` ou `main` : accord explicite de Romain, PR par PR** (`develop` déploie en dev, `main` en production). Merge libre vers `task/**` quand la CI est verte et les remarques traitées. Jamais de push direct sur `develop` ou `main`, sauf l'avance de `develop` faite par `scripts/pr/merge.sh` après une release.
- Toute remarque de `claude[bot]`, suggestions comprises, est appliquée ou justifiée en réponse (`/remarques`).
- Dépôt public : jamais de job de PR sur un runner self-hosted, jamais de donnée d'une vraie candidature dans un ticket, une PR ou un test.
- Identifiants en anglais ; commits, PR, tickets et documentation en français.

## Commandes

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test            # tous les packages (Storybook demande Chromium pour Playwright)
pnpm test:scripts    # frontière hexagonale et scripts de PR
pnpm build
```

## Pointeurs

- Agents, modèles, parallélisation : `AGENTS.md`. Skills : `SKILLS.md`. Relecture : `REVIEW.md`.
- Tickets, branches, merges : `docs/suivi-des-taches.md`. Décisions : `docs/decisions/`.
