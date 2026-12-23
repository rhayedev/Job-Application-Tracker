import { types } from "node:util";
import { BadRequestException, Body, ValidationPipe, type ArgumentMetadata, type Type } from "@nestjs/common";

const STACK_OVERFLOW_MESSAGE = "Maximum call stack size exceeded";

/** Only this one: any other RangeError is a defect of ours, not of the body. */
function isStackOverflow(error: unknown): boolean {
  return types.isNativeError(error) && error.message === STACK_OVERFLOW_MESSAGE;
}

/** The JSON parser accepts any depth, but the validation walks the body recursively. */
class BodyValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    try {
      return await super.transform(value, metadata);
    } catch (error) {
      if (isStackOverflow(error)) {
        throw new BadRequestException(["body is nested too deeply"]);
      }
      throw error;
    }
  }
}

/** The JSON body of a route, validated against the given DTO: every route states its input format. */
export function ValidatedBody(dto: Type<object>): ParameterDecorator {
  return Body(
    new BodyValidationPipe({ expectedType: dto, whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
}
