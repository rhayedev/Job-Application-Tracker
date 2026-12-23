// Tests à blanc de scripts/pr/merge.sh, ready.sh, wait-checks.sh… et de
// scripts/pr/lib/closing-issues.sh, lancés par
// `pnpm test:scripts`. Jamais le vrai gh ni le dépôt : un faux `gh`
// en tête du PATH journalise ses arguments (séparateurs ASCII US/RS) et
// rend des réponses canoniques ; merge.sh tourne dans un clone jetable d'un
// dépôt nu local (git fetch, worktree, rev-parse réels). Tout vit dans un
// répertoire mktemp supprimé à la fin.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, test } from "node:test";
import { URL, fileURLToPath } from "node:url";

const mergeScript = fileURLToPath(new URL("./merge.sh", import.meta.url));
const readyScript = fileURLToPath(new URL("./ready.sh", import.meta.url));
const newTaskScript = fileURLToPath(new URL("./new-task.sh", import.meta.url));
const releaseScript = fileURLToPath(new URL("./release.sh", import.meta.url));
const waitScript = fileURLToPath(new URL("./wait-checks.sh", import.meta.url));
const closingLib = fileURLToPath(new URL("./lib/closing-issues.sh", import.meta.url));

const REPO = "rhayedev/Job-Application-Tracker";
const PR_NUMBER = "240";
const PR_TITLE = "Fermeture des tickets au merge";
const ARG_SEPARATOR = "\x1f";
const CALL_SEPARATOR = "\x1e";
const issueUrl = (number) => `https://github.com/${REPO}/issues/${number}`;

const root = mkdtempSync(join(tmpdir(), "job-tracker-pr-scripts-"));
after(() => rmSync(root, { recursive: true, force: true }));

// Faux gh. Réglages par variables d'environnement :
// FAKE_PR_JSON (gh pr view), FAKE_MERGE_OID (gh pr view --json mergeCommit),
// FAKE_ITEMS_JSON (gh project item-list), FAKE_FAIL (« issue-close
// project-item-list » : sous-commandes en échec), FAKE_PULLS (numéros qui
// sont des PR), FAKE_CLOSED (issues déjà fermées), FAKE_LABELS (labels des
// issues, « numéro:label,label » séparés par des espaces ; aucun par défaut),
// FAKE_CHECKS (gh pr checks), ou FAKE_CHECKS_STEPS pour une réponse par appel :
// [{ checks | out, err, code }], la dernière est répétée.
const fakeBin = join(root, "bin");
mkdirSync(fakeBin, { recursive: true });
const fakeGh = join(fakeBin, "gh");
writeFileSync(
  fakeGh,
  `#!/usr/bin/env bash
set -euo pipefail
{ printf '%s\\x1f' "$@"; printf '\\x1e'; } >>"$FAKE_GH_LOG"
key="$1-\${2:-}"
default_checks='[{"name":"ci","bucket":"pass","event":"pull_request"}]'
# Comme le vrai gh, ne rend que les champs demandés par --json : un champ lu
# mais pas demandé vaut null.
json_fields=""
for ((i = 1; i < $#; i++)); do
  if [[ "\${!i}" == --json ]]; then next=$((i + 1)); json_fields="\${!next}"; fi
done
only_requested() {
  jq -c --arg fields "$json_fields" '($fields | split(",")) as $f
    | def pick: with_entries(select(.key as $k | $f | index($k)));
      if type == "array" then map(pick) else pick end'
}
if [[ " \${FAKE_FAIL:-} " == *" $key "* ]]; then
  case "$1" in
    project) echo "error: your authentication token is missing required scopes [project read:project]" >&2 ;;
    *) echo "HTTP 403: Resource not accessible by integration" >&2 ;;
  esac
  exit 1
fi
case "$key" in
  repo-view) echo "${REPO}" ;;
  pr-view)
    if [[ " $* " == *" mergeCommit "* ]]; then
      jq -cn --arg oid "$FAKE_MERGE_OID" '{mergeCommit: {oid: $oid}}'
    else
      only_requested <<<"$FAKE_PR_JSON"
    fi ;;
  pr-checks)
    if [[ -n "\${FAKE_CHECKS_STEPS:-}" ]]; then
      echo >>"$FAKE_GH_LOG.steps"
      step="$(jq -c --argjson n "$(grep -c '' "$FAKE_GH_LOG.steps")" '.[$n - 1] // .[-1]' <<<"$FAKE_CHECKS_STEPS")"
      if jq -e 'has("checks")' <<<"$step" >/dev/null; then jq -c .checks <<<"$step" | only_requested; else jq -r '.out // empty' <<<"$step"; fi
      jq -r '.err // empty' <<<"$step" >&2
      exit "$(jq -r '.code // 0' <<<"$step")"
    fi
    only_requested <<<"\${FAKE_CHECKS:-$default_checks}" ;;
  pr-list)
    filter=.
    while (($#)); do [[ "$1" == --jq ]] && filter="$2"; shift; done
    jq -r "$filter" <<<"\${FAKE_PR_LIST:-[]}" ;;
  api-*/annotations) printf '%s\\n' "\${FAKE_ANNOTATIONS:-[]}" | jq -r "$4" ;;
  api-*) ;;
  pr-create|pr-edit) ;;
  pr-merge|pr-ready|issue-close|project-item-edit) ;;
  issue-view)
    kind=issues state=OPEN
    [[ " \${FAKE_PULLS:-} " == *" $3 "* ]] && kind=pull
    [[ " \${FAKE_CLOSED:-} " == *" $3 "* ]] && state=CLOSED
    labels='[]'
    for entry in \${FAKE_LABELS:-}; do
      [[ "\${entry%%:*}" == "$3" ]] && labels="$(jq -cn --arg l "\${entry#*:}" '$l | split(",") | map({name: .})')"
    done
    jq -cn --arg url "https://github.com/${REPO}/$kind/$3" --arg state "$state" --arg title "Titre du ticket $3" --argjson labels "$labels" \
      '{url: $url, state: $state, title: $title, labels: $labels}' ;;
  project-item-list) printf '%s\\n' "$FAKE_ITEMS_JSON" ;;
  project-item-add) echo '{"id":"PVTI_added"}' ;;
  project-field-list)
    echo '{"fields":[{"id":"PVTSSF_status","name":"Status","options":[{"id":"opt_backlog","name":"Backlog"},{"id":"opt_progress","name":"En cours"},{"id":"opt_review","name":"En relecture"},{"id":"opt_done","name":"Fait"}]}]}' ;;
  project-view) echo "PVT_project" ;;
  *) echo "faux gh : appel inattendu $*" >&2; exit 99 ;;
esac
`,
);
chmodSync(fakeGh, 0o755);

// Git isolé de la configuration de l'utilisateur (signature, hooks…).
const emptyGitConfig = join(root, "gitconfig");
writeFileSync(emptyGitConfig, "");
const baseEnv = {
  ...process.env,
  PATH: `${fakeBin}:${process.env.PATH}`,
  GIT_CONFIG_GLOBAL: emptyGitConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  FAKE_ITEMS_JSON: JSON.stringify({ items: [] }),
};

let scenarioCount = 0;
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    env: baseEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

// Dépôt nu (origin) avec develop, la base et la branche de la PR ; clone
// sur la branche de la PR ; « merge distant » simulé par un commit poussé
// sur la base, dont l'oid est rendu par le faux gh (mergeCommit). headOid :
// commit poussé de la branche de la PR (headRefOid).
const makeRepo = (base, head) => {
  scenarioCount += 1;
  const dir = join(root, `scenario-${scenarioCount}`);
  const origin = join(dir, "origin.git");
  const clone = join(dir, "clone");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "--bare", "-b", "develop", origin);
  git(dir, "clone", "-q", origin, clone);
  git(clone, "commit", "-q", "--allow-empty", "-m", "initial");
  git(clone, "push", "-q", "origin", "HEAD:refs/heads/develop");
  if (base !== "develop") git(clone, "push", "-q", "origin", `HEAD:refs/heads/${base}`);
  git(clone, "switch", "-q", "-c", head);
  git(clone, "commit", "-q", "--allow-empty", "-m", "travail");
  git(clone, "push", "-q", "origin", `HEAD:refs/heads/${head}`);
  const tree = git(clone, "rev-parse", `origin/${base}^{tree}`);
  const mergeOid = git(clone, "commit-tree", tree, "-p", `origin/${base}`, "-m", `${PR_TITLE} (#${PR_NUMBER})`);
  git(clone, "push", "-q", "origin", `${mergeOid}:refs/heads/${base}`);
  return {
    dir,
    clone,
    headOid: git(clone, "rev-parse", head),
    mergeOid,
    shortOid: git(clone, "rev-parse", "--short", mergeOid),
  };
};

const prJson = ({ base, head = "task/212-x", headOid, body, isDraft = false, isCrossRepository = false }) =>
  JSON.stringify({
    baseRefName: base,
    headRefName: head,
    headRefOid: headOid,
    body,
    isDraft,
    isCrossRepository,
    state: "OPEN",
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    title: PR_TITLE,
  });

// Délai de garde : une boucle sans fin échoue au lieu de bloquer la suite.
const RUN_TIMEOUT_MS = 30_000;

const run = (script, cwd, env, args = []) => {
  scenarioCount += 1;
  const log = join(root, `gh-${scenarioCount}.log`);
  const result = spawnSync(script, [PR_NUMBER, ...args], {
    cwd,
    timeout: RUN_TIMEOUT_MS,
    encoding: "utf8",
    env: { ...baseEnv, FAKE_GH_LOG: log, ...env },
  });
  const calls = existsSync(log)
    ? readFileSync(log, "utf8")
        .split(CALL_SEPARATOR)
        .filter(Boolean)
        .map((call) => call.split(ARG_SEPARATOR).slice(0, -1))
    : [];
  return { ...result, calls };
};

const callsOf = (calls, command, sub) => calls.filter((args) => args[0] === command && args[1] === sub);
const flag = (args, name) => args[args.indexOf(name) + 1];

// Le commit fusionné est celui dont les checks ont été lus : un commit poussé
// entre les deux doit faire refuser le merge par GitHub.
test("merge.sh : refus sans headRefOid (absent, nul ou vide)", () => {
  const { clone, mergeOid } = makeRepo("develop", "task/212-x");
  for (const headOid of [undefined, null, ""]) {
    const { status, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ base: "develop", body: "Closes #212", headOid }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 1);
    assert.match(stderr, /commit de tête inconnu/);
    assert.equal(callsOf(calls, "pr", "merge").length, 0);
  }
});

// Une branche locale qui ne pointe pas sur le commit fusionné peut porter des
// commits jamais poussés : la supprimer ne les laisserait que dans le reflog.
for (const [base, head] of [
  ["develop", "task/212-x"],
  ["task/212-x", "feat/212-y"],
]) {
  test(`merge.sh, base ${base} : branche locale avec un commit non poussé, conservée avec un message`, () => {
    const { clone, headOid, mergeOid } = makeRepo(base, head);
    git(clone, "commit", "-q", "--allow-empty", "-m", "jamais poussé");
    const unpushedOid = git(clone, "rev-parse", head);
    const { status, stderr } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base, head, body: "Closes #212" }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 0, stderr);
    assert.equal(git(clone, "rev-parse", `refs/heads/${head}`), unpushedOid);
    assert.match(stderr, new RegExp(`branche locale ${head} conservée : .*commit fusionné`));
  });
}

test("merge.sh : branche locale en retard sur le commit fusionné, conservée avec un message", () => {
  const { clone, headOid, mergeOid } = makeRepo("develop", "task/212-x");
  git(clone, "reset", "-q", "--hard", "HEAD~1");
  const { status, stderr } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "develop", body: "Closes #212" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.equal(git(clone, "branch", "--list", "task/212-x"), "task/212-x");
  assert.match(stderr, /branche locale task\/212-x conservée : .*commit fusionné/);
});

test("merge.sh, base develop : ferme chaque ticket « Closes/Fixes #N » avec un commentaire qui cite la PR", () => {
  const { clone, headOid, mergeOid, shortOid } = makeRepo("develop", "task/212-x");
  const { status, stdout, stderr, calls } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "develop", body: "Closes #212 et Fixes #40" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(callsOf(calls, "pr", "merge")[0], [
    "pr",
    "merge",
    PR_NUMBER,
    "--repo",
    REPO,
    "--match-head-commit",
    headOid,
    "--squash",
    "--delete-branch",
  ]);
  const closes = callsOf(calls, "issue", "close");
  assert.deepEqual(
    closes.map((args) => args[2]),
    ["40", "212"],
  );
  for (const args of closes) {
    assert.equal(flag(args, "--repo"), REPO);
    assert.equal(flag(args, "--reason"), "completed");
    const comment = flag(args, "--comment");
    assert.match(comment, new RegExp(`PR #${PR_NUMBER} « ${PR_TITLE} »`));
    assert.match(comment, new RegExp(`commit ${shortOid}\\b`));
  }
  assert.match(stdout, /Ticket #212 fermé/);
  assert.match(stdout, /Ticket #40 fermé/);
  assert.match(stdout, new RegExp(`PR #${PR_NUMBER} mergée dans develop`));
  assert.match(stdout, /develop local resynchronisé/);
  assert.equal(git(clone, "branch", "--show-current"), "develop");
  assert.equal(git(clone, "branch", "--list", "task/212-x"), "");
});

// Livraison partielle d'un ticket vers develop. La branche de
// tête task/N-… n'est supprimée que si le ticket N est cité par « Closes » :
// une PR (« Closes #260 … #264 », « Refs #222 ») aurait sinon supprimé
// task/222, dont les PR feat/222-… suivantes ont besoin. Tête qui n'est pas
// task/N-… : au moins un « Closes ». Branche conservée sur origin comme en
// local, et toujours branche courante.
const keptBranchCases = [
  {
    head: "task/222-x",
    body: "Refs #222, livraison partielle",
    message: /branche conservée : livraison partielle, le ticket #222 de la branche n'est pas dans les Closes/,
  },
  {
    head: "task/222-x",
    body: "Closes #260, Closes #261\nRefs #222",
    message: /branche conservée : livraison partielle, le ticket #222 de la branche n'est pas dans les Closes/,
  },
  {
    head: "fix-x",
    body: "Refs #222",
    message: /branche conservée : livraison partielle, pas de Closes #N/,
  },
];
for (const { head, body, message } of keptBranchCases) {
  test(`merge.sh, base develop, tête ${head}, « ${body.replace("\n", " ")} » : squash sans --delete-branch, branche conservée`, () => {
    const { clone, headOid, mergeOid } = makeRepo("develop", head);
    const { status, stdout, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base: "develop", head, body }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 0, stderr);
    assert.deepEqual(callsOf(calls, "pr", "merge"), [
      ["pr", "merge", PR_NUMBER, "--repo", REPO, "--match-head-commit", headOid, "--squash"],
    ]);
    assert.match(stdout, message);
    assert.equal(git(clone, "branch", "--show-current"), head);
    assert.equal(git(clone, "branch", "--list", head), `* ${head}`);
    assert.match(stdout, new RegExp(`PR #${PR_NUMBER} mergée dans develop`));
  });
}

const deletedBranchCases = [
  { head: "task/222-x", body: "Closes #260\nCloses #222" },
  { head: "fix-x", body: "Closes #300" },
];
for (const { head, body } of deletedBranchCases) {
  test(`merge.sh, base develop, tête ${head}, « ${body.replace("\n", " ")} » : squash avec --delete-branch`, () => {
    const { clone, headOid, mergeOid } = makeRepo("develop", head);
    const { status, stdout, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base: "develop", head, body }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 0, stderr);
    assert.deepEqual(callsOf(calls, "pr", "merge"), [
      ["pr", "merge", PR_NUMBER, "--repo", REPO, "--match-head-commit", headOid, "--squash", "--delete-branch"],
    ]);
    assert.doesNotMatch(stdout, /branche conservée/);
    assert.equal(git(clone, "branch", "--list", head), "");
  });
}

// Remise à jour de develop depuis main : un squash laisserait develop en
// retard sur main, et main ne se supprime jamais, « Closes #N » ou non.
for (const body of ["Closes #212", ""]) {
  test(`merge.sh, main vers develop, corps « ${body} » : commit de merge, main conservée`, () => {
    const { clone, headOid, mergeOid } = makeRepo("develop", "main");
    const { status, stdout, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base: "develop", head: "main", body }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 0, stderr);
    assert.deepEqual(callsOf(calls, "pr", "merge"), [
      ["pr", "merge", PR_NUMBER, "--repo", REPO, "--match-head-commit", headOid, "--merge"],
    ]);
    assert.equal(git(clone, "rev-parse", "refs/heads/main"), headOid);
    assert.equal(git(clone, "ls-remote", "origin", "refs/heads/main").split("\t")[0], headOid);
    assert.doesNotMatch(stdout, /livraison partielle/);
  });
}

test("merge.sh, base main : commit de merge, sans --delete-branch", () => {
  const { clone, headOid, mergeOid } = makeRepo("main", "release-x");
  const { status, stderr, calls } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "main", head: "develop", body: "Closes #212" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(callsOf(calls, "pr", "merge")[0], [
    "pr",
    "merge",
    PR_NUMBER,
    "--repo",
    REPO,
    "--match-head-commit",
    headOid,
    "--merge",
  ]);
  assert.equal(callsOf(calls, "issue", "close").length, 0);
});

// main est protégée en mode strict : la PR de release suivante exige que
// develop contienne le commit de merge de la précédente.
test("merge.sh, base main : develop avance sur le commit de release", () => {
  const { clone, headOid, mergeOid } = makeRepo("main", "release-x");
  const { status, stdout, stderr } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "main", head: "develop", body: "" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.equal(git(clone, "ls-remote", "origin", "refs/heads/develop").split("\t")[0], mergeOid);
  assert.match(stdout, /develop avancée sur main/);
});

test("merge.sh, base main : develop a bougé entre-temps, elle n'est pas écrasée et le script réussit", () => {
  const { clone, headOid, mergeOid } = makeRepo("main", "release-x");
  git(clone, "push", "-q", "origin", "release-x:refs/heads/develop");
  const developOid = git(clone, "rev-parse", "release-x");
  const { status, stderr } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "main", head: "develop", body: "" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.equal(git(clone, "ls-remote", "origin", "refs/heads/develop").split("\t")[0], developOid);
  assert.match(stderr, /develop non avancée sur main/);
});

// Dépôt public : n'importe qui peut ouvrir une PR, y compris depuis une
// branche nommée develop ou task/N-….
for (const [base, head] of [
  ["main", "develop"],
  ["develop", "task/212-x"],
  ["task/12-x", "feat/12-y"],
]) {
  for (const isCrossRepository of [true, null]) {
    test(`merge.sh, base ${base} : refus si isCrossRepository vaut ${isCrossRepository}`, () => {
      const { clone, headOid, mergeOid } = makeRepo(base, "tete-locale");
      const { status, stderr, calls } = run(mergeScript, clone, {
        FAKE_PR_JSON: prJson({ headOid, base, head, body: "", isCrossRepository }),
        FAKE_MERGE_OID: mergeOid,
      });
      assert.equal(status, 1);
      assert.match(stderr, /fork/);
      assert.equal(callsOf(calls, "pr", "merge").length, 0);
    });
  }
}

const check = (name, bucket, event = "pull_request", job = 1) => ({
  name,
  bucket,
  event,
  link: `https://github.com/${REPO}/actions/runs/11/job/${job}`,
});
// Checks d'une PR develop vers main : ceux du push sur develop s'y ajoutent.
const releaseChecks = [
  check("ci", "pass"),
  check("review", "pass"),
  check("ci", "pass", "push"),
  check("deploy-dev", "pass", "push"),
  check("deploy-prod", "skipping", "push"),
];

// Un seul clone : un refus ne touche à rien.
const refusedRepo = makeRepo("task/12-x", "feat/12-y");
for (const [label, checks, message] of [
  ["ci absent", [check("review", "skipping")], /check ci de la PR n'a pas réussi \(absent\)/],
  ["ci sauté", [check("ci", "skipping"), check("review", "pass")], /check ci de la PR n'a pas réussi \(sauté\)/],
  ["ci de push seul", [check("ci", "pass", "push")], /seul le ci du push existe/],
  [
    "ci de push réussi, ci de PR sauté",
    [check("ci", "pass", "push"), check("ci", "skipping")],
    /check ci de la PR n'a pas réussi \(sauté\)/,
  ],
]) {
  test(`merge.sh : refus sans check ci de PR réussi, ${label}`, () => {
    const { clone, headOid, mergeOid } = refusedRepo;
    const { status, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base: "task/12-x", head: "feat/12-y", body: "" }),
      FAKE_MERGE_OID: mergeOid,
      FAKE_CHECKS: JSON.stringify(checks),
    });
    assert.equal(status, 1);
    assert.match(stderr, message);
    assert.equal(callsOf(calls, "pr", "merge").length, 0);
  });
}

for (const isCrossRepository of [true, null]) {
  test(`ready.sh : refus si isCrossRepository vaut ${isCrossRepository}`, () => {
    const { clone } = makeRepo("develop", "task/212-x");
    const { status, stderr, calls } = run(readyScript, clone, {
      FAKE_PR_JSON: prJson({ base: "develop", body: "Closes #12", isDraft: true, isCrossRepository }),
    });
    assert.equal(status, 1);
    assert.match(stderr, /fork/);
    assert.equal(callsOf(calls, "pr", "ready").length, 0);
    assert.equal(calls.filter((args) => args[0] === "project").length, 0);
  });
}

// Une relecture que l'action a ignorée laisse un check vert : seule
// l'annotation « Relecture non exécutée » le dit.
const reviewCheck = check("security-review", "pass", "pull_request", 77);
for (const [label, env, expected] of [
  ["relecture ignorée", { FAKE_ANNOTATIONS: '[{"title":"Relecture non exécutée"}]' }, 2],
  ["annotations illisibles", { FAKE_FAIL: `api-repos/${REPO}/check-runs/77/annotations` }, 2],
  ["relecture faite", {}, 0],
]) {
  test(`wait-checks.sh, ${label} : sort ${expected}`, () => {
    const { clone } = makeRepo("develop", "task/212-x");
    const { status, stdout, calls } = run(waitScript, clone, {
      FAKE_CHECKS: JSON.stringify([check("ci", "pass"), reviewCheck]),
      ...env,
    });
    assert.equal(status, expected);
    assert.equal(callsOf(calls, "api", `repos/${REPO}/check-runs/77/annotations`).length, 1);
    if (expected === 2) assert.match(stdout, /security-review.*relecture/);
  });
}

// Juste après l'ouverture d'une PR, seuls les checks du push existent : le vert
// ne vaut que si ci a tourné pour la PR. Aucune attente réelle : intervalle et
// délai d'apparition à 0, ou réponses successives du faux gh.
const waitChecks = (env, args) => run(waitScript, root, env, args);
const checksCalls = (calls) => callsOf(calls, "pr", "checks").length;

for (const [label, checks, message] of [
  ["aucun check", [], /aucun check ci de la PR après 0 s/],
  ["ci de push seul", [check("ci", "pass", "push")], /aucun check ci de la PR après 0 s.*seul le ci du push existe/],
  [
    "ci de push seul, déploiement en cours",
    [check("ci", "pass", "push"), check("deploy-dev", "pending", "push")],
    /aucun check ci de la PR après 0 s.*seul le ci du push existe/,
  ],
]) {
  test(`wait-checks.sh, ${label} : sort 1 une fois le délai d'apparition passé`, () => {
    const { status, stdout, stderr } = waitChecks({ FAKE_CHECKS: JSON.stringify(checks) }, ["0", "0"]);
    assert.equal(status, 1);
    assert.match(stderr, message);
    assert.doesNotMatch(stdout, /tous les checks sont verts/);
  });
}

test("wait-checks.sh, ci de PR sauté : sort 1 sans attendre, même avec un ci de push vert", () => {
  const { status, stderr, calls } = waitChecks({
    FAKE_CHECKS: JSON.stringify([check("ci", "skipping"), check("ci", "pass", "push")]),
  });
  assert.equal(status, 1);
  assert.match(stderr, /check ci de la PR sauté/);
  assert.equal(checksCalls(calls), 1);
});

test("wait-checks.sh : délai d'apparition qui n'est pas un nombre de secondes, refus sans appel à gh", () => {
  const { status, stderr, calls } = waitChecks({}, ["0", "10m"]);
  assert.equal(status, 1);
  assert.match(stderr, /délai/);
  assert.equal(calls.length, 0);
});

test("wait-checks.sh, ci de PR apparu après celui du push : attend sa réussite", () => {
  const push = check("ci", "pass", "push");
  const { status, stdout, stderr, calls } = waitChecks(
    {
      FAKE_CHECKS_STEPS: JSON.stringify([
        { checks: [push] },
        { checks: [push] },
        { checks: [push, check("ci", "pending")] },
        { checks: [push, check("ci", "pass")] },
      ]),
    },
    ["0"],
  );
  assert.equal(status, 0, stderr);
  assert.equal(checksCalls(calls), 4);
  assert.match(stdout, /tous les checks sont verts/);
});

// gh pr checks peut sortir en erreur sans être en panne : checks en attente
// (8) ou rouges (1) avec leur liste, ou aucun check encore (1, sans liste).
const steps = (...list) => ({ FAKE_CHECKS_STEPS: JSON.stringify(list) });
const outage = { err: "error connecting to api.github.com", code: 1 };
const green = { checks: [check("ci", "pass")] };

test("wait-checks.sh, gh en panne : erreur affichée et sortie 1 au troisième échec de suite", () => {
  const { status, stderr, calls } = waitChecks(steps(outage), ["0"]);
  assert.equal(status, 1);
  assert.equal(checksCalls(calls), 3);
  assert.match(stderr, /gh pr checks a échoué 3 fois de suite.*error connecting to api\.github\.com/s);
});

test("wait-checks.sh, réponse illisible de gh sans code d'erreur : comptée comme une panne", () => {
  const { status, stderr, calls } = waitChecks(steps({ out: "<html>" }), ["0"]);
  assert.equal(status, 1);
  assert.equal(checksCalls(calls), 3);
  assert.match(stderr, /gh pr checks a échoué 3 fois de suite.*réponse illisible/s);
});

test("wait-checks.sh, checks rouges avec un code d'erreur : un échec de check, pas une panne", () => {
  const { status, stdout, stderr, calls } = waitChecks(steps({ checks: [check("ci", "fail")], code: 1 }), ["0"]);
  assert.equal(status, 1);
  assert.equal(checksCalls(calls), 1);
  assert.match(stdout, /au moins un check a échoué/);
  assert.equal(stderr, "");
});

for (const [label, before] of [
  ["checks en attente (code 8)", Array(4).fill({ checks: [check("ci", "pending")], code: 8 })],
  ["aucun check encore (code 1)", Array(4).fill({ err: "no checks reported on the 'task/212-x' branch", code: 1 })],
  ["pannes passagères", [outage, outage, { checks: [check("ci", "pending")] }, outage, outage]],
]) {
  test(`wait-checks.sh, ${label} : continue d'attendre, puis sort 0`, () => {
    const { status, stderr, calls } = waitChecks(steps(...before, green), ["0"]);
    assert.equal(status, 0, stderr);
    assert.equal(checksCalls(calls), before.length + 1);
  });
}

test("wait-checks.sh, un check rouge et un autre en attente : sort 1 sans attendre le second", () => {
  const { status, stdout, calls } = waitChecks(
    steps({ checks: [check("ci", "fail"), check("deploy-dev", "pending", "push")] }, green),
    ["0"],
  );
  assert.equal(status, 1);
  assert.equal(checksCalls(calls), 1);
  assert.match(stdout, /au moins un check a échoué/);
});

// Horloge simulée : le faux `sleep` avance l'heure que rend le faux `date +%s`.
const clockBin = join(root, "clock-bin");
mkdirSync(clockBin);
writeFileSync(
  join(clockBin, "sleep"),
  `#!/usr/bin/env bash
echo $(($(cat "$FAKE_CLOCK") + $1)) >"$FAKE_CLOCK.new" && mv "$FAKE_CLOCK.new" "$FAKE_CLOCK"
`,
);
writeFileSync(
  join(clockBin, "date"),
  `#!/usr/bin/env bash
if [[ "$*" == "+%s" ]]; then cat "$FAKE_CLOCK"; else echo "2026-01-01T00:00:00Z"; fi
`,
);
for (const name of ["sleep", "date"]) chmodSync(join(clockBin, name), 0o755);

for (const [label, gone, expected] of [
  ["ci recréé à temps : sort 0", 2, 0],
  ["ci jamais recréé : sort 1", 4, 1],
]) {
  test(`wait-checks.sh, push pendant l'attente, ${label}`, () => {
    // ci existe jusqu'à 400 s, au-delà du délai de 300 s, qui repart donc de là.
    const running = Array(5).fill({ checks: [check("ci", "pending")] });
    const clock = join(root, `clock-${gone}`);
    writeFileSync(clock, "1000");
    const { status, stderr } = waitChecks(
      {
        ...steps(...running, ...Array(gone).fill({ checks: [] }), green),
        FAKE_CLOCK: clock,
        PATH: `${clockBin}:${fakeBin}:${process.env.PATH}`,
      },
      ["100", "300"],
    );
    assert.equal(status, expected, stderr);
  });
}

test("PR de release, checks de push et de PR mêlés : wait-checks.sh sort 0, merge.sh merge", () => {
  const env = { FAKE_CHECKS: JSON.stringify(releaseChecks) };
  assert.equal(waitChecks(env).status, 0);
  const { clone, headOid, mergeOid } = makeRepo("main", "release-x");
  const { status, stderr, calls } = run(mergeScript, clone, {
    ...env,
    FAKE_PR_JSON: prJson({ headOid, base: "main", head: "develop", body: "" }),
    FAKE_MERGE_OID: mergeOid,
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "pr", "merge").length, 1);
});

test("release.sh : une PR de fork nommée develop n'est pas prise pour la release", () => {
  const { clone } = makeRepo("main", "release-x");
  const { status, stderr, calls } = run(releaseScript, clone, {
    FAKE_PR_LIST: JSON.stringify([{ number: 666, isCrossRepository: true }]),
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "pr", "edit").length, 0);
  assert.equal(callsOf(calls, "pr", "create").length, 1);
});

test("release.sh : la release déjà ouverte depuis le dépôt est mise à jour", () => {
  const { clone } = makeRepo("main", "release-x");
  const { status, stderr, calls } = run(releaseScript, clone, {
    FAKE_PR_LIST: JSON.stringify([
      { number: 666, isCrossRepository: true },
      { number: 41, isCrossRepository: false },
    ]),
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "pr", "edit")[0][2], "41");
});

test("merge.sh : un échec de gh issue close ne fait pas échouer le script", () => {
  const { clone, headOid, mergeOid } = makeRepo("develop", "task/212-x");
  const { status, stdout, stderr, calls } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "develop", body: "Closes #212" }),
    FAKE_MERGE_OID: mergeOid,
    FAKE_FAIL: "issue-close",
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "issue", "close").length, 1);
  assert.match(stderr, /Ticket #212 non fermé : gh issue close a échoué \(HTTP 403/);
  assert.match(stdout, new RegExp(`PR #${PR_NUMBER} mergée dans develop`));
});

test("merge.sh : un numéro de PR ou un ticket déjà fermé n'est pas fermé, message sur stderr", () => {
  const { clone, headOid, mergeOid } = makeRepo("develop", "task/212-x");
  const { status, stderr, calls } = run(mergeScript, clone, {
    FAKE_PR_JSON: prJson({ headOid, base: "develop", body: "Closes #239, closes #7, closes #212" }),
    FAKE_MERGE_OID: mergeOid,
    FAKE_PULLS: "239",
    FAKE_CLOSED: "7",
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(
    callsOf(calls, "issue", "close").map((args) => args[2]),
    ["212"],
  );
  assert.match(stderr, /Ticket #239 non fermé : #239 n'est pas une issue/);
  assert.match(stderr, /Ticket #7 non fermé : déjà dans l'état CLOSED/);
});

test("merge.sh, base task/* : squash avec --delete-branch, avec ou sans « Closes #N », aucune fermeture de ticket", () => {
  for (const body of ["Closes #212", "Refs #212"]) {
    const { clone, headOid, mergeOid } = makeRepo("task/212-x", "feat/212-y");
    const { status, stderr, calls } = run(mergeScript, clone, {
      FAKE_PR_JSON: prJson({ headOid, base: "task/212-x", head: "feat/212-y", body }),
      FAKE_MERGE_OID: mergeOid,
    });
    assert.equal(status, 0, stderr);
    assert.deepEqual(callsOf(calls, "pr", "merge"), [
      ["pr", "merge", PR_NUMBER, "--repo", REPO, "--match-head-commit", headOid, "--squash", "--delete-branch"],
    ]);
    assert.equal(git(clone, "branch", "--list", "feat/212-y"), "");
    assert.equal(callsOf(calls, "issue", "close").length, 0);
    assert.equal(callsOf(calls, "issue", "view").length, 0);
  }
});

const readyCwd = () => {
  scenarioCount += 1;
  const dir = join(root, `ready-${scenarioCount}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

test("ready.sh, base develop : gh pr ready puis ticket « En relecture » dans le Project", () => {
  const { status, stdout, stderr, calls } = run(readyScript, readyCwd(), {
    FAKE_PR_JSON: prJson({ base: "develop", body: "Closes #212", isDraft: true }),
    FAKE_ITEMS_JSON: JSON.stringify({
      items: [{ id: "PVTI_212", status: "En cours", content: { url: issueUrl(212) } }],
    }),
  });
  assert.equal(status, 0, stderr);
  const commands = calls.map((args) => `${args[0]} ${args[1]}`);
  assert.ok(commands.indexOf("pr ready") < commands.indexOf("project item-edit"), commands.join(", "));
  assert.deepEqual(callsOf(calls, "pr", "ready")[0], ["pr", "ready", PR_NUMBER, "--repo", REPO]);
  const [edit] = callsOf(calls, "project", "item-edit");
  assert.equal(flag(edit, "--id"), "PVTI_212");
  assert.equal(flag(edit, "--field-id"), "PVTSSF_status");
  assert.equal(flag(edit, "--single-select-option-id"), "opt_review");
  assert.match(stdout, /Ticket passé « En relecture » dans le Project n° 4 \(avant : En cours\)/);
});

test("ready.sh, base task/* : gh pr ready seulement", () => {
  const { status, stderr, calls } = run(readyScript, readyCwd(), {
    FAKE_PR_JSON: prJson({ base: "task/212-x", body: "Closes #212", isDraft: true }),
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(
    calls.map((args) => `${args[0]} ${args[1]}`),
    ["repo view", "pr view", "pr ready"],
  );
});

test("ready.sh : jeton sans scope project, sortie 0 et message sur le scope", () => {
  const { status, stderr, calls } = run(readyScript, readyCwd(), {
    FAKE_PR_JSON: prJson({ base: "develop", body: "Closes #212", isDraft: true }),
    FAKE_FAIL: "project-item-list",
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "pr", "ready").length, 1);
  assert.equal(callsOf(calls, "project", "item-edit").length, 0);
  assert.match(stderr, /Statut « En relecture » non posé dans le Project n° 4 : le jeton gh n'a pas le scope project/);
});

test("ready.sh : PR déjà prête et ticket « Fait », rien n'est écrasé", () => {
  const { status, stdout, stderr, calls } = run(readyScript, readyCwd(), {
    FAKE_PR_JSON: prJson({ base: "develop", body: "Closes #212", isDraft: false }),
    FAKE_ITEMS_JSON: JSON.stringify({
      items: [{ id: "PVTI_212", status: "Fait", content: { url: issueUrl(212) } }],
    }),
  });
  assert.equal(status, 0, stderr);
  assert.equal(callsOf(calls, "pr", "ready").length, 0);
  assert.equal(callsOf(calls, "project", "item-edit").length, 0);
  assert.match(stdout, /déjà prête/);
  assert.match(stdout, /Ticket « Fait » dans le Project : statut laissé tel quel/);
});

test("set_project_status « En cours » (new-task.sh) : un ticket « En relecture » n'est pas ramené en arrière", () => {
  scenarioCount += 1;
  const log = join(root, `gh-${scenarioCount}.log`);
  const projectLib = fileURLToPath(new URL("./lib/project-status.sh", import.meta.url));
  const { status, stdout, stderr } = spawnSync(
    "bash",
    [
      "-c",
      'source "$1"; set_project_status "$2" "$status_in_progress" "$status_in_review" "$status_done"',
      "_",
      projectLib,
      issueUrl(212),
    ],
    {
      encoding: "utf8",
      env: {
        ...baseEnv,
        FAKE_GH_LOG: log,
        FAKE_ITEMS_JSON: JSON.stringify({
          items: [{ id: "PVTI_212", status: "En relecture", content: { url: issueUrl(212) } }],
        }),
      },
    },
  );
  assert.equal(status, 0, stderr);
  assert.equal(stdout, "Ticket « En relecture » dans le Project : statut laissé tel quel.\n");
  assert.doesNotMatch(readFileSync(log, "utf8"), /item-edit/);
});

const extract = (body, viaStdin = false) =>
  execFileSync(
    "bash",
    viaStdin
      ? ["-c", 'source "$1"; closing_issue_numbers', "_", closingLib]
      : ["-c", 'source "$1"; closing_issue_numbers "$2"', "_", closingLib, body],
    { encoding: "utf8", env: baseEnv, input: viaStdin ? body : undefined },
  )
    .split("\n")
    .filter(Boolean);

test("closing_issue_numbers : casse, variantes, doublons, autres dépôts ignorés", () => {
  const body = [
    "Closes #212 et Fixes #40",
    "CLOSED #7, fix: #3, resolved #212, Resolve #9",
    "close #2 closes #2 fixed #10 RESOLVES #11",
    "Resolves rhayedev/Job-Application-Tracker#99, closes autre/depot#98",
    "prefixes #5, closes #8a, voir #12, fixes#13",
  ].join("\n");
  const expected = ["2", "3", "7", "9", "10", "11", "40", "212"];
  assert.deepEqual(extract(body), expected);
  assert.deepEqual(extract(body, true), expected);
  assert.deepEqual(extract("Aucun ticket ici."), []);
});

// Une PR qui parle du mot-clé (exemple de code, gabarit commenté) ne doit pas
// fermer le ticket cité. Chaque cas garde un vrai « Closes #1 » autour.
for (const [label, body] of [
  ["bloc de code", "Closes #1\n\n```\nCloses #2\n```"],
  ["bloc de code avec langage", "```md\nCloses #2\n```\nCloses #1"],
  ["bloc de code en tildes", "~~~\nCloses #2\n```\nCloses #3\n~~~\nCloses #1"],
  ["bloc de quatre backticks qui en contient un de trois", "````\n```\nCloses #2\n```\nCloses #3\n````\nCloses #1"],
  ["bloc de code dans une liste", "- exemple :\n\n    ```\n    Closes #2\n\n    ```\n- Closes #1"],
  ["bloc de code jamais refermé", "Closes #1\n```\nCloses #2\n\nCloses #3"],
  ["bloc de code, fins de ligne CRLF", "```\r\nCloses #2\r\n```\r\nCloses #1\r\n"],
  ["code en ligne", "Écrire `Closes #2` dans le corps. Closes #1"],
  ["code en ligne à deux backticks", "Écrire ``Closes #2 ` Closes #3``. Closes #1"],
  ["code en ligne sur deux lignes", "Écrire `Closes #2\nCloses #3` ici. Closes #1"],
  ["commentaire HTML", "<!-- Closes #2 -->\nCloses #1"],
  ["commentaire HTML sur plusieurs lignes", "<!--\nCloses #2\n\nCloses #3\n-->\nCloses #1"],
  ["commentaire HTML avec un bloc de code ouvert", "<!--\n```\nCloses #2\n-->\nCloses #1"],
  ["commentaire HTML jamais refermé", "Closes #1\n<!--\nCloses #2\n\nCloses #3"],
  ["mot-clé séparé du numéro par du code ou un commentaire", "Closes `x` #2, closes <!-- x --> #3, closes #1"],
]) {
  test(`closing_issue_numbers, ${label} : ignoré`, () => {
    assert.deepEqual(extract(body), ["1"]);
  });
}

// À l'inverse, un caractère isolé ne doit pas cacher un vrai « Closes ».
for (const [label, body] of [
  ["entre deux codes en ligne", "`a` Closes #1 `b`, puis ``c`` fixes #2 `d`"],
  ["entre deux blocs de code", "```\na\n```\nCloses #1\n```\nb\n```\nCloses #2"],
  ["entre deux commentaires", "<!-- a --> Closes #1 <!-- b -->\nCloses #2"],
  ["backtick isolé dans deux paragraphes", "Le caractère ` seul.\n\nCloses #1\nCloses #2\n\nEncore ` seul."],
  ["backtick isolé dans deux points d'une liste", "- un ` seul\n- Closes #1\n- encore ` seul\n- Closes #2"],
  ["backticks échappés", "\\`Closes #1\\` et Closes #2"],
  ["ouverture de commentaire dans du code", "Le code `<!--` ouvre un commentaire. Closes #1\n\nCloses #2 -->"],
  ["trois backticks en ligne", "```x``` Closes #1\nCloses #2"],
  ["commentaire vide", "<!--> Closes #1\nCloses #2 -->"],
]) {
  test(`closing_issue_numbers, ${label} : compté`, () => {
    assert.deepEqual(extract(body), ["1", "2"]);
  });
}

// new-task.sh : contrôle du label plan-validé et --sans-plan.
const TASK_ISSUE = "241";
const TASK_BRANCH = "task/241-plan-agent";
const PLAN_LABEL = "plan-validé";

// Clone d'un dépôt nu avec develop et la branche de ticket déjà créée, pour
// que le script aille jusqu'au worktree sans gh issue develop.
const makeTaskRepo = () => {
  scenarioCount += 1;
  const dir = join(root, `task-${scenarioCount}`);
  const origin = join(dir, "origin.git");
  const clone = join(dir, "clone");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "--bare", "-b", "develop", origin);
  git(dir, "clone", "-q", origin, clone);
  git(clone, "commit", "-q", "--allow-empty", "-m", "initial");
  git(clone, "push", "-q", "origin", "HEAD:refs/heads/develop");
  git(clone, "push", "-q", "origin", `HEAD:refs/heads/${TASK_BRANCH}`);
  return { clone, origin, worktree: join(clone, ".claude", "worktrees", `task-${TASK_ISSUE}`) };
};

const runNewTask = (cwd, args, env = {}) => {
  scenarioCount += 1;
  const log = join(root, `gh-${scenarioCount}.log`);
  const result = spawnSync(newTaskScript, args, {
    cwd,
    encoding: "utf8",
    env: { ...baseEnv, FAKE_GH_LOG: log, ...env },
  });
  const calls = existsSync(log)
    ? readFileSync(log, "utf8")
        .split(CALL_SEPARATOR)
        .filter(Boolean)
        .map((call) => call.split(ARG_SEPARATOR).slice(0, -1))
    : [];
  return { ...result, calls };
};

const taskItems = JSON.stringify({
  items: [{ id: "PVTI_241", status: "En cours", content: { url: issueUrl(241) } }],
});

test("new-task.sh, sans label plan-validé ni option : refus avant toute action", () => {
  const { clone, origin, worktree } = makeTaskRepo();
  // Origin injoignable : un git fetch laisserait une erreur « fatal » sur stderr.
  git(clone, "remote", "set-url", "origin", join(origin, "absent"));
  const { status, stderr, calls } = runNewTask(clone, [TASK_ISSUE], {
    FAKE_LABELS: "241:autre-label",
  });
  assert.equal(status, 1, stderr);
  assert.match(stderr, /sans label plan-validé/);
  assert.match(stderr, /--sans-plan/);
  assert.doesNotMatch(stderr, /fatal/);
  assert.deepEqual(
    calls.map((args) => `${args[0]} ${args[1]}`),
    ["issue view"],
  );
  assert.equal(existsSync(worktree), false);
});

for (const args of [
  [TASK_ISSUE, "--sans-plan"],
  ["--sans-plan", TASK_ISSUE],
]) {
  test(`new-task.sh, sans label avec « ${args.join(" ")} » : avertissement et le script continue`, () => {
    const { clone, worktree } = makeTaskRepo();
    const { status, stderr, calls } = runNewTask(clone, args, { FAKE_ITEMS_JSON: taskItems });
    assert.equal(status, 0, stderr);
    assert.match(stderr, /contrôle du plan sauté/);
    assert.doesNotMatch(stderr, /faire produire le plan/);
    assert.equal(callsOf(calls, "project", "item-list").length, 1);
    assert.equal(git(worktree, "rev-parse", "--abbrev-ref", "HEAD"), TASK_BRANCH);
  });
}

test("new-task.sh, label plan-validé présent : ni refus ni avertissement, le script continue", () => {
  const { clone, worktree } = makeTaskRepo();
  const { status, stderr, calls } = runNewTask(clone, [TASK_ISSUE], {
    FAKE_LABELS: `241:autre-label,${PLAN_LABEL} 7:${PLAN_LABEL}`,
    FAKE_ITEMS_JSON: taskItems,
  });
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
  assert.equal(callsOf(calls, "project", "item-list").length, 1);
  assert.equal(git(worktree, "rev-parse", "--abbrev-ref", "HEAD"), TASK_BRANCH);
});

test("new-task.sh : le label d'un autre ticket ne vaut pas plan validé", () => {
  const { clone } = makeTaskRepo();
  const { status, stderr } = runNewTask(clone, [TASK_ISSUE], { FAKE_LABELS: `7:${PLAN_LABEL}` });
  assert.equal(status, 1, stderr);
  assert.match(stderr, /sans label plan-validé/);
});

test("new-task.sh : option inconnue (--sans_plan), usage et code 2 sans appel à gh", () => {
  const { clone } = makeTaskRepo();
  const { status, stderr, calls } = runNewTask(clone, [TASK_ISSUE, "--sans_plan"]);
  assert.equal(status, 2);
  assert.match(stderr, /usage : scripts\/pr\/new-task\.sh/);
  assert.equal(calls.length, 0);
});
