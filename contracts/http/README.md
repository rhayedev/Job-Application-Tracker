# Exemples de réponses de l'API

Un fichier JSON par corps de réponse d'`api-nest`, pour que les clients qui n'importent pas le domaine (`web-angular`) partent des mêmes formes que l'API.

## Règles

- Données fictives seulement (`Acme`, `example.test`) : le dépôt est public.
- Le corps tel que l'API le renvoie : ni champ ajouté, ni champ retiré, ni commentaire.
- En cas d'écart avec l'API, c'est l'exemple qui est corrigé.
- Tout nouveau fichier est vérifié par un test, sinon le test du dossier échoue.

## Qui les lit

- `apps/api-nest/src/contract-examples.http.spec.ts` les compare aux réponses de l'application et échoue s'ils divergent.
- Les tests de `web-angular`, à venir, les importeront par chemin relatif : ce dossier n'a pas de `package.json`.

## Erreurs

| Fichier                     | Cas                                                       |
| --------------------------- | --------------------------------------------------------- |
| `error.400.validation.json` | corps refusé à l'entrée : `message` est un tableau        |
| `error.400.refused.json`    | opération refusée par le domaine : `message` est un texte |
| `error.404.json`            | candidature inconnue                                      |
| `error.429.json`            | limite de requêtes atteinte                               |
