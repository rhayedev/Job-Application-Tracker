import { describe, expect, it } from "vitest";
import {
  APPLICATION_STATUSES,
  JobApplication,
  type ApplicationStatus,
  type JobApplicationSnapshot,
} from "./job-application";
import { CompanyName } from "./value-objects/company-name";
import { JobApplicationId } from "./value-objects/job-application-id";

const NOW = new Date("2026-07-02T10:00:00.000Z");

function createParams(overrides: Partial<Parameters<typeof JobApplication.create>[0]> = {}) {
  return {
    id: JobApplicationId.generate(),
    company: CompanyName.from("Acme Corp"),
    position: "Backend Engineer",
    ...overrides,
  };
}

const NON_TEXT_VALUES: Array<{ label: string; value: unknown }> = [
  { label: "a number", value: 42 },
  { label: "a boolean", value: false },
  { label: "an object", value: { text: "private content" } },
  { label: "an array", value: ["private content"] },
];

const INVALID_DATES: Array<{ label: string; value: unknown }> = [
  { label: "an Invalid Date", value: new Date("not-a-date") },
  { label: "a date string", value: "2026-07-01" },
  { label: "a timestamp", value: 0 },
];

function urlOfLength(length: number): string {
  return "https://example.com/".padEnd(length, "a");
}

const TERMINAL_STATUSES: ApplicationStatus[] = ["offer_received", "rejected", "withdrawn"];

const VALID_TRANSITIONS: Array<{ from: ApplicationStatus; to: ApplicationStatus }> = [
  { from: "to_contact", to: "offer_open" },
  { from: "to_contact", to: "application_sent" },
  { from: "to_contact", to: "withdrawn" },
  { from: "offer_open", to: "application_sent" },
  { from: "offer_open", to: "withdrawn" },
  { from: "application_sent", to: "follow_up_sent" },
  { from: "application_sent", to: "hr_interview" },
  { from: "application_sent", to: "rejected" },
  { from: "application_sent", to: "on_hold" },
  { from: "application_sent", to: "withdrawn" },
  { from: "follow_up_sent", to: "hr_interview" },
  { from: "follow_up_sent", to: "rejected" },
  { from: "follow_up_sent", to: "on_hold" },
  { from: "follow_up_sent", to: "withdrawn" },
  { from: "hr_interview", to: "technical_interview" },
  { from: "hr_interview", to: "rejected" },
  { from: "hr_interview", to: "on_hold" },
  { from: "technical_interview", to: "offer_received" },
  { from: "technical_interview", to: "rejected" },
  { from: "technical_interview", to: "on_hold" },
];

const PATHS_FROM_TO_CONTACT: Record<ApplicationStatus, ApplicationStatus[]> = {
  to_contact: [],
  offer_open: ["offer_open"],
  application_sent: ["application_sent"],
  follow_up_sent: ["application_sent", "follow_up_sent"],
  hr_interview: ["application_sent", "hr_interview"],
  technical_interview: ["application_sent", "hr_interview", "technical_interview"],
  offer_received: ["application_sent", "hr_interview", "technical_interview", "offer_received"],
  rejected: ["application_sent", "rejected"],
  on_hold: ["application_sent", "hr_interview", "on_hold"],
  withdrawn: ["withdrawn"],
};

function moveTo(status: ApplicationStatus, params = createParams()): JobApplication {
  let application = JobApplication.create(params, NOW);
  for (const step of PATHS_FROM_TO_CONTACT[status]) {
    application = application.changeStatus(step, NOW);
  }
  return application;
}

describe("APPLICATION_STATUSES", () => {
  it("lists exactly the 10 known application statuses", () => {
    expect(APPLICATION_STATUSES).toHaveLength(10);
    expect(new Set(APPLICATION_STATUSES)).toEqual(
      new Set<ApplicationStatus>([
        "to_contact",
        "offer_open",
        "application_sent",
        "follow_up_sent",
        "hr_interview",
        "technical_interview",
        "offer_received",
        "rejected",
        "on_hold",
        "withdrawn",
      ]),
    );
  });
});

describe("JobApplication", () => {
  describe("create (invalid cases)", () => {
    it("rejects an empty position", () => {
      expect(() => JobApplication.create(createParams({ position: "" }), NOW)).toThrow();
    });

    it("rejects a whitespace-only position", () => {
      expect(() => JobApplication.create(createParams({ position: "   " }), NOW)).toThrow();
    });

    it("rejects an applicationDate in the future", () => {
      const future = new Date("2026-07-03T00:00:00.000Z");

      expect(() => JobApplication.create(createParams({ applicationDate: future }), NOW)).toThrow();
    });

    for (const { label, value } of INVALID_DATES) {
      it(`rejects ${label} as applicationDate`, () => {
        const params = createParams({ applicationDate: value as Date });

        expect(() => JobApplication.create(params, NOW)).toThrow(
          "Invalid JobApplication: applicationDate must be a valid date",
        );
      });
    }

    for (const { label, value } of INVALID_DATES) {
      it(`rejects ${label} as the creation instant`, () => {
        expect(() => JobApplication.create(createParams(), value as Date)).toThrow(
          "Invalid JobApplication: now must be a valid date",
        );
      });
    }

    for (const field of ["position", "notes", "offerUrl"] as const) {
      for (const { label, value } of NON_TEXT_VALUES) {
        it(`rejects ${label} as ${field}`, () => {
          const params = createParams({ [field]: value });

          expect(() => JobApplication.create(params, NOW)).toThrow(`Invalid JobApplication: ${field} must be text`);
        });
      }
    }

    for (const value of [undefined, null]) {
      it(`rejects ${value} as position, which is required`, () => {
        const params = createParams({ position: value as unknown as string });

        expect(() => JobApplication.create(params, NOW)).toThrow("Invalid JobApplication: position must be text");
      });
    }

    it("rejects a position longer than 200 characters", () => {
      const params = createParams({ position: "a".repeat(201) });

      expect(() => JobApplication.create(params, NOW)).toThrow(
        "Invalid JobApplication: position exceeds 200 characters",
      );
    });

    it("rejects notes longer than 5000 characters, without quoting them in the error", () => {
      const params = createParams({ notes: "private content ".repeat(400) });

      // Exact message: `notes` must never leak through an error (CLAUDE.md, security section).
      expect(() => JobApplication.create(params, NOW)).toThrow(
        new Error("Invalid JobApplication: notes exceeds 5000 characters"),
      );
    });

    it("rejects an offerUrl longer than 2048 characters", () => {
      const params = createParams({ offerUrl: urlOfLength(2049) });

      expect(() => JobApplication.create(params, NOW)).toThrow(
        "Invalid JobApplication: offerUrl exceeds 2048 characters",
      );
    });

    for (const offerUrl of [
      "mailto:jobs@example.com",
      "ht\ntps://example.com/offer",
      "ftp://example.com/offer",
      "//example.com/offer",
      "example.com/offer",
      "https:offer",
      "https://",
      "https://exa mple.com",
      "https://example.com/of\nfer",
      "https://example.com/of\tfer",
      "https://example.com/of\u0000fer",
    ]) {
      it(`rejects ${JSON.stringify(offerUrl)} as offerUrl`, () => {
        expect(() => JobApplication.create(createParams({ offerUrl }), NOW)).toThrow(
          "Invalid JobApplication: offerUrl must be an http or https URL",
        );
      });
    }
  });

  describe("create (valid cases)", () => {
    it("starts with status to_contact and an empty history", () => {
      const application = JobApplication.create(createParams(), NOW);

      expect(application.status).toBe("to_contact");
      expect(application.history).toEqual([]);
    });

    it("accepts a past applicationDate", () => {
      const past = new Date("2026-01-01T00:00:00.000Z");

      expect(() => JobApplication.create(createParams({ applicationDate: past }), NOW)).not.toThrow();
    });

    it("accepts an applicationDate equal to now", () => {
      expect(() => JobApplication.create(createParams({ applicationDate: NOW }), NOW)).not.toThrow();
    });

    it("accepts a null applicationDate", () => {
      const application = JobApplication.create(createParams({ applicationDate: null }), NOW);

      expect(application.applicationDate).toBeNull();
    });

    it("accepts texts of exactly the maximum length", () => {
      const position = "a".repeat(200);
      const notes = "a".repeat(5000);
      const offerUrl = urlOfLength(2048);

      const application = JobApplication.create(createParams({ position, notes, offerUrl }), NOW);

      expect(application.position).toBe(position);
      expect(application.notes).toBe(notes);
      expect(application.offerUrl).toBe(offerUrl);
    });

    for (const offerUrl of ["http://example.com/offer", "HTTPS://example.com/offre?id=1#détail"]) {
      it(`accepts ${offerUrl} as offerUrl, unchanged`, () => {
        expect(JobApplication.create(createParams({ offerUrl }), NOW).offerUrl).toBe(offerUrl);
      });
    }

    it("ignores the spaces around a pasted offerUrl", () => {
      const application = JobApplication.create(createParams({ offerUrl: " https://example.com/offer\n" }), NOW);

      expect(application.offerUrl).toBe("https://example.com/offer");
    });

    for (const offerUrl of [undefined, null, "", "   "]) {
      it(`treats ${JSON.stringify(offerUrl)} as a missing offerUrl`, () => {
        expect(JobApplication.create(createParams({ offerUrl }), NOW).offerUrl).toBeNull();
      });
    }

    for (const notes of [undefined, null, ""]) {
      it(`treats ${JSON.stringify(notes)} as empty notes`, () => {
        expect(JobApplication.create(createParams({ notes: notes as string }), NOW).notes).toBe("");
      });
    }

    it("accepts notes spanning several lines", () => {
      const notes = "First call\n\tCallback on Monday";

      expect(JobApplication.create(createParams({ notes }), NOW).notes).toBe(notes);
    });

    it("starts with a null nextFollowUp", () => {
      const application = JobApplication.create(createParams(), NOW);

      expect(application.nextFollowUp).toBeNull();
    });
  });

  describe("changeStatus (invalid cases)", () => {
    it("rejects an unlisted transition from to_contact", () => {
      const application = JobApplication.create(createParams(), NOW);

      expect(() => application.changeStatus("hr_interview", NOW)).toThrow();
    });

    for (const status of TERMINAL_STATUSES) {
      it(`rejects any transition from the terminal status ${status}`, () => {
        const application = moveTo(status);

        expect(() => application.changeStatus("to_contact", NOW)).toThrow();
      });
    }

    it("rejects returning from on_hold to a status other than the one right before the pause", () => {
      const application = moveTo("on_hold");

      expect(() => application.changeStatus("to_contact", NOW)).toThrow();
    });

    for (const { label, value } of INVALID_DATES) {
      it(`rejects ${label} as the instant of the change`, () => {
        const application = JobApplication.create(createParams(), NOW);

        expect(() => application.changeStatus("application_sent", value as Date)).toThrow(
          "Invalid JobApplication: now must be a valid date",
        );
      });
    }
  });

  describe("changeStatus (valid cases)", () => {
    for (const { from, to } of VALID_TRANSITIONS) {
      it(`allows ${from} → ${to} and records it in history`, () => {
        const application = moveTo(from);

        const updated = application.changeStatus(to, NOW);

        expect(updated.status).toBe(to);
        expect(updated.history.at(-1)).toEqual({ previousStatus: from, newStatus: to, date: NOW });
      });
    }

    it("allows returning from on_hold to the status right before the pause", () => {
      const beforePause = moveTo("hr_interview");
      const paused = beforePause.changeStatus("on_hold", NOW);

      const resumed = paused.changeStatus("hr_interview", NOW);

      expect(resumed.status).toBe("hr_interview");
    });

    it("resets nextFollowUp to null when moving to a status other than application_sent/follow_up_sent", () => {
      const sent = moveTo("application_sent");
      const withFollowUp = sent.planFollowUp(new Date("2026-07-10T00:00:00.000Z"));

      const interviewing = withFollowUp.changeStatus("hr_interview", NOW);

      expect(interviewing.nextFollowUp).toBeNull();
    });

    it("keeps history entries in order across multiple transitions", () => {
      const application = moveTo("hr_interview");

      expect(application.history.map((entry) => entry.newStatus)).toEqual(["application_sent", "hr_interview"]);
    });

    it("sets applicationDate to the transition date on the first move to application_sent", () => {
      const application = JobApplication.create(createParams(), NOW);

      const updated = application.changeStatus("application_sent", NOW);

      expect(updated.applicationDate).toEqual(NOW);
    });

    it("sets applicationDate when moving to application_sent from offer_open", () => {
      const offerOpen = moveTo("offer_open");

      const updated = offerOpen.changeStatus("application_sent", NOW);

      expect(updated.applicationDate).toEqual(NOW);
    });

    it("does not overwrite an existing applicationDate when resuming to application_sent after on_hold", () => {
      const sent = moveTo("application_sent");
      const paused = sent.changeStatus("on_hold", NOW);
      const laterNow = new Date("2026-07-20T00:00:00.000Z");

      const resumed = paused.changeStatus("application_sent", laterNow);

      expect(resumed.applicationDate).toEqual(NOW);
    });

    it("leaves applicationDate null for a transition that does not move to application_sent", () => {
      const application = JobApplication.create(createParams(), NOW);

      const updated = application.changeStatus("offer_open", NOW);

      expect(updated.applicationDate).toBeNull();
    });
  });

  describe("planFollowUp (invalid cases)", () => {
    const disallowedStatuses: ApplicationStatus[] = ["to_contact", "offer_open", "hr_interview", "technical_interview"];

    for (const status of disallowedStatuses) {
      it(`rejects planning a follow-up while status is ${status}`, () => {
        const application = moveTo(status);

        expect(() => application.planFollowUp(new Date("2026-07-10T00:00:00.000Z"))).toThrow();
      });
    }

    for (const { label, value } of [...INVALID_DATES, { label: "null", value: null }]) {
      it(`rejects ${label}`, () => {
        const application = moveTo("application_sent");

        expect(() => application.planFollowUp(value as Date)).toThrow(
          "Invalid JobApplication: nextFollowUp must be a valid date",
        );
      });
    }
  });

  describe("planFollowUp (valid cases)", () => {
    it("sets nextFollowUp when status is application_sent", () => {
      const application = moveTo("application_sent");
      const followUpDate = new Date("2026-07-10T00:00:00.000Z");

      const updated = application.planFollowUp(followUpDate);

      expect(updated.nextFollowUp).toEqual(followUpDate);
    });

    it("sets nextFollowUp when status is follow_up_sent", () => {
      const application = moveTo("follow_up_sent");
      const followUpDate = new Date("2026-07-15T00:00:00.000Z");

      const updated = application.planFollowUp(followUpDate);

      expect(updated.nextFollowUp).toEqual(followUpDate);
    });
  });

  describe("canPlanFollowUp", () => {
    it("is true when status is application_sent", () => {
      const application = moveTo("application_sent");

      expect(application.canPlanFollowUp).toBe(true);
    });

    it("is true when status is follow_up_sent", () => {
      const application = moveTo("follow_up_sent");

      expect(application.canPlanFollowUp).toBe(true);
    });

    const disallowedStatuses: ApplicationStatus[] = [
      "to_contact",
      "offer_open",
      "hr_interview",
      "technical_interview",
      "offer_received",
      "rejected",
      "withdrawn",
      "on_hold",
    ];

    for (const status of disallowedStatuses) {
      it(`is false when status is ${status}`, () => {
        const application = moveTo(status);

        expect(application.canPlanFollowUp).toBe(false);
      });
    }
  });

  describe("allowedNextStatuses", () => {
    for (const status of TERMINAL_STATUSES) {
      it(`returns an empty array for the terminal status ${status}`, () => {
        const application = moveTo(status);

        expect(application.allowedNextStatuses()).toEqual([]);
      });
    }

    it("returns the configured transitions for to_contact", () => {
      const application = JobApplication.create(createParams(), NOW);

      expect(application.allowedNextStatuses()).toEqual(["offer_open", "application_sent", "withdrawn"]);
    });

    it("returns only the status right before the pause for on_hold", () => {
      const application = moveTo("on_hold");

      expect(application.allowedNextStatuses()).toEqual(["hr_interview"]);
    });
  });

  describe("equals", () => {
    it("returns true for two applications with the same id", () => {
      const id = JobApplicationId.generate();

      const a = JobApplication.create(createParams({ id }), NOW);
      const b = JobApplication.create(createParams({ id }), NOW);

      expect(a.equals(b)).toBe(true);
    });

    it("returns false for two applications with different ids", () => {
      const a = JobApplication.create(createParams(), NOW);
      const b = JobApplication.create(createParams(), NOW);

      expect(a.equals(b)).toBe(false);
    });
  });

  describe("reconstitute", () => {
    it("rebuilds a JobApplication exposing exactly the given snapshot, without re-validating it", () => {
      const snapshot: JobApplicationSnapshot = {
        id: JobApplicationId.generate(),
        company: CompanyName.from("Acme Corp"),
        position: "Backend Engineer",
        status: "hr_interview",
        applicationDate: new Date("2026-06-01T00:00:00.000Z"),
        nextFollowUp: null,
        offerUrl: null,
        notes: "",
        history: [
          { previousStatus: "to_contact", newStatus: "application_sent", date: new Date("2026-06-01T00:00:00.000Z") },
          { previousStatus: "application_sent", newStatus: "hr_interview", date: new Date("2026-06-05T00:00:00.000Z") },
        ],
      };

      const application = JobApplication.reconstitute(snapshot);

      expect(application.status).toBe("hr_interview");
      expect(application.history).toEqual(snapshot.history);
    });

    it("keeps stored data that no longer meets the creation limits readable and movable", () => {
      const snapshot: JobApplicationSnapshot = {
        id: JobApplicationId.generate(),
        company: CompanyName.from("Acme Corp"),
        position: "a".repeat(201),
        status: "to_contact",
        applicationDate: null,
        nextFollowUp: null,
        offerUrl: "example.com/offer",
        notes: "a".repeat(5001),
        history: [],
      };

      const application = JobApplication.reconstitute(snapshot).changeStatus("offer_open", NOW);

      expect(application.position).toBe(snapshot.position);
      expect(application.offerUrl).toBe(snapshot.offerUrl);
      expect(application.notes).toBe(snapshot.notes);
    });
  });
});
