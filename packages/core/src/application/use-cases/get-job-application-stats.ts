import { computeJobApplicationStats, type JobApplicationStats } from "../../domain/job-application-stats";
import type { JobApplicationRepository } from "../ports/job-application-repository";

export class GetJobApplicationStatsUseCase {
  constructor(private readonly repository: JobApplicationRepository) {}

  async execute(): Promise<JobApplicationStats> {
    return computeJobApplicationStats(await this.repository.list());
  }
}
