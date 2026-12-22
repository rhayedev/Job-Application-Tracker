# Skills de Job Tracker

Skills du projet (`.claude/skills/`), appelées par `/<nom>`. Une session déjà ouverte ne voit une nouvelle skill qu'après redémarrage.

| Skill       | Usage                                                    | Rôle                                                                                                                              |
| ----------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `tache`     | `/tache N`, `/tache N <sujet>`, `/tache nouveau <titre>` | Ouvre une tranche : lit le ticket et son plan, vérifie `plan-validé`, crée ou reprend la branche et son worktree, briefe l'agent. |
| `cloture`   | `/cloture N <sujet>`, `/cloture N`                       | Ferme une tranche : mise à jour, vérifications, PR, checks, remarques, merge selon la règle, note de clôture.                     |
| `remarques` | `/remarques <PR>`                                        | Traite chaque remarque de `claude[bot]` : correctif ou justification, et une réponse à chacune.                                   |
| `suivi`     | `/suivi`                                                 | Écart entre le Project et le dépôt, en lecture seule.                                                                             |
| `release`   | `/release <titre court>`                                 | Livre `develop` dans `main`, donc en production, sur accord explicite.                                                            |
