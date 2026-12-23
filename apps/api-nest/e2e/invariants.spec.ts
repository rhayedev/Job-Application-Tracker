/**
 * Property tests of the HTTP surface, written from the invariants only, against the API started as the container
 * does (`pnpm start`, NODE_ENV=production). The rate limiter is active: every instance stays under 20 requests
 * per route, so a corpus is spread over several instances.
 * Random inputs come from a seeded generator: a failure prints the seed and the request.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  START_HOOK_TIMEOUT_MS,
  startProductionApis,
  STOP_HOOK_TIMEOUT_MS,
  type ProductionApis,
} from "./support/production-api";

const SEED = 20261223;
const REQUESTS_PER_MINUTE = 20;
// Two requests of each route are left for the set-up or the control, and one as a margin.
const CHUNK_SIZE = REQUESTS_PER_MINUTE - 3;
const FUTURE_DATE = "2027-03-01T10:00:00.000Z";
const VALID = { company: "Acme", position: "Developer" };

type Random = () => number;
type Api = { baseUrl: string };
type Reply = { status: number; body: unknown };
type Request = { label: string; body?: string; contentType?: string };

/** Mulberry32. */
function randomSource(seed: number): Random {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function integer(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function pick<T>(random: Random, values: readonly T[]): T {
  return values[integer(random, 0, values.length - 1)] as T;
}

function json(value: unknown, label = JSON.stringify(value)): Request {
  return { label, body: JSON.stringify(value) };
}

function raw(body: string, label = body): Request {
  return { label, body };
}

function nested(depth: number): string {
  return `${'{"a":'.repeat(depth)}1${"}".repeat(depth)}`;
}

const NOT_AN_OBJECT: Request[] = [
  { label: "no body at all" },
  { label: "a text/plain body", body: JSON.stringify(VALID), contentType: "text/plain" },
  json({}),
  json([]),
  json([VALID]),
  json(null),
  json("Acme"),
  json(1),
];

function wrongValue(random: Random): unknown {
  return pick<() => unknown>(random, [
    () => integer(random, -1000, 1000),
    () => random() < 0.5,
    () => [],
    () => ["Acme"],
    () => ({}),
    () => ({ $gt: "" }),
    () => ({ value: { value: "Acme" } }),
  ])();
}

function randomCreation(random: Random): Request {
  const field = pick(random, ["company", "position", "offerUrl", "notes"]);
  const tooLong: Record<string, () => string> = {
    company: () => "a".repeat(integer(random, 201, 1_000)),
    position: () => "a".repeat(integer(random, 201, 1_000)),
    offerUrl: () => `https://example.test/${"a".repeat(integer(random, 2_048, 10_000))}`,
    notes: () => "a".repeat(integer(random, 5_001, 20_000)),
  };

  return pick<() => Request>(random, [
    () => json({ ...VALID, [field]: wrongValue(random) }),
    () => {
      const value = tooLong[field]!();

      return json({ ...VALID, [field]: value }, `${field} of ${value.length} characters`);
    },
    () => json({ ...VALID, [`field${integer(random, 0, 999)}`]: wrongValue(random) }),
  ])();
}

function invalidCreations(): Request[] {
  const random = randomSource(SEED);

  return [
    ...NOT_AN_OBJECT,
    json({ position: "Developer" }, "company missing"),
    json({ company: "Acme" }, "position missing"),
    json({ ...VALID, company: null }),
    json({ ...VALID, position: null }),
    json({ ...VALID, company: ["Acme"] }),
    json({ ...VALID, notes: ["a note"] }),
    json({ ...VALID, offerUrl: ["https://example.test"] }),
    json({ ...VALID, status: "offer_received" }),
    json({ ...VALID, id: "3f2b8c1a-9d4e-4a7b-8c2f-1e5d6a7b8c9d" }),
    json({ ...VALID, applicationDate: FUTURE_DATE }),
    json({ candidature: VALID }),
    raw(`{"company":"Acme","position":"Developer","notes":${nested(5_000)}}`, "notes nested 5000 levels deep"),
    json({ ...VALID, company: "a".repeat(201) }, "company of 201 characters"),
    json({ ...VALID, position: "a".repeat(201) }, "position of 201 characters"),
    json({ ...VALID, notes: "a".repeat(5_001) }, "notes of 5001 characters"),
    json({ ...VALID, offerUrl: `https://${"a".repeat(2_041)}` }, "offerUrl of 2049 characters"),
    json({ ...VALID, offerUrl: "javascript:alert(1)" }),
    json({ ...VALID, offerUrl: "ftp://example.test" }),
    ...Array.from({ length: 18 }, () => randomCreation(random)),
  ];
}

function invalidStatusChanges(): Request[] {
  const random = randomSource(SEED);
  const next = "hr_interview";

  return [
    ...NOT_AN_OBJECT,
    json(next),
    json({ status: null }),
    json({ status: [next] }),
    json({ status: "" }),
    json({ status: "unknown_status" }),
    json({ status: next.toUpperCase() }),
    json({ status: ` ${next} ` }),
    json({ status: { status: next } }),
    json({ status: next, unknown: "value" }),
    raw(`{"status":${nested(5_000)}}`, "status nested 5000 levels deep"),
    ...Array.from({ length: 8 }, () => json({ status: wrongValue(random) })),
  ];
}

function invalidFollowUps(): Request[] {
  const random = randomSource(SEED);

  return [
    ...NOT_AN_OBJECT,
    json(FUTURE_DATE),
    json({ date: null }),
    json({ date: [FUTURE_DATE] }),
    json({ date: { $date: FUTURE_DATE } }),
    json({ date: "" }),
    json({ date: "tomorrow" }),
    json({ date: "2027-13-01T10:00:00.000Z" }),
    json({ date: "2027-02-30T10:00:00.000Z" }),
    json({ date: "2027-04-31" }),
    json({ date: `${FUTURE_DATE}${"0".repeat(10_000)}` }, "a date followed by 10000 zeros"),
    json({ date: FUTURE_DATE, unknown: "value" }),
    raw(`{"date":${nested(5_000)}}`, "date nested 5000 levels deep"),
    ...Array.from({ length: 8 }, () => json({ date: wrongValue(random) })),
  ];
}

const MALFORMED: Request[] = [
  raw("{"),
  raw("}"),
  raw('{"company":'),
  raw('{"company":"Acme",}'),
  raw("{company:'Acme'}"),
  raw("not json"),
  raw("[1,"),
  raw('"unterminated'),
  raw("{}}"),
  raw("NaN"),
  raw('{"status":"application_sent"'),
  raw(`{"date":"${FUTURE_DATE}"`),
];

function chunks<T>(values: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(values.length / CHUNK_SIZE) }, (_, index) =>
    values.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
  );
}

async function send(
  { baseUrl }: Api,
  method: string,
  route: string,
  { body, contentType = "application/json" }: Partial<Request> = {},
  headers: Record<string, string> = {},
): Promise<Reply> {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: body === undefined ? headers : { "content-type": contentType, ...headers },
    body,
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: the text itself is kept.
  }

  return { status: response.status, body: parsed };
}

async function list(api: Api): Promise<unknown> {
  const reply = await send(api, "GET", "/candidatures");
  expect(reply.status).toBe(200);

  return reply.body;
}

/** Sends every request and returns those not answered with one of the expected statuses. */
async function unexpected(
  api: Api,
  method: string,
  route: string,
  requests: readonly Request[],
  statuses: number[] = [400],
): Promise<string[]> {
  const failures: string[] = [];
  for (const request of requests) {
    const { status } = await send(api, method, route, request);
    if (!statuses.includes(status)) {
      failures.push(`seed ${SEED}, ${method} ${route.split("/").pop()} ${request.label.slice(0, 120)} -> ${status}`);
    }
  }

  return failures;
}

const creationChunks = chunks(invalidCreations());
const statusChunks = chunks(invalidStatusChanges());
const followUpChunks = chunks(invalidFollowUps());
const BODY_INSTANCES = Math.max(creationChunks.length, statusChunks.length, followUpChunks.length);

let apis: ProductionApis | undefined;
/** Instances holding two applications already sent, one for each PATCH route, so that neither masks the other. */
let bodyApis: Api[] = [];
let statusIds: string[] = [];
let followUpIds: string[] = [];
let throttlingApi: Api;
let parsingApi: Api;
let counterExampleApi: Api;
let reservedKeysApi: Api;

async function createSentApplication(api: Api): Promise<string> {
  const created = await send(api, "POST", "/candidatures", json(VALID));
  expect(created.status).toBe(201);
  const { id } = created.body as { id: string };
  const sent = await send(api, "PATCH", `/candidatures/${id}/status`, json({ status: "application_sent" }));
  expect(sent.status).toBe(200);

  return id;
}

beforeAll(async () => {
  apis = await startProductionApis(BODY_INSTANCES + 4);
  const instances = apis.baseUrls.map((baseUrl) => ({ baseUrl }));

  [throttlingApi, parsingApi, counterExampleApi, reservedKeysApi, ...bodyApis] = instances as [
    Api,
    Api,
    Api,
    Api,
    ...Api[],
  ];
  statusIds = await Promise.all(bodyApis.map(createSentApplication));
  followUpIds = await Promise.all(bodyApis.map(createSentApplication));
}, START_HOOK_TIMEOUT_MS);

afterAll(async () => {
  await apis?.stop();
}, STOP_HOOK_TIMEOUT_MS);

describe("(h) a body that does not conform gets 400 and records nothing", () => {
  it.each([
    {
      name: "POST /candidatures",
      method: "POST",
      corpus: creationChunks,
      route: () => "/candidatures",
      control: json(VALID),
      accepted: 201,
    },
    {
      name: "PATCH status",
      method: "PATCH",
      corpus: statusChunks,
      route: (index: number) => `/candidatures/${statusIds[index]}/status`,
      control: json({ status: "hr_interview" }),
      accepted: 200,
    },
    {
      name: "PATCH follow-up",
      method: "PATCH",
      corpus: followUpChunks,
      route: (index: number) => `/candidatures/${followUpIds[index]}/follow-up`,
      control: json({ date: FUTURE_DATE }),
      accepted: 200,
    },
  ])("on $name", async ({ method, corpus, route, control, accepted }) => {
    const results = await Promise.all(
      corpus.map(async (requests, index) => {
        const api = bodyApis[index]!;
        const before = await list(api);
        const failures = await unexpected(api, method, route(index), requests);
        const after = await list(api);
        // A conforming body is still accepted: the refusals did not come from the state of the application.
        const { status } = await send(api, method, route(index), control);

        return { failures, before, after, status };
      }),
    );

    expect(results.flatMap(({ failures }) => failures)).toEqual([]);
    expect(results.map(({ after }) => after)).toEqual(results.map(({ before }) => before));
    expect(results.map(({ status }) => status)).toEqual(results.map(() => accepted));
  });
});

describe("(i) a varying X-Forwarded-For does not give a direct client more than 20 requests", () => {
  const unknownId = randomUUID();

  function forwardedFor(random: Random): string {
    const address = () => Array.from({ length: 4 }, () => integer(random, 1, 254)).join(".");

    return pick(random, [address(), `${address()}, ${address()}`, "127.0.0.1", "::1", "2001:db8::1", "unknown", ""]);
  }

  it.each([
    ["GET", "/candidatures", undefined],
    ["POST", "/candidatures", json(VALID)],
    ["PATCH", `/candidatures/${unknownId}/status`, json({ status: "application_sent" })],
    ["PATCH", `/candidatures/${unknownId}/follow-up`, json({ date: FUTURE_DATE })],
  ])("on %s %s", async (method, route, request) => {
    const random = randomSource(SEED);
    const statuses: number[] = [];
    for (let count = 0; count <= REQUESTS_PER_MINUTE; count += 1) {
      const headers = { "x-forwarded-for": forwardedFor(random) };
      statuses.push((await send(throttlingApi, method, route, request, headers)).status);
    }

    expect(statuses.slice(0, REQUESTS_PER_MINUTE)).not.toContain(429);
    expect(statuses[REQUESTS_PER_MINUTE]).toBe(429);
  });
});

describe("(j) malformed JSON gets 400", () => {
  const route = `/candidatures/${randomUUID()}`;

  it.each([
    ["POST", "/candidatures"],
    ["PATCH", `${route}/status`],
    ["PATCH", `${route}/follow-up`],
  ])("on %s %s", async (method, target) => {
    expect(await unexpected(parsingApi, method, target, MALFORMED)).toEqual([]);
    expect(await list(parsingApi)).toEqual([]);
  });

  it("and an empty or null optional value is accepted or refused, never a server error", async () => {
    const requests = [
      json({ ...VALID, company: "" }),
      json({ ...VALID, company: "   " }),
      json({ ...VALID, position: "" }),
      json({ ...VALID, offerUrl: "" }),
      json({ ...VALID, offerUrl: null }),
      json({ ...VALID, notes: "" }),
      json({ ...VALID, notes: null }),
    ];

    expect(await unexpected(parsingApi, "POST", "/candidatures", requests, [201, 400])).toEqual([]);
    await list(parsingApi);
  });
});

describe("(h) counter-examples found", () => {
  let route = "";

  beforeAll(async () => {
    route = `/candidatures/${await createSentApplication(counterExampleApi)}`;
  });

  /** Reads the application itself on a PATCH route: the list alone would exceed its own request limit. */
  async function refuses(method: string, target: string, request: Request): Promise<void> {
    const read = async () =>
      (await send(counterExampleApi, "GET", method === "PATCH" ? path.posix.dirname(target) : target)).body;
    const before = await read();

    expect((await send(counterExampleApi, method, target, request)).status).toBe(400);
    expect(await read()).toEqual(before);
  }

  it.each(["2027-02-30T10:00:00.000Z", "2027-04-31"])(
    "refuses the follow-up date %s, which does not exist",
    async (date) => {
      route = `/candidatures/${await createSentApplication(counterExampleApi)}`;

      await refuses("PATCH", `${route}/follow-up`, json({ date }));
    },
  );

  it("answers 400, not 500, to notes nested 5000 levels deep", async () => {
    await refuses("POST", "/candidatures", raw(`{"company":"Acme","position":"Developer","notes":${nested(5_000)}}`));
  });

  it("answers 400, not 500, to a status nested 5000 levels deep", async () => {
    await refuses("PATCH", `${route}/status`, raw(`{"status":${nested(5_000)}}`));
  });

  it("answers 400, not 500, to a date nested 5000 levels deep", async () => {
    await refuses("PATCH", `${route}/follow-up`, raw(`{"date":${nested(5_000)}}`));
  });
});

/**
 * These names already exist on every JavaScript object. The validation drops them instead of refusing them like any
 * other unknown field, so what matters is that they have no effect, on this request or on the next one.
 */
describe.each(["__proto__", "constructor", "prototype", "toString"])("(h) the reserved key %s has no effect", (key) => {
  const carried = {
    company: "Reserved",
    position: "Reserved",
    notes: "Reserved",
    offerUrl: "https://reserved.example.test",
    status: "withdrawn",
    date: "2031-01-01",
  };
  const TRACE = /reserved|withdrawn|2031-01-01/i;
  const EMPTY = json({});

  function withReservedKey(body: Record<string, unknown>): Request {
    const reserved = `"${key}":${JSON.stringify({ ...carried, prototype: carried })}`;

    return raw(`${JSON.stringify(body).slice(0, -1)},${reserved}}`);
  }

  async function expectNoTrace(reply: Reply): Promise<void> {
    expect(JSON.stringify(reply.body)).not.toMatch(TRACE);
    expect(JSON.stringify(await list(reservedKeysApi))).not.toMatch(TRACE);
  }

  it("at creation", async () => {
    const create = (request: Request) => send(reservedKeysApi, "POST", "/candidatures", request);

    const reply = await create(withReservedKey(VALID));

    expect(reply).toMatchObject({ status: 201, body: { ...VALID, notes: "", offerUrl: null } });
    await expectNoTrace(reply);
    // Had the key reached the prototype shared by all objects, the next body would inherit the required fields.
    expect((await create(EMPTY)).status).toBe(400);
  });

  it.each([
    { action: "status", body: { status: "hr_interview" }, expected: { status: "hr_interview" } },
    { action: "follow-up", body: { date: FUTURE_DATE }, expected: { nextFollowUp: FUTURE_DATE } },
  ])("on PATCH $action", async ({ action, body, expected }) => {
    const id = await createSentApplication(reservedKeysApi);
    const patch = (request: Request) => send(reservedKeysApi, "PATCH", `/candidatures/${id}/${action}`, request);

    const reply = await patch(withReservedKey(body));

    expect(reply).toMatchObject({ status: 200, body: expected });
    await expectNoTrace(reply);
    expect((await patch(EMPTY)).status).toBe(400);
  });
});
