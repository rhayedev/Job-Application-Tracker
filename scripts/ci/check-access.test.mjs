// Tests à blanc de scripts/ci/check-access.sh et règles des fichiers Compose,
// lancés par `pnpm test:scripts`. Jamais de réseau : un faux `curl` en tête du
// PATH rend une réponse par appel, la dernière est répétée.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, test } from "node:test";
import { URL, fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./check-access.sh", import.meta.url));
const repoFile = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));

const root = mkdtempSync(join(tmpdir(), "job-tracker-check-access-"));
after(() => rmSync(root, { recursive: true, force: true }));

writeFileSync(
  join(root, "curl"),
  `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "\${!#}" >>"$FAKE_CURL_LOG"
call="$(wc -l <"$FAKE_CURL_LOG")"
answer="$(printf '%s\\n' "$FAKE_CURL_ANSWERS" | sed -n "$((call))p")"
[[ -n "$answer" ]] || answer="$(printf '%s\\n' "$FAKE_CURL_ANSWERS" | tail -1)"
printf '%s' "$answer"
[[ "$answer" != 000* ]]
`,
);
chmodSync(join(root, "curl"), 0o755);

const LOGIN = "302 https://exemple.cloudflareaccess.com/cdn-cgi/access/login/site.test?kid=1";
let run = 0;

function check(answers, hosts = ["site.test"]) {
  const log = join(root, `calls-${(run += 1)}`);
  writeFileSync(log, "");
  const result = spawnSync("bash", [script, ...hosts], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${root}:${process.env.PATH}`,
      FAKE_CURL_LOG: log,
      FAKE_CURL_ANSWERS: answers.join("\n"),
      CHECK_ATTEMPTS: "3",
      CHECK_INTERVAL: "0",
    },
  });

  return { ...result, calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

const refused = [
  ["le site répond sans demander de s'authentifier", "200 "],
  ["l'API répond sans demander de s'authentifier", "404 "],
  ["une redirection vers un autre site", "302 https://exemple.test/login"],
  ["un nom qui imite celui de Cloudflare Access", "302 https://cloudflareaccess.com.exemple.test/"],
  ["une adresse d'Access citée dans les paramètres", "302 https://exemple.test/?u=https://a.cloudflareaccess.com/"],
  ["une page d'authentification sans chiffrement", "302 http://exemple.cloudflareaccess.com/"],
  ["le tunnel coupé", "530 "],
  ["aucune connexion possible", "000 "],
];

for (const [label, answer] of refused) {
  test(`échoue : ${label}`, () => {
    const { status, stderr, calls } = check([answer]);

    assert.equal(status, 1);
    assert.match(stderr, /site\.test/);
    assert.equal(calls.length, 3);
  });
}

test("échoue si une seule des adresses est ouverte", () => {
  assert.equal(check([LOGIN, "200 "], ["a.test", "b.test"]).status, 1);
});

test("refuse d'être lancé sans adresse", () => {
  const { status, calls } = check([LOGIN], []);

  assert.equal(status, 2);
  assert.equal(calls.length, 0);
});

test("réussit quand chaque adresse demande de s'authentifier", () => {
  const { status, calls } = check([LOGIN], ["a.test", "b.test"]);

  assert.equal(status, 0);
  assert.deepEqual(calls, ["https://a.test/", "https://b.test/"]);
});

test("réessaie le temps que le tunnel se connecte", () => {
  assert.equal(check(["530 ", LOGIN]).status, 0);
});

for (const file of ["docker-compose.dev.yml", "docker-compose.prod.yml"]) {
  test(`${file} : aucun port publié, un tunnel à l'image figée`, () => {
    const content = readFileSync(repoFile(file), "utf8");

    assert.doesNotMatch(content, /^\s*(ports|network_mode):/m);
    assert.match(content, /image: cloudflare\/cloudflared:\S+@sha256:[0-9a-f]{64}$/m);
  });
}

test("deploy.yml : la dev ne démarre que si l'accès est protégé, sinon le tunnel est coupé", () => {
  const workflow = readFileSync(repoFile(".github/workflows/deploy.yml"), "utf8");
  const devJob = workflow.slice(workflow.indexOf("  deploy-dev:"));
  const steps = devJob.split(/^ {6}- /m).slice(1);
  const code = (step) => step.replace(/^\s*#.*$/gm, "").trimEnd();
  const checkIndex = steps.findIndex((step) => step.startsWith("name: Check public access"));
  const startIndex = steps.findIndex((step) => /docker compose .*\bup\b/.test(step));

  assert.ok(checkIndex !== -1 && checkIndex < startIndex);
  assert.doesNotMatch(devJob, /continue-on-error/);
  // Comparée en entier : une condition, un `exit 1` perdu ou un `||` changé
  // laisserait démarrer la dev sans protection. Le jeton factice permet de
  // couper le tunnel même si le secret manque.
  assert.equal(
    code(steps[checkIndex]),
    `name: Check public access requires authentication
        run: |
          scripts/ci/check-access.sh \\
            dev-next-job-app-tracker.romainh-craft.com \\
            dev-api-job-app-tracker.romainh-craft.com || {
            CLOUDFLARE_TUNNEL_TOKEN=unused docker compose -f docker-compose.dev.yml stop cloudflared-dev
            exit 1
          }`,
  );
  for (const step of steps.slice(checkIndex, startIndex + 1)) assert.doesNotMatch(step, /^\s*if:/m);
});

test("plus de stack partagée entre les environnements", () => {
  assert.equal(existsSync(repoFile("docker-compose.edge.yml")), false);
});
