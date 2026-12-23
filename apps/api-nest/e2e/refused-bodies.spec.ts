/**
 * Only JSON is accepted, and the content of a refused body is not logged: it may hold `notes`.
 * The logs are only complete once the API has stopped, so all the requests are sent first.
 */
import {
  START_HOOK_TIMEOUT_MS,
  startProductionApis,
  STOP_HOOK_TIMEOUT_MS,
  type ProductionApis,
} from "./support/production-api";

const FORM = "application/x-www-form-urlencoded";
const JSON_TYPE = "application/json";
const LIMIT_BYTES = 100 * 1024;

type RefusedBody = { label: string; type: string; body: (marker: string) => string };
type Outcome = { status: number; text: string };

const FORMS: RefusedBody[] = [
  { label: "a form", type: FORM, body: (marker) => `company=Acme&position=Dev&notes=${marker}` },
  {
    label: "a form nested too deeply",
    type: FORM,
    body: (marker) => `company=Acme&position=Dev&notes=${marker}&a${"[a]".repeat(50)}=1`,
  },
  {
    label: "a form with more than 1000 parameters",
    type: FORM,
    body: (marker) => `company=Acme&position=Dev&notes=${marker}${"&a=1".repeat(1_001)}`,
  },
];

const JSON_BODIES: RefusedBody[] = [
  {
    label: "JSON cut short",
    type: JSON_TYPE,
    body: (marker) => `{"company":"Acme","position":"Dev","notes":"${marker}`,
  },
  { label: "JSON with an unquoted value", type: JSON_TYPE, body: (marker) => `{"notes":${marker}}` },
  { label: "a JSON text alone", type: JSON_TYPE, body: (marker) => `"${marker}"` },
  {
    label: "JSON that is too large",
    type: JSON_TYPE,
    body: (marker) => JSON.stringify({ company: "Acme", position: "Dev", notes: marker + "a".repeat(LIMIT_BYTES) }),
  },
  {
    label: "notes that are too long",
    type: JSON_TYPE,
    body: (marker) => JSON.stringify({ company: "Acme", position: "Dev", notes: marker + "a".repeat(5_000) }),
  },
  {
    label: "notes in an object",
    type: JSON_TYPE,
    body: (marker) => JSON.stringify({ company: "Acme", position: "Dev", notes: { text: marker } }),
  },
];

const REFUSED = [...FORMS, ...JSON_BODIES];
const MARKER_START = "PRIVATE-";
const markerOf = (label: string) => `${MARKER_START}${label.replaceAll(" ", "-")}-END`;

const outcomes = new Map<string, Outcome>();
let formPatches: Outcome[] = [];
let before: unknown;
let after: unknown;
let logs = "";

async function send(apis: ProductionApis, method: string, route: string, type: string, body: string): Promise<Outcome> {
  const headers = { "content-type": type };
  const response = await fetch(`${apis.baseUrls[0]}${route}`, { method, headers, body });

  return { status: response.status, text: await response.text() };
}

async function list(apis: ProductionApis): Promise<unknown> {
  return (await fetch(`${apis.baseUrls[0]}/candidatures`)).json();
}

beforeAll(async () => {
  const apis = await startProductionApis(1);
  try {
    const created = await send(apis, "POST", "/candidatures", JSON_TYPE, '{"company":"Acme","position":"Dev"}');
    const route = `/candidatures/${(JSON.parse(created.text) as { id: string }).id}`;
    await send(apis, "PATCH", `${route}/status`, JSON_TYPE, '{"status":"application_sent"}');
    before = await list(apis);

    for (const { label, type, body } of REFUSED) {
      outcomes.set(label, await send(apis, "POST", "/candidatures", type, body(markerOf(label))));
    }
    formPatches = [
      await send(apis, "PATCH", `${route}/follow-up`, FORM, "date=2027-03-01"),
      await send(apis, "PATCH", `${route}/status`, FORM, "status=rejected"),
    ];
    after = await list(apis);
  } finally {
    await apis.stop();
  }
  logs = apis.logs();
}, START_HOOK_TIMEOUT_MS + STOP_HOOK_TIMEOUT_MS);

describe("refused bodies, API started with `pnpm start`", () => {
  it.each(REFUSED)("answers $label with a client error", ({ label }) => {
    const { status } = outcomes.get(label)!;

    expect(Math.floor(status / 100)).toBe(4);
  });

  it("refuses a form on both PATCH routes", () => {
    expect(formPatches.map(({ status }) => status)).toEqual([400, 400]);
  });

  it("records nothing", () => {
    expect(before).toHaveLength(1);
    expect(after).toEqual(before);
  });

  it.each(FORMS)("does not send back the content of $label", ({ label }) => {
    expect(outcomes.get(label)!.text).not.toContain(markerOf(label));
  });

  it.each(REFUSED)("does not log the content of $label", ({ label }) => {
    // Guards against a vacuous check: the logs were captured.
    expect(logs).toContain("Nest application successfully started");
    expect(logs.includes(markerOf(label))).toBe(false);
  });

  it("does not log even a truncated extract of a refused body", () => {
    expect(logs.includes(MARKER_START)).toBe(false);
  });
});
