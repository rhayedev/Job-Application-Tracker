import { describe, expect, it } from "vitest";
import { computeJobApplicationStats } from "../../domain/job-application-stats";
import { ChangeApplicationStatusUseCase } from "./change-application-status";
import { CreateJobApplicationUseCase } from "./create-job-application";
import { GetJobApplicationStatsUseCase } from "./get-job-application-stats";
import { FixedClock } from "./test-doubles/fixed-clock";
import { InMemoryJobApplicationRepository } from "./test-doubles/in-memory-job-application-repository";

const NOW = new Date("2026-07-02T10:00:00.000Z");

function setup() {
  const repository = new InMemoryJobApplicationRepository();
  const clock = new FixedClock(NOW);
  const createUseCase = new CreateJobApplicationUseCase(repository, clock);
  const changeStatusUseCase = new ChangeApplicationStatusUseCase(repository, clock);
  const useCase = new GetJobApplicationStatsUseCase(repository);
  return { repository, createUseCase, changeStatusUseCase, useCase };
}

describe("GetJobApplicationStatsUseCase", () => {
  it("lets a repository failure through instead of giving empty figures", async () => {
    const { repository, useCase } = setup();
    const failure = new Error("repository unavailable");
    repository.list = () => Promise.reject(failure);

    await expect(useCase.execute()).rejects.toBe(failure);
  });

  it("gives zero counts and no rate for an empty repository", async () => {
    const { useCase } = setup();

    expect(await useCase.execute()).toEqual({
      activeCount: 0,
      upcomingInterviewCount: 0,
      responseRatePercent: null,
    });
  });

  it("gives the figures of every stored application", async () => {
    const { repository, createUseCase, changeStatusUseCase, useCase } = setup();
    await createUseCase.execute({ company: "Acme Corp", position: "Backend Engineer" });
    const sent = await createUseCase.execute({ company: "Globex", position: "Frontend Engineer" });
    await changeStatusUseCase.execute(sent.id, "application_sent");
    const interview = await createUseCase.execute({ company: "Initech", position: "Fullstack Engineer" });
    await changeStatusUseCase.execute(interview.id, "application_sent");
    await changeStatusUseCase.execute(interview.id, "hr_interview");

    const stats = await useCase.execute();

    expect(stats).toEqual(computeJobApplicationStats(await repository.list()));
    // Written out too, so that the comparison above cannot hold on empty figures.
    expect(stats).toEqual({ activeCount: 3, upcomingInterviewCount: 1, responseRatePercent: 50 });
  });
});
