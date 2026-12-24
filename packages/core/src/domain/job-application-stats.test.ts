/**
 * The expected figures are written here status by status, not derived from the implementation.
 * Random lists come from a seeded generator: a failure prints the seed, the case number and the statuses.
 */
import { describe, expect, it } from "vitest";
import { JobApplication, type ApplicationStatus } from "./job-application";
import { computeJobApplicationStats } from "./job-application-stats";
import { CompanyName } from "./value-objects/company-name";
import { JobApplicationId } from "./value-objects/job-application-id";

const SEED = 20261223;
const RUNS = 200;
const MAX_LIST_LENGTH = 40;

type Random = () => number;

/** What each status counts for, as decided for the dashboard. */
const EXPECTED: Record<ApplicationStatus, { active: boolean; interview: boolean; sent: boolean; answered: boolean }> = {
  to_contact: { active: true, interview: false, sent: false, answered: false },
  offer_open: { active: true, interview: false, sent: false, answered: false },
  application_sent: { active: true, interview: false, sent: true, answered: false },
  follow_up_sent: { active: true, interview: false, sent: true, answered: true },
  hr_interview: { active: true, interview: true, sent: true, answered: true },
  technical_interview: { active: true, interview: true, sent: true, answered: true },
  offer_received: { active: false, interview: false, sent: true, answered: true },
  rejected: { active: false, interview: false, sent: true, answered: true },
  on_hold: { active: true, interview: false, sent: true, answered: true },
  withdrawn: { active: false, interview: false, sent: true, answered: true },
};
const STATUSES = Object.keys(EXPECTED) as ApplicationStatus[];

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

function shuffled<T>(random: Random, values: readonly T[]): T[] {
  return values
    .map((value) => ({ value, rank: random() }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ value }) => value);
}

/** Each list draws from its own subset of statuses, so that lists where nothing is sent do come up. */
function randomStatuses(random: Random): ApplicationStatus[] {
  const available = shuffled(random, STATUSES).slice(0, integer(random, 1, STATUSES.length));

  return Array.from(
    { length: integer(random, 0, MAX_LIST_LENGTH) },
    () => available[integer(random, 0, available.length - 1)] as ApplicationStatus,
  );
}

function expectForAllLists(property: (applications: JobApplication[], random: Random) => void): void {
  const random = randomSource(SEED);
  const failures: string[] = [];

  for (let index = 0; index < RUNS; index += 1) {
    const statuses = randomStatuses(random);
    try {
      property(applicationsIn(statuses), random);
    } catch (error) {
      failures.push(`seed ${SEED}, case ${index}, statuses [${statuses.join(", ")}]: ${(error as Error).message}`);
    }
  }

  expect(failures.slice(0, 8), `${failures.length} failing case(s) out of ${RUNS}`).toEqual([]);
}

function countExpected(applications: readonly JobApplication[], trait: keyof (typeof EXPECTED)["to_contact"]): number {
  let count = 0;
  for (const { status } of applications) {
    count += EXPECTED[status][trait] ? 1 : 0;
  }

  return count;
}

function applicationId(index: number): JobApplicationId {
  return JobApplicationId.from(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
}

function application(status: ApplicationStatus, index = 0): JobApplication {
  return JobApplication.reconstitute({
    id: applicationId(index),
    company: CompanyName.from("Acme"),
    position: "Developer",
    status,
    applicationDate: null,
    nextFollowUp: null,
    offerUrl: null,
    notes: "",
    history: [],
  });
}

/** One application per status, each with its own id. */
function applicationsIn(statuses: readonly ApplicationStatus[]): JobApplication[] {
  return statuses.map((status, index) => application(status, index));
}

describe("computeJobApplicationStats", () => {
  describe("corrupted data", () => {
    it("refuses an unrecognized status", () => {
      const applications = applicationsIn(["to_contact", "made_up_status" as ApplicationStatus]);

      expect(() => computeJobApplicationStats(applications)).toThrow(
        new Error("Invalid JobApplication: unrecognized status made_up_status"),
      );
    });

    it("refuses the same application id twice", () => {
      const applications = [application("to_contact", 1), application("application_sent", 1)];

      expect(() => computeJobApplicationStats(applications)).toThrow(
        new Error("Invalid JobApplication list: duplicate id 00000000-0000-4000-8000-000000000001"),
      );
    });
  });

  describe("nothing to measure", () => {
    it("gives zero counts and no rate for an empty list", () => {
      expect(computeJobApplicationStats([])).toEqual({
        activeCount: 0,
        upcomingInterviewCount: 0,
        responseRatePercent: null,
      });
    });

    it("gives no rate when nothing has been sent yet", () => {
      const applications = applicationsIn(["to_contact", "offer_open"]);

      expect(computeJobApplicationStats(applications).responseRatePercent).toBeNull();
    });
  });

  describe("counts", () => {
    it("counts as active everyone except rejected, withdrawn and offer_received", () => {
      const applications = applicationsIn([
        "to_contact",
        "application_sent",
        "on_hold",
        "rejected",
        "withdrawn",
        "offer_received",
      ]);

      expect(computeJobApplicationStats(applications).activeCount).toBe(3);
    });

    it("counts as upcoming interviews hr_interview and technical_interview only", () => {
      const applications = applicationsIn([
        "hr_interview",
        "technical_interview",
        "application_sent",
        "offer_received",
      ]);

      expect(computeJobApplicationStats(applications).upcomingInterviewCount).toBe(2);
    });
  });

  describe("response rate", () => {
    it.each<{ label: string; statuses: ApplicationStatus[]; expected: number }>([
      {
        label: "100 when every sent application moved past application_sent, without any application date",
        statuses: ["hr_interview", "rejected"],
        expected: 100,
      },
      {
        label: "50 for 2 answers out of 4 sent, what is not sent yet being left out",
        statuses: ["to_contact", "application_sent", "application_sent", "hr_interview", "rejected"],
        expected: 50,
      },
      {
        label: "25 for 1 answer out of 4 sent",
        statuses: ["application_sent", "application_sent", "application_sent", "offer_received"],
        expected: 25,
      },
      {
        label: "13 for 1 answer out of 8 sent, 12.5 being rounded up",
        statuses: [...Array.from({ length: 7 }, () => "application_sent" as const), "hr_interview"],
        expected: 13,
      },
    ])("is $label", ({ statuses, expected }) => {
      expect(computeJobApplicationStats(applicationsIn(statuses)).responseRatePercent).toBe(expected);
    });
  });

  describe("on random lists", () => {
    it("gives the figures counted status by status", () => {
      expectForAllLists((applications) => {
        const sent = countExpected(applications, "sent");
        const answered = countExpected(applications, "answered");

        expect(computeJobApplicationStats(applications)).toEqual({
          activeCount: countExpected(applications, "active"),
          upcomingInterviewCount: countExpected(applications, "interview"),
          responseRatePercent: sent === 0 ? null : Math.round((answered / sent) * 100),
        });
      });
    });

    it("gives no rate if and only if nothing is sent, otherwise an integer from 0 to 100", () => {
      let withRate = 0;
      let withoutRate = 0;

      expectForAllLists((applications) => {
        const { responseRatePercent } = computeJobApplicationStats(applications);

        expect(responseRatePercent === null).toBe(countExpected(applications, "sent") === 0);
        if (responseRatePercent === null) {
          withoutRate += 1;

          return;
        }
        withRate += 1;
        expect(Number.isInteger(responseRatePercent)).toBe(true);
        expect(responseRatePercent).toBeGreaterThanOrEqual(0);
        expect(responseRatePercent).toBeLessThanOrEqual(100);
      });

      // Guards against a vacuous run.
      expect(Math.min(withRate, withoutRate)).toBeGreaterThan(0);
    });

    it("does not depend on the order of the list", () => {
      expectForAllLists((applications, random) => {
        expect(computeJobApplicationStats(shuffled(random, applications))).toEqual(
          computeJobApplicationStats(applications),
        );
      });
    });

    it("leaves the list it receives unchanged", () => {
      expectForAllLists((applications) => {
        const before = [...applications];

        computeJobApplicationStats(applications);

        expect(applications).toHaveLength(before.length);
        expect(applications.every((entry, index) => entry === before[index])).toBe(true);
      });
    });
  });
});
