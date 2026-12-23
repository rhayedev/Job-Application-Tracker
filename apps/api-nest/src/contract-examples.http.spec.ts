/**
 * The JSON examples of `contracts/http/`, checked against the application as deployed: `AppModule` set up by
 * `configureApp`, with the storage and the clock replaced. Each test has its own instance, so its own rate limit.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { JobApplication, type JobApplicationSnapshot } from "@job-tracker/core/domain/job-application";
import { CompanyName } from "@job-tracker/core/domain/value-objects/company-name";
import { JobApplicationId } from "@job-tracker/core/domain/value-objects/job-application-id";
import { InMemoryJobApplicationRepository } from "@job-tracker/infrastructure/repositories/job-application-repository.in-memory";
import request, { type Response } from "supertest";

const EXAMPLES_DIRECTORY = path.resolve(__dirname, "../../../contracts/http");
const NOW = "2026-12-23T10:00:00.000Z";
const LIMIT = 20;
const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999";

let app: NestExpressApplication;
let repository: InMemoryJobApplicationRepository;

beforeEach(async () => {
  // The environment is read when the modules are loaded: set it first.
  process.env.MONGODB_URI = "mongodb://unused.invalid";
  process.env.MONGODB_DB_NAME = "unused";
  const { AppModule } = await import("./app.module");
  const { configureApp } = await import("./configure-app");
  const { JOB_APPLICATIONS_COLLECTION, MONGO_CLIENT } = await import("./database/tokens");
  const { CLOCK, JOB_APPLICATION_REPOSITORY } = await import("./candidatures/tokens");

  repository = new InMemoryJobApplicationRepository();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MONGO_CLIENT)
    .useValue({ close: async () => undefined })
    .overrideProvider(JOB_APPLICATIONS_COLLECTION)
    .useValue({})
    .overrideProvider(JOB_APPLICATION_REPOSITORY)
    .useValue(repository)
    .overrideProvider(CLOCK)
    .useValue({ now: () => new Date(NOW) })
    .compile();
  app = module.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  await app.close();
});

const http = () => request(app.getHttpServer());

function example(file: string): unknown {
  return JSON.parse(readFileSync(path.join(EXAMPLES_DIRECTORY, file), "utf8"));
}

type Fixture = Omit<JobApplicationSnapshot, "id" | "company"> & { id: string; company: string };

function candidature({ id, company, ...fields }: Fixture): JobApplication {
  return JobApplication.reconstitute({
    ...fields,
    id: JobApplicationId.from(id),
    company: CompanyName.from(company),
  });
}

const TO_CONTACT: Fixture = {
  id: "11111111-1111-4111-8111-111111111111",
  company: "Acme",
  position: "Développeur backend",
  status: "to_contact",
  applicationDate: null,
  nextFollowUp: null,
  offerUrl: "https://example.test/offres/developpeur-backend",
  notes: "",
  history: [],
};

const APPLICATION_SENT: Fixture = {
  id: "22222222-2222-4222-8222-222222222222",
  company: "Acme Studio",
  position: "Développeur full-stack",
  status: "application_sent",
  applicationDate: new Date("2026-12-01T09:00:00.000Z"),
  nextFollowUp: new Date("2027-01-05T00:00:00.000Z"),
  offerUrl: "https://example.test/offres/developpeur-full-stack",
  notes: "Relancer après les congés",
  history: [
    { previousStatus: "to_contact", newStatus: "application_sent", date: new Date("2026-12-01T09:00:00.000Z") },
  ],
};

// Came from hr_interview: that is the only status it can go back to.
const ON_HOLD: Fixture = {
  id: "33333333-3333-4333-8333-333333333333",
  company: "Acme Conseil",
  position: "Ingénieur logiciel",
  status: "on_hold",
  applicationDate: new Date("2026-11-02T09:00:00.000Z"),
  nextFollowUp: null,
  offerUrl: null,
  notes: "Poste gelé jusqu'en janvier",
  history: [
    { previousStatus: "to_contact", newStatus: "application_sent", date: new Date("2026-11-02T09:00:00.000Z") },
    { previousStatus: "application_sent", newStatus: "hr_interview", date: new Date("2026-11-16T14:00:00.000Z") },
    { previousStatus: "hr_interview", newStatus: "on_hold", date: new Date(NOW) },
  ],
};

const REJECTED: Fixture = {
  id: "44444444-4444-4444-8444-444444444444",
  company: "Acme Data",
  position: "Développeur TypeScript",
  status: "rejected",
  applicationDate: new Date("2026-10-05T08:00:00.000Z"),
  nextFollowUp: null,
  offerUrl: null,
  notes: "",
  history: [
    { previousStatus: "to_contact", newStatus: "application_sent", date: new Date("2026-10-05T08:00:00.000Z") },
    { previousStatus: "application_sent", newStatus: "rejected", date: new Date("2026-10-20T16:00:00.000Z") },
  ],
};

const CANDIDATURE_EXAMPLES: [file: string, fixture: Fixture][] = [
  ["candidature.to-contact.json", TO_CONTACT],
  ["candidature.application-sent.json", APPLICATION_SENT],
  ["candidature.on-hold.json", ON_HOLD],
  ["candidature.rejected.json", REJECTED],
];

const LIST_EXAMPLES: [file: string, fixtures: Fixture[]][] = [
  ["candidatures.json", CANDIDATURE_EXAMPLES.map(([, fixture]) => fixture)],
  ["candidatures.empty.json", []],
];

const ERROR_EXAMPLES: [file: string, status: number, exchange: () => Promise<Response>][] = [
  ["error.400.validation.json", 400, async () => http().post("/candidatures").send({ company: "Acme" })],
  [
    "error.400.refused.json",
    400,
    async () => {
      await repository.save(candidature(APPLICATION_SENT));

      return http().patch(`/candidatures/${APPLICATION_SENT.id}/status`).send({ status: "to_contact" });
    },
  ],
  ["error.404.json", 404, async () => http().get(`/candidatures/${UNKNOWN_ID}`)],
  [
    "error.429.json",
    429,
    async () => {
      for (let index = 0; index < LIMIT; index += 1) {
        await http().get("/candidatures").expect(200);
      }

      return http().get("/candidatures");
    },
  ],
];

describe("contracts/http, error bodies", () => {
  it.each(ERROR_EXAMPLES)("%s is what the API answers with a %i", async (file, status, exchange) => {
    const response = await exchange();

    expect(response.status).toBe(status);
    expect(response.body).toEqual(example(file));
  });
});

describe("contracts/http, candidature bodies", () => {
  it.each(CANDIDATURE_EXAMPLES)("%s is what GET /candidatures/:id answers", async (file, fixture) => {
    await repository.save(candidature(fixture));

    const response = await http().get(`/candidatures/${fixture.id}`).expect(200);

    expect(response.body).toEqual(example(file));
  });

  it.each(LIST_EXAMPLES)("%s is what GET /candidatures answers", async (file, fixtures) => {
    for (const fixture of fixtures) {
      await repository.save(candidature(fixture));
    }

    const response = await http().get("/candidatures").expect(200);

    expect(response.body).toEqual(example(file));
  });
});

describe("contracts/http, bodies of the writing routes", () => {
  it("POST /candidatures answers the shape of a candidature to contact", async () => {
    const { company, position, offerUrl, notes } = TO_CONTACT;

    const response = await http().post("/candidatures").send({ company, position, offerUrl, notes }).expect(201);

    const expected = example("candidature.to-contact.json") as Record<string, unknown>;
    expect(response.body).toEqual({ ...expected, id: expect.any(String) });
  });

  it("PATCH /candidatures/:id/status answers the candidature on hold", async () => {
    const history = ON_HOLD.history.slice(0, -1);
    await repository.save(candidature({ ...ON_HOLD, status: "hr_interview", history }));

    const response = await http().patch(`/candidatures/${ON_HOLD.id}/status`).send({ status: "on_hold" }).expect(200);

    expect(response.body).toEqual(example("candidature.on-hold.json"));
  });

  it("PATCH /candidatures/:id/follow-up answers the candidature with its follow-up", async () => {
    await repository.save(candidature({ ...APPLICATION_SENT, nextFollowUp: null }));
    const route = `/candidatures/${APPLICATION_SENT.id}/follow-up`;

    const response = await http().patch(route).send({ date: "2027-01-05" }).expect(200);

    expect(response.body).toEqual(example("candidature.application-sent.json"));
  });
});

describe("contracts/http, directory", () => {
  it("has no example that a test does not check", () => {
    const files = readdirSync(EXAMPLES_DIRECTORY).filter((file) => file.endsWith(".json"));
    const checked = [...ERROR_EXAMPLES, ...CANDIDATURE_EXAMPLES, ...LIST_EXAMPLES].map(([file]) => file);

    expect(files.sort()).toEqual(checked.sort());
  });
});
