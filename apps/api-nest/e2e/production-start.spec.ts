/**
 * Starts the API exactly as the container does (`pnpm start`, NODE_ENV=production) and talks to it over HTTP.
 * Each route must stay under 20 requests: the rate limiter is active here.
 */
import {
  READINESS_PATH,
  START_HOOK_TIMEOUT_MS,
  startProductionApis,
  STOP_HOOK_TIMEOUT_MS,
  WEB_ANGULAR_ORIGIN,
  type ProductionApis,
} from "./support/production-api";

let apis: ProductionApis | undefined;
let baseUrl = "";

async function call(method: string, route: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  apis = await startProductionApis(1);
  [baseUrl] = apis.baseUrls as [string];
}, START_HOOK_TIMEOUT_MS);

afterAll(async () => {
  await apis?.stop();
}, STOP_HOOK_TIMEOUT_MS);

describe("API started with `pnpm start` (HTTP surface)", () => {
  it.each(["/api-docs", "/api-docs-json"])("does not serve %s in production", async (route) => {
    expect((await fetch(`${baseUrl}${route}`)).status).toBe(404);
  });

  it.each(["GET", "OPTIONS"])("allows only the front-end origin on %s requests", async (method) => {
    const response = await fetch(`${baseUrl}${READINESS_PATH}`, {
      method,
      headers: { origin: "https://elsewhere.example.test", "access-control-request-method": "PATCH" },
    });

    expect(response.headers.get("access-control-allow-origin")).toBe(WEB_ANGULAR_ORIGIN);
  });

  it("sends the security headers", async () => {
    const { headers } = await fetch(`${baseUrl}${READINESS_PATH}`);

    expect(Object.fromEntries(headers)).toMatchObject({
      "content-security-policy": expect.stringContaining("default-src 'self'"),
      "strict-transport-security": expect.stringContaining("max-age="),
      "x-content-type-options": "nosniff",
    });
    expect(headers.has("x-powered-by")).toBe(false);
  });
});

describe("API started with `pnpm start` (refused requests)", () => {
  it.each([
    ["an empty body", {}],
    ["an unknown field", { company: "Acme", position: "Dev", unknown: "value" }],
    ["notes that are an object", { company: "Acme", position: "Dev", notes: { $gt: "" } }],
  ])("refuses to create from %s with 400 and records nothing", async (_label, body) => {
    const response = await call("POST", "/candidatures", body);

    expect(response.status).toBe(400);
    expect((await call("GET", "/candidatures")).body).toEqual([]);
  });
});

describe("API started with `pnpm start` (existing candidature)", () => {
  let route = "";

  it("creates a candidature from a valid body with 201", async () => {
    const response = await call("POST", "/candidatures", { company: "Acme", position: "Dev" });

    expect(response.status).toBe(201);
    route = `/candidatures/${(response.body as { id: string }).id}`;
  });

  it.each([
    ["a status that is an object", { status: { $gt: "" } }],
    ["an unknown field", { status: "application_sent", unknown: "value" }],
  ])("refuses to change the status from %s and keeps it", async (_label, body) => {
    const response = await call("PATCH", `${route}/status`, body);

    expect(response).toMatchObject({ status: 400, body: { message: expect.any(Array) } });
    expect((await call("GET", route)).body).toMatchObject({ status: "to_contact" });
  });

  it("refuses a numeric follow-up date and plans nothing", async () => {
    expect((await call("PATCH", `${route}/status`, { status: "application_sent" })).status).toBe(200);

    const response = await call("PATCH", `${route}/follow-up`, { date: 1 });

    expect(response.status).toBe(400);
    expect((await call("GET", route)).body).toMatchObject({ nextFollowUp: null });
  });
});
