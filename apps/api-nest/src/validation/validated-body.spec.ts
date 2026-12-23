import { Controller, Post, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Transform } from "class-transformer";
import { IsInt, IsString } from "class-validator";
import request from "supertest";
import { ValidatedBody } from "./validated-body";

class SampleDto {
  @IsString()
  label!: string;

  @IsInt()
  count!: number;
}

class FailingDto {
  @Transform(() => {
    throw new RangeError("Invalid array length");
  })
  label!: string;
}

const received = jest.fn();

@Controller("samples")
class SampleController {
  @Post()
  create(@ValidatedBody(SampleDto) dto: SampleDto): void {
    received(dto);
  }

  @Post("failing")
  createFailing(@ValidatedBody(FailingDto) dto: FailingDto): void {
    received(dto);
  }
}

describe("ValidatedBody", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [SampleController] }).compile();
    app = module.createNestApplication();
    // On the loopback address itself: a port free on all addresses may be held there by another program.
    await app.listen(0, "127.0.0.1");
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => received.mockClear());

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["an empty body", {}],
    ["a wrong type", { label: "a", count: "1" }],
    ["an unknown field", { label: "a", count: 1, unknown: true }],
    ["an empty array", []],
    ["an array of valid objects", [{ label: "a", count: 1 }]],
  ])("refuses %s with 400 without reaching the handler", async (_label, body) => {
    await request(app.getHttpServer()).post("/samples").send(body).expect(400);

    expect(received).not.toHaveBeenCalled();
  });

  it.each([
    ["objects", `{"label":${'{"a":'.repeat(5_000)}1${"}".repeat(5_000)},"count":1}`],
    ["arrays", `{"label":${"[".repeat(40_000)}${"]".repeat(40_000)},"count":1}`],
  ])("refuses deeply nested %s with 400, like any other invalid body", async (_label, body) => {
    const response = await request(app.getHttpServer())
      .post("/samples")
      .set("content-type", "application/json")
      .send(body)
      .expect(400);

    expect(response.body.message).toEqual(["body is nested too deeply"]);
    expect(received).not.toHaveBeenCalled();
  });

  it("does not report any other failure as a client error", async () => {
    jest.spyOn(process.stderr, "write").mockReturnValue(true);

    await request(app.getHttpServer()).post("/samples/failing").send({ label: "a" }).expect(500);
  });

  it("hands the handler an instance of the declared DTO", async () => {
    await request(app.getHttpServer()).post("/samples").send({ label: "a", count: 1 }).expect(201);

    expect(received).toHaveBeenCalledWith(expect.any(SampleDto));
  });
});
