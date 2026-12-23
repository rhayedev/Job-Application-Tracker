import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PlanFollowUpDto } from "./plan-follow-up.dto";

describe("PlanFollowUpDto (invalid cases)", () => {
  it("rejects a missing date", async () => {
    const dto = plainToInstance(PlanFollowUpDto, {});

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === "date")).toBe(true);
  });

  it("rejects a date that is not a valid ISO 8601 string", async () => {
    const dto = plainToInstance(PlanFollowUpDto, { date: "not-a-date" });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === "date")).toBe(true);
  });

  it.each(["2027-02-30", "2027-04-31", "2027-02-29T10:00:00.000Z"])(
    "rejects %s, which does not exist in the calendar",
    async (date) => {
      const dto = plainToInstance(PlanFollowUpDto, { date });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === "date")).toBe(true);
    },
  );
});

describe("PlanFollowUpDto (valid cases)", () => {
  it.each(["2026-07-24", "2028-02-29", "2026-07-24T10:00:00.000Z"])("accepts %s", async (date) => {
    const dto = plainToInstance(PlanFollowUpDto, { date });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });
});
