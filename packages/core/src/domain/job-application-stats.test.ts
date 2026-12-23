import { describe, expect, it } from "vitest";
import { JobApplication, type ApplicationStatus } from "./job-application";
import { computeJobApplicationStats } from "./job-application-stats";
import { CompanyName } from "./value-objects/company-name";
import { JobApplicationId } from "./value-objects/job-application-id";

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
});
