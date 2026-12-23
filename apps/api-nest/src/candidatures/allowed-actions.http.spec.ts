/**
 * What a response announces is what the API accepts: `allowedNextStatuses` against `PATCH status`, and
 * `canPlanFollowUp` against `PATCH follow-up`. The bodies are always valid, and the controller is mounted without
 * `AppModule`, so no rate limit can answer in place of the rules.
 * Random inputs come from a seeded generator: a failure prints the seed, the case, its state and the request.
 */
import { isDeepStrictEqual } from "node:util";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ChangeApplicationStatusUseCase } from "@job-tracker/core/application/use-cases/change-application-status";
import { CreateJobApplicationUseCase } from "@job-tracker/core/application/use-cases/create-job-application";
import { DeleteJobApplicationUseCase } from "@job-tracker/core/application/use-cases/delete-job-application";
import { GetJobApplicationUseCase } from "@job-tracker/core/application/use-cases/get-job-application";
import { ListJobApplicationsUseCase } from "@job-tracker/core/application/use-cases/list-job-applications";
import { PlanFollowUpUseCase } from "@job-tracker/core/application/use-cases/plan-follow-up";
import { APPLICATION_STATUSES, JobApplication, type ApplicationStatus } from "@job-tracker/core/domain/job-application";
import { CompanyName } from "@job-tracker/core/domain/value-objects/company-name";
import { JobApplicationId } from "@job-tracker/core/domain/value-objects/job-application-id";
import { InMemoryJobApplicationRepository } from "@job-tracker/infrastructure/repositories/job-application-repository.in-memory";
import request from "supertest";
import { CandidaturesController } from "./candidatures.controller";
import type { CandidatureResponse } from "./to-candidature-response";

const SEED = 20261223;
const RANDOM_CASES = 60;
const MAX_OPERATIONS = 8;
const FOLLOW_UP_SHARE = 0.3;
const DAY_MS = 86_400_000;
const TEST_TIMEOUT_MS = 60_000;
const NOW = new Date("2026-12-23T10:00:00.000Z");
const clock = { now: () => NOW };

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
  await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  await app.close();
});

const http = () => request(app.getHttpServer());

type Random = () => number;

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

/** A date alone or with its time: the route accepts both. */
function randomDate(random: Random): string {
  const date = new Date(Date.UTC(2027, 0, 1) + integer(random, 0, 729) * DAY_MS).toISOString();

  return random() < 0.5 ? date.slice(0, "YYYY-MM-DD".length) : date;
}

type Case = { label: string; application: JobApplication };

/** Every status, `on_hold` once from each status that leads to it, with the way there from `to_contact`. */
const BASE_PATHS: [label: string, path: ApplicationStatus[]][] = [
  ["to_contact", []],
  ["offer_open", ["offer_open"]],
  ["application_sent", ["application_sent"]],
  ["follow_up_sent", ["application_sent", "follow_up_sent"]],
  ["hr_interview", ["application_sent", "hr_interview"]],
  ["technical_interview", ["application_sent", "hr_interview", "technical_interview"]],
  ["offer_received", ["application_sent", "hr_interview", "technical_interview", "offer_received"]],
  ["rejected", ["application_sent", "rejected"]],
  ["withdrawn", ["withdrawn"]],
  ["on_hold from application_sent", ["application_sent", "on_hold"]],
  ["on_hold from follow_up_sent", ["application_sent", "follow_up_sent", "on_hold"]],
  ["on_hold from hr_interview", ["application_sent", "hr_interview", "on_hold"]],
  ["on_hold from technical_interview", ["application_sent", "hr_interview", "technical_interview", "on_hold"]],
];

function newApplication(index: number): JobApplication {
  const id = JobApplicationId.from(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);

  return JobApplication.create({ id, company: CompanyName.from("Acme"), position: "Developer" }, NOW);
}

/** A state reached by operations of the domain alone, drawn at random. */
function randomApplication(random: Random, index: number): JobApplication {
  let application = newApplication(index);

  for (let remaining = integer(random, 0, MAX_OPERATIONS); remaining > 0; remaining -= 1) {
    const next = application.allowedNextStatuses();
    if (application.canPlanFollowUp && random() < FOLLOW_UP_SHARE) {
      application = application.planFollowUp(new Date(randomDate(random)));
    } else if (next.length > 0) {
      application = application.changeStatus(pick(random, next), NOW);
    }
  }

  return application;
}

function cases(): Case[] {
  const random = randomSource(SEED);
  const base = BASE_PATHS.map(([label, path], index) => ({
    label,
    application: path.reduce((application, status) => application.changeStatus(status, NOW), newApplication(index)),
  }));
  const drawn = Array.from({ length: RANDOM_CASES }, (_, index) => ({
    label: `random ${index}`,
    application: randomApplication(random, base.length + index),
  }));

  return [...base, ...drawn];
}

function describeState({ status, history, nextFollowUp }: JobApplication): string {
  const path = history.map(({ newStatus }) => newStatus).join(" > ");

  return `status ${status}, history [${path}], follow-up ${nextFollowUp?.toISOString() ?? "none"}`;
}

function routeOf({ application }: Case): string {
  return `/candidatures/${application.id.toString()}`;
}

function describeRequest({ label, application }: Case, sent: string): string {
  return `seed ${SEED}, case "${label}" (${describeState(application)}), ${sent}`;
}

async function read(target: Case): Promise<CandidatureResponse> {
  const route = routeOf(target);
  const { status, body } = await http().get(route);
  if (status !== 200) {
    throw new Error(`${describeRequest(target, `GET ${route}`)}: expected 200, got ${status}`);
  }

  return body as CandidatureResponse;
}

/** The expectations are read where a client reads them, never from the entity. */
async function announced(target: Case): Promise<CandidatureResponse> {
  await repository.save(target.application);
  const body = await read(target);
  if (!Array.isArray(body.allowedNextStatuses) || typeof body.canPlanFollowUp !== "boolean") {
    throw new Error(`${describeRequest(target, `GET ${routeOf(target)}`)}: allowed actions missing from the response`);
  }

  return body;
}

type Tally = { accepted: number; refused: number; failures: string[] };

/** One request from the starting state: 200 when announced as possible, 400 without any change otherwise. */
async function attempt(tally: Tally, target: Case, action: string, body: object, allowed: boolean): Promise<void> {
  const route = routeOf(target);
  await repository.save(target.application);
  const before = await read(target);

  const { status } = await http().patch(`${route}/${action}`).send(body);

  const context = describeRequest(target, `PATCH ${route}/${action} ${JSON.stringify(body)}`);
  const expected = allowed ? 200 : 400;
  if (status !== expected) {
    tally.failures.push(`${context}: expected ${expected}, got ${status}`);
  }
  if (status === 200) {
    tally.accepted += 1;
  }
  if (status === 400) {
    tally.refused += 1;
    if (!isDeepStrictEqual(await read(target), before)) {
      tally.failures.push(`${context}: refused, but the candidature changed`);
    }
  }
}

/** Both answers must have been seen, or the equivalence has only been checked one way. */
function expectEquivalence({ accepted, refused, failures }: Tally): void {
  expect(failures).toEqual([]);
  expect(accepted).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
}

describe("allowed actions, as announced by GET /candidatures/:id", () => {
  it(
    "PATCH status accepts a status if and only if allowedNextStatuses lists it",
    async () => {
      const tally: Tally = { accepted: 0, refused: 0, failures: [] };

      for (const target of cases()) {
        const { allowedNextStatuses } = await announced(target);
        for (const status of APPLICATION_STATUSES) {
          await attempt(tally, target, "status", { status }, allowedNextStatuses.includes(status));
        }
      }

      expectEquivalence(tally);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "PATCH follow-up accepts a date if and only if canPlanFollowUp is true",
    async () => {
      const tally: Tally = { accepted: 0, refused: 0, failures: [] };
      const random = randomSource(SEED);

      for (const target of cases()) {
        const { canPlanFollowUp } = await announced(target);
        await attempt(tally, target, "follow-up", { date: randomDate(random) }, canPlanFollowUp);
      }

      expectEquivalence(tally);
    },
    TEST_TIMEOUT_MS,
  );
});
