---
name: remarques
description: "Traite les remarques des deux relectures (claude[bot] : code et sécurité) sur une PR de Job Tracker : lit synthèses et remarques en ligne, applique chaque remarque, même mineure, même formulée en suggestion, par un correctif poussé ou une justification réelle écrite en réponse, et répond à chaque commentaire pour dire ce qui a été fait. Déclencheur : /remarques 42."
argument-hint: "<PR>"
---

# /remarques : traiter les remarques de relecture d'une PR

Usage : `/remarques <PR>`. Appelée par `/cloture` entre `wait-checks.sh` et `merge.sh`, utilisable seule.

La règle (`CLAUDE.md` § Git et CI) : toute remarque de `claude[bot]`, suggestions comprises, est appliquée avant le merge ou justifiée en réponse au commentaire, jamais tacite ; chaque commentaire reçoit une réponse qui dit ce qui a été fait. Forme des remarques : § Sortie de `scripts/agents/code-review.md` et de `scripts/agents/security-review.md`.

## 1. Lire

`repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)`.

1. Synthèses : `gh api "repos/$repo/issues/<PR>/comments" --paginate --jq '.[] | select(.user.login=="claude[bot]") | "\(.id)\t\(.created_at)\n\(.body)\n"'`. Première ligne « Relecture de code (consultative) » ou « Relecture de sécurité (consultative) » : **deux agents sous le même compte**. La plus récente de chaque agent fait foi. `wait-checks.sh` n'imprime que les remarques en ligne, jamais ces synthèses. **Pas de synthèse ne veut pas dire pas de remarque** : si `wait-checks.sh` sort 2, la relecture n'a pas eu lieu (`/cloture` § 5).
2. Remarques en ligne : `gh api "repos/$repo/pulls/<PR>/comments" --paginate --jq '.[] | select(.user.login=="claude[bot]" and .in_reply_to_id==null) | "\(.id)\t\(.path):\(.line // .original_line)\n\(.body)\n"'`. Déjà répondue : un commentaire dont `in_reply_to_id` vaut cet identifiant.
3. Dresser la liste : identifiant, agent, classe (« Critique », « À corriger avant merge », « À noter », « Suggestion »), fichier et ligne.

## 2. Traiter chaque remarque

- **Correctif** : dans le worktree de la branche, test d'abord (TDD strict), correction, les vérifications de `CLAUDE.md` § Commandes, commit en français préfixé `#N `, push.
- **Justification réelle**, écrite en réponse : fait prouvé par le code, règle de `CLAUDE.md` citée, ou décision de Romain consignée dans le ticket. « Hors périmètre » ne compte que si un ticket reprend le point (le faire créer par le `product-owner-agent` et le citer).

Une remarque incomprise se demande à Romain ; elle ne se ferme pas.

## 3. Répondre

- En ligne : `gh api -X POST "repos/$repo/pulls/<PR>/comments/<id>/replies" -f body='Appliqué (<sha court>) : …'` ou `'Non appliqué : …'`.
- Synthèse : `gh pr comment <PR> --body '…'`, un point par remarque, dans l'ordre, avec le sha ou la justification.
- Jamais « vu » ni « ok ».

## 4. Vérifier qu'il ne reste rien

Après un push : `scripts/pr/wait-checks.sh <PR>` ; la relecture de code repasse en incrémental, celle de sécurité en entier. Nouvelles remarques : § 2 et § 3. Puis relancer les requêtes du § 1 : chaque identifiant a une réponse ou un correctif cité. Rendre à `/cloture` ou à Romain : traitées (sha), justifiées (lien), encore ouvertes. Le merge ne se décide pas ici.
