import { APPLICATION_STATUSES, type ApplicationStatus, type JobApplication } from "./job-application";

export type JobApplicationStats = {
  activeCount: number;
  upcomingInterviewCount: number;
  responseRatePercent: number | null;
};

const KNOWN_STATUSES = new Set<string>(APPLICATION_STATUSES);
const NOT_ACTIVE: readonly ApplicationStatus[] = ["rejected", "withdrawn", "offer_received"];
const INTERVIEWS: readonly ApplicationStatus[] = ["hr_interview", "technical_interview"];
const NOT_SENT_YET: readonly ApplicationStatus[] = ["to_contact", "offer_open"];
const NOT_ANSWERED_YET: readonly ApplicationStatus[] = [...NOT_SENT_YET, "application_sent"];
const PERCENT = 100;

function assertValid(applications: readonly JobApplication[]): void {
  const seenIds = new Set<string>();

  for (const application of applications) {
    if (!KNOWN_STATUSES.has(application.status)) {
      throw new Error(`Invalid JobApplication: unrecognized status ${application.status}`);
    }

    const id = application.id.toString();
    if (seenIds.has(id)) {
      throw new Error(`Invalid JobApplication list: duplicate id ${id}`);
    }
    seenIds.add(id);
  }
}

function countIn(applications: readonly JobApplication[], statuses: readonly ApplicationStatus[]): number {
  return applications.filter(({ status }) => statuses.includes(status)).length;
}

export function computeJobApplicationStats(applications: readonly JobApplication[]): JobApplicationStats {
  assertValid(applications);

  const total = applications.length;
  const sentCount = total - countIn(applications, NOT_SENT_YET);
  const answeredCount = total - countIn(applications, NOT_ANSWERED_YET);

  return {
    activeCount: total - countIn(applications, NOT_ACTIVE),
    upcomingInterviewCount: countIn(applications, INTERVIEWS),
    responseRatePercent: sentCount === 0 ? null : Math.round((answeredCount / sentCount) * PERCENT),
  };
}
