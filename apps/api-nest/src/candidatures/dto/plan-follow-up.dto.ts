import { ApiProperty } from "@nestjs/swagger";
import { IsDateString, Matches } from "class-validator";

const STARTS_WITH_FULL_DATE = /^\d{4}-\d{2}-\d{2}/;

export class PlanFollowUpDto {
  @ApiProperty({ example: "2026-07-24" })
  // Without `strict`, February 30th is accepted and silently becomes March 2nd.
  @IsDateString({ strict: true })
  // ISO 8601 also allows "2027-02" or "2027", which would silently become the first day of the period.
  @Matches(STARTS_WITH_FULL_DATE, { message: "$property must start with a full date (YYYY-MM-DD)" })
  date!: string;
}
