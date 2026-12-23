# shellcheck shell=bash source-path=SCRIPTDIR
# Tickets fermés par une PR (« Closes #N »), partagé par scripts/pr/merge.sh
# (fermeture au merge dans develop) et scripts/pr/ready.sh (« En relecture »
# au passage en prête). GitHub n'interprète ces mots-clés que
# pour une PR vers la branche par défaut (main) : vers develop, la PR n'est
# liée à aucun ticket (closingIssuesReferences vide), rien ne se ferme ni
# ne bouge dans le Project. Les scripts relisent donc le corps de la PR eux-mêmes.
#
# À sourcer : source "$(dirname "${BASH_SOURCE[0]}")/lib/closing-issues.sh"
# (source aussi lib/project-status.sh pour gh_capture et gh_failure).
set -euo pipefail

# shellcheck source=project-status.sh
source "$(dirname "${BASH_SOURCE[0]}")/project-status.sh"

# strip_code_and_comments : Markdown de stdin, sans ses blocs de code
# clôturés, son code en ligne ni ses commentaires HTML. Une seule passe, de
# gauche à droite : la première forme ouverte l'emporte, un commentaire qui
# contient ``` ou du code qui contient <!-- ne changent rien. Une forme
# retirée laisse un saut de ligne, pour ne pas coller un mot-clé à un #N.
# Un bloc ou un commentaire (en début de ligne) jamais refermé court
# jusqu'à la fin, comme à l'affichage. Le code en ligne ne passe pas d'un
# paragraphe, d'un titre, d'une citation ou d'un point de liste à l'autre :
# un backtick isolé ne cache pas la suite. Blocs indentés non traités.
# Pas d'apostrophe dans le programme : il est entre apostrophes.
strip_code_and_comments() {
  perl -0777 -pe '
    s/\r\n?/\n/g;
    s{
        # Bloc clos par au moins autant de caractères identiques, seuls sur leur ligne.
        ^ (?: [ \t>] | [-*+][ \t] | \d+[.)][ \t] )*
          (?<fence> (?<char>[`~]) \k<char>{2,} )
          (?: (?<=`) [^`\n]* | (?<=~) [^\n]* ) $
          .*? (?: ^ [ \t>]* \k<fence> \k<char>* [ \t]* $ | \z )
      | <!-- (?: -?> | .*? --> )
      | ^ [ ]{0,3} <!-- .* \z
        # Code en ligne, clos par une suite de backticks de même longueur.
      | (?<ticks>`++)
          (?: [^\n]
            | \n (?! [ \t]* (?: \n | [-*+][ \t] | \d+[.)][ \t] | \#{1,6}[ \t] | > | `{3} | ~{3} ) )
          )+?
          (?<!`) \k<ticks> (?!`)
        # Ni code ni commentaire : caractère échappé, backticks isolés.
      | (?<kept> \\[\\`<] | `++ )
    }{ defined $+{kept} ? $+{kept} : "\n" }gemsx;
  '
}

# closing_issue_numbers [corps] : numéros des tickets cités par un mot-clé
# de fermeture GitHub (close, closes, closed, fix, fixes, fixed, resolve,
# resolves, resolved ; casse indifférente ; deux-points facultatif), un par
# ligne, dédoublonnés, triés. Corps en argument, sinon lu sur stdin. Les
# références à un autre dépôt (owner/repo#N) sont ignorées : le mot-clé
# doit être suivi directement de #N. Ignorés aussi : blocs de code clôturés,
# code en ligne et commentaires HTML (strip_code_and_comments).
closing_issue_numbers() {
  local body
  if (($# > 0)); then body="$1"; else body="$(cat)"; fi
  body="$(strip_code_and_comments <<<"$body")"
  perl -ne 'while (/(?<![\w\/])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+#(\d+)(?![\w\/])/gi) { print "$1\n" }' <<<"$body" \
    | sort -nu
}

# read_issue <numéro> <dépôt> : vérifie que le numéro est une issue (gh
# issue view répond aussi pour une PR) et pose $issue_url, $issue_state.
# En échec, rend 1 et pose $issue_error (raison lisible), sans rien imprimer.
read_issue() {
  issue_url="" issue_state="" issue_error=""
  if ! gh_capture issue view "$1" --repo "$2" --json state,url; then
    issue_error="$(gh_failure "gh issue view")"; return 1
  fi
  issue_url="$(jq -r '.url // empty' <<<"$gh_out" 2>/dev/null)" || true
  # Variables de sortie, lues par l'appelant (d'où SC2034).
  # shellcheck disable=SC2034
  issue_state="$(jq -r '.state // empty' <<<"$gh_out" 2>/dev/null)" || true
  if [[ "$issue_url" != */issues/* ]]; then
    # shellcheck disable=SC2034
    issue_error="#$1 n'est pas une issue (${issue_url:-réponse illisible})"; return 1
  fi
}
