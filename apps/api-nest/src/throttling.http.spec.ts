/**
 * Rate limiting as deployed: the real application module, set up by `configureApp`.
 * Only the peer address of the connection is simulated, so Express computes `req.ip` itself.
 */
import type { IncomingMessage } from "node:http";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { InMemoryJobApplicationRepository } from "@job-tracker/infrastructure/repositories/job-application-repository.in-memory";
import request from "supertest";

const LIMIT = 20;
const ROUTE = "/candidatures";
const PEER_HEADER = "x-test-peer";

// The reverse proxy on the Docker network, as Node reports it on a dual-stack socket.
const PROXY = "::ffff:172.18.0.2";
const PUBLIC_PEER = "203.0.113.7";
const FIRST_VISITOR = "198.51.100.10";
const SECOND_VISITOR = "198.51.100.20";

let app: NestExpressApplication;

function simulatePeer(req: IncomingMessage): void {
  Object.defineProperty(req.socket, "remoteAddress", { value: req.headers[PEER_HEADER], configurable: true });
}

beforeEach(async () => {
  // The environment is read when the modules are loaded: set it first.
  process.env.MONGODB_URI = "mongodb://unused.invalid";
  process.env.MONGODB_DB_NAME = "unused";
  const { AppModule } = await import("./app.module");
  const { configureApp } = await import("./configure-app");
  const { JOB_APPLICATIONS_COLLECTION, MONGO_CLIENT } = await import("./database/tokens");
  const { JOB_APPLICATION_REPOSITORY } = await import("./candidatures/tokens");

  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MONGO_CLIENT)
    .useValue({ close: async () => undefined })
    .overrideProvider(JOB_APPLICATIONS_COLLECTION)
    .useValue({})
    .overrideProvider(JOB_APPLICATION_REPOSITORY)
    .useValue(new InMemoryJobApplicationRepository())
    .compile();
  app = module.createNestApplication<NestExpressApplication>();
  configureApp(app);
  app.getHttpServer().prependListener("request", simulatePeer);
  await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  await app.close();
});

async function statusFrom(peer: string, forwardedFor?: string): Promise<number> {
  const call = request(app.getHttpServer()).get(ROUTE).set(PEER_HEADER, peer);
  const response = await (forwardedFor === undefined ? call : call.set("x-forwarded-for", forwardedFor));

  return response.status;
}

/** Uses up the whole quota, one request at a time, and checks that none of them was refused. */
async function exhaust(peer: string, forwardedFor: (index: number) => string | undefined): Promise<void> {
  for (let index = 0; index < LIMIT; index += 1) {
    expect(await statusFrom(peer, forwardedFor(index))).toBe(200);
  }
}

describe("rate limiting, peer outside the private network", () => {
  it("keeps one counter whatever X-Forwarded-For says", async () => {
    await exhaust(PUBLIC_PEER, (index) => `198.51.100.${index}`);

    expect(await statusFrom(PUBLIC_PEER, SECOND_VISITOR)).toBe(429);
  });
});

describe("rate limiting, loopback health probe", () => {
  it.each(["127.0.0.1", "::1"])("keeps its own counter on %s", async (loopback) => {
    await exhaust(PROXY, () => FIRST_VISITOR);

    expect(await statusFrom(loopback)).toBe(200);
  });

  it("ignores X-Forwarded-For from loopback", async () => {
    await exhaust("127.0.0.1", (index) => `198.51.100.${index}`);

    expect(await statusFrom("127.0.0.1", SECOND_VISITOR)).toBe(429);
  });
});

describe("rate limiting, behind the reverse proxy", () => {
  it("counts the nearest non-private address of the header, not the ones before it", async () => {
    await exhaust(PROXY, (index) => `192.0.2.${index}, ${FIRST_VISITOR}, 10.0.0.5`);

    expect(await statusFrom(PROXY, FIRST_VISITOR)).toBe(429);
    expect(await statusFrom(PROXY, `${FIRST_VISITOR}, ${SECOND_VISITOR}`)).toBe(200);
  });

  it("gives each visitor a separate quota", async () => {
    await exhaust(PROXY, () => FIRST_VISITOR);

    expect(await statusFrom(PROXY, FIRST_VISITOR)).toBe(429);
    expect(await statusFrom(PROXY, SECOND_VISITOR)).toBe(200);
  });
});
