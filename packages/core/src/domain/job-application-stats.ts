import { APPLICATION_STATUSES, type JobApplication } from "./job-application";

export type JobApplicationStats = {
  activeCount: number;
  upcomingInterviewCount: number;
  responseRatePercent: number | null;
};

const KNOWN_STATUSES = new Set<string>(APPLICATION_STATUSES);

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

export function computeJobApplicationStats(applications: readonly JobApplication[]): JobApplicationStats {
  assertValid(applications);

  return { activeCount: 0, upcomingInterviewCount: 0, responseRatePercent: null };
}
