import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ChangeApplicationStatusUseCase } from "@job-tracker/core/application/use-cases/change-application-status";
import { CreateJobApplicationUseCase } from "@job-tracker/core/application/use-cases/create-job-application";
import { DeleteJobApplicationUseCase } from "@job-tracker/core/application/use-cases/delete-job-application";
import { GetJobApplicationUseCase } from "@job-tracker/core/application/use-cases/get-job-application";
import { ListJobApplicationsUseCase } from "@job-tracker/core/application/use-cases/list-job-applications";
import { PlanFollowUpUseCase } from "@job-tracker/core/application/use-cases/plan-follow-up";
import { InMemoryJobApplicationRepository } from "@job-tracker/infrastructure/repositories/job-application-repository.in-memory";
import request from "supertest";
import { CandidaturesController } from "./candidatures.controller";

const clock = { now: () => new Date("2026-07-02T10:00:00.000Z") };
const VALID_BODY = { company: "Acme", position: "Dev" };

let app: INestApplication;
let repository: InMemoryJobApplicationRepository;

beforeEach(async () => {
  repository = new InMemoryJobApplicationRepository();
  const module = await Test.createTestingModule({
    controllers: [CandidaturesController],
    providers: [
      { provide: CreateJobApplicationUseCase, useValue: new CreateJobApplicationUseCase(repository, clock) },
      { provide: GetJobApplicationUseCase, useValue: new GetJobApplicationUseCase(repository) },
      { provide: ListJobApplicationsUseCase, useValue: new ListJobApplicationsUseCase(repository) },
      { provide: ChangeApplicationStatusUseCase, useValue: new ChangeApplicationStatusUseCase(repository, clock) },
      { provide: PlanFollowUpUseCase, useValue: new PlanFollowUpUseCase(repository) },
      { provide: DeleteJobApplicationUseCase, useValue: new DeleteJobApplicationUseCase(repository) },
    ],
  }).compile();
  app = module.createNestApplication();
  // On the loopback address itself: a port free on all addresses may be held there by another program.
  await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  await app.close();
});

const http = () => request(app.getHttpServer());

/** What a client can observe, so that any write after a refusal shows up. */
async function stored(): Promise<unknown> {
  return (await http().get("/candidatures").expect(200)).body;
}

describe("POST /candidatures (refused)", () => {
  it.each([
    ["an empty body", {}],
    ["an array", [VALID_BODY]],
    ["an unknown field", { ...VALID_BODY, unknown: "value" }],
    ["notes that are an object", { ...VALID_BODY, notes: { $gt: "" } }],
    ["a company refused by the domain", { ...VALID_BODY, company: "a".repeat(201) }],
    ["a position refused by the domain", { ...VALID_BODY, position: "   " }],
    ["a position that is too long", { ...VALID_BODY, position: "a".repeat(201) }],
    ["notes that are too long", { ...VALID_BODY, notes: "a".repeat(5001) }],
    ["an offer link that is too long", { ...VALID_BODY, offerUrl: `https://example.com/${"a".repeat(2048)}` }],
    ["an offer link that is not http", { ...VALID_BODY, offerUrl: "ftp://example.com/offer" }],
  ])("answers 400 to %s and records nothing", async (_label, body) => {
    await http().post("/candidatures").send(body).expect(400);

    expect(await stored()).toEqual([]);
  });
});

async function createSent(): Promise<string> {
  const { body } = await http().post("/candidatures").send(VALID_BODY).expect(201);
  const route = `/candidatures/${(body as { id: string }).id}`;
  await http().patch(`${route}/status`).send({ status: "application_sent" }).expect(200);

  return route;
}

describe("PATCH /candidatures/:id (refused)", () => {
  it.each([
    ["status", "an empty body", {}],
    ["status", "a status that is an object", { status: { $gt: "" } }],
    ["status", "an unknown field", { status: "rejected", unknown: "value" }],
    ["follow-up", "an empty body", {}],
    ["follow-up", "an array", [{ date: "2026-07-24" }]],
    ["follow-up", "a numeric date", { date: 1 }],
    ["follow-up", "a week without a day", { date: "2027-W12" }],
    ["follow-up", "a day of the year", { date: "2027-060" }],
    ["follow-up", "a month without a day", { date: "2027-02" }],
    ["follow-up", "a year alone", { date: "2027" }],
    ["follow-up", "an unknown field", { date: "2026-07-24", unknown: "value" }],
  ])("%s answers 400 to %s and changes nothing", async (action, _label, body) => {
    const route = await createSent();
    const before = await stored();

    const response = await http().patch(`${route}/${action}`).send(body).expect(400);

    expect(response.body.message).toEqual(expect.any(Array));
    expect(await stored()).toEqual(before);
  });
});

describe("PATCH /candidatures/:id (refused by the rules of the application)", () => {
  const UNKNOWN_ID = "9c858901-8a57-4791-81fe-4c455b099bc9";

  it.each([
    ["status", { status: "rejected" }],
    ["follow-up", { date: "2026-07-24" }],
  ])("%s answers 404 for an unknown candidature", async (action, body) => {
    const response = await http().patch(`/candidatures/${UNKNOWN_ID}/${action}`).send(body).expect(404);

    expect(response.body.message).toBe(`No job application found for id: ${UNKNOWN_ID}`);
  });

  it("answers 400 to a transition that is not allowed", async () => {
    const route = await createSent();

    const response = await http().patch(`${route}/status`).send({ status: "to_contact" }).expect(400);

    expect(response.body.message).toBe("Invalid transition: application_sent → to_contact");
  });

  it("answers 400 to a follow-up that the status does not allow", async () => {
    const route = await createSent();
    await http().patch(`${route}/status`).send({ status: "rejected" }).expect(200);

    const response = await http().patch(`${route}/follow-up`).send({ date: "2026-07-24" }).expect(400);

    expect(response.body.message).toBe("Invalid JobApplication: cannot plan a follow-up while status is rejected");
  });
});

describe("storage failure", () => {
  beforeEach(() => jest.spyOn(process.stderr, "write").mockReturnValue(true));

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["POST", "", VALID_BODY],
    ["PATCH", "/status", { status: "rejected" }],
    ["PATCH", "/follow-up", { date: "2026-07-24" }],
  ])("%s %s answers 500 without the internal message", async (method, action, body) => {
    const route = await createSent();
    jest.spyOn(repository, "save").mockRejectedValue(new Error("connection to db.internal.test lost"));

    const response =
      method === "POST"
        ? await http().post("/candidatures").send(body)
        : await http()
            .patch(route + action)
            .send(body);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ statusCode: 500, message: "Internal server error" });
  });
});

describe("candidatures over HTTP (accepted)", () => {
  it("creates, updates the status and plans a follow-up", async () => {
    const created = await http().post("/candidatures").send(VALID_BODY).expect(201);
    const route = `/candidatures/${created.body.id}`;

    await http().patch(`${route}/status`).send({ status: "application_sent" }).expect(200);
    const planned = await http().patch(`${route}/follow-up`).send({ date: "2026-07-24" }).expect(200);

    expect(planned.body).toMatchObject({ status: "application_sent", nextFollowUp: "2026-07-24T00:00:00.000Z" });
  });
});
