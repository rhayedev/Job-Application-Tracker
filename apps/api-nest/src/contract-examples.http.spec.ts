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

describe("contracts/http, directory", () => {
  it("has no example that a test does not check", () => {
    const files = readdirSync(EXAMPLES_DIRECTORY).filter((file) => file.endsWith(".json"));
    const checked = ERROR_EXAMPLES.map(([file]) => file);

    expect(files.sort()).toEqual(checked.sort());
  });
});
