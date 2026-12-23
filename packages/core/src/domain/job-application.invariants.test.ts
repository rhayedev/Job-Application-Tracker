/**
 * Property tests of the input rules of a job application, written from the invariants and the public signatures only.
 * Inputs come from a seeded generator: a failure prints the seed, the case number and the input.
 */
import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES, JobApplication, type ApplicationStatus } from "./job-application";
import { CompanyName } from "./value-objects/company-name";
import { JobApplicationId } from "./value-objects/job-application-id";

const SEED = 20261223;
const RUNS = 60;
const MAX_COMPANY = 200;
const MAX_POSITION = 200;
const MAX_NOTES = 5_000;
const MAX_LINK = 2_048;
const NOW = new Date("2026-03-01T10:00:00.000Z");
const ID = "3f2b8c1a-9d4e-4a7b-8c2f-1e5d6a7b8c9d";
const LINK_PREFIX = "https://example.test/";
const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789éàçÉ-_.";

type Random = () => number;
type CreateParams = Parameters<typeof JobApplication.create>[0];
type Snapshot = Parameters<typeof JobApplication.reconstitute>[0];

/** Mulberry32. */
function randomSource(seed: number): Random {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function integer(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function pick<T>(random: Random, values: readonly T[]): T {
  return values[integer(random, 0, values.length - 1)] as T;
}

/** No leading nor trailing space, so that trimming never changes the length. */
function text(random: Random, length: number): string {
  return Array.from({ length }, () => pick(random, [...ALPHABET])).join("");
}

function link(random: Random, length: number): string {
  return LINK_PREFIX + text(random, length - LINK_PREFIX.length);
}

function sample<T>(generate: (random: Random) => T, count = RUNS): T[] {
  const random = randomSource(SEED);

  return Array.from({ length: count }, () => generate(random));
}

function describeValue(value: unknown): string {
  if (typeof value === "string") {
    const shown = value.length > 80 ? `${value.slice(0, 80)}…` : value;

    return `${JSON.stringify(shown)} (length ${value.length})`;
  }
  if (value instanceof Date) {
    return `Date(${value.getTime()})`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(describeValue).join(", ")}]`;
  }
  if (typeof value === "function") {
    return "[function]";
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).map(([key, entry]) => `${key}: ${describeValue(entry)}`);

    return `{${entries.join(", ")}}`;
  }

  return `${typeof value} ${String(value)}`;
}

function expectForAll<T>(values: readonly T[], property: (value: T) => void): void {
  const failures = values.flatMap((value, index) => {
    try {
      property(value);

      return [];
    } catch (error) {
      return [`seed ${SEED}, case ${index}, input ${describeValue(value)}: ${(error as Error).message}`];
    }
  });

  expect(failures.slice(0, 8), `${failures.length} failing case(s) out of ${values.length}`).toEqual([]);
}

function thrownBy(operation: () => unknown): unknown {
  try {
    operation();
  } catch (error) {
    return error;
  }

  throw new Error("accepted, a refusal was expected");
}

/** A refusal is a deliberate error, never a crash of the runtime. */
function refusal(operation: () => unknown): Error {
  const error = thrownBy(operation);
  if (!(error instanceof Error) || error instanceof TypeError || error instanceof RangeError) {
    throw new Error(`crashed instead of refusing: ${String(error)}`);
  }

  return error;
}

function expectInvalid(operation: () => unknown): void {
  const { message } = refusal(operation);
  if (!message.startsWith("Invalid")) {
    throw new Error(`message does not start with "Invalid": ${message}`);
  }
}

function createWith(overrides: Record<string, unknown> = {}, now: unknown = NOW): JobApplication {
  const params = {
    id: JobApplicationId.from(ID),
    company: CompanyName.from("Acme"),
    position: "Developer",
    ...overrides,
  };

  return JobApplication.create(params as unknown as CreateParams, now as Date);
}

function snapshotWith(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    id: JobApplicationId.from(ID),
    company: CompanyName.from("Acme"),
    position: "Developer",
    status: "to_contact",
    applicationDate: null,
    nextFollowUp: null,
    offerUrl: null,
    notes: "",
    history: [],
    ...overrides,
  };
}

function sentApplication(overrides: Record<string, unknown> = {}): JobApplication {
  return createWith(overrides).changeStatus("application_sent", NOW);
}

/** Everything a caller can observe of an application. */
function observe(application: JobApplication): string {
  return JSON.stringify({
    id: application.id.toString(),
    company: application.company.toString(),
    position: application.position,
    status: application.status,
    applicationDate: application.applicationDate?.getTime() ?? null,
    nextFollowUp: application.nextFollowUp?.getTime() ?? null,
    offerUrl: application.offerUrl,
    notes: application.notes,
    history: application.history.map((change) => [change.previousStatus, change.newStatus, change.date.getTime()]),
  });
}

const NON_TEXTUAL: unknown[] = [
  0,
  1,
  -1,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.MAX_SAFE_INTEGER,
  true,
  false,
  10n,
  Symbol("value"),
  [],
  ["Acme"],
  {},
  { $gt: "" },
  { length: 0 },
  { length: 1 },
  { toString: () => "Acme" },
  { trim: () => "Acme", length: 4 },
  Object.create(null),
  () => "Acme",
  new Date(0),
  new Set(["Acme"]),
];

function nonTextual(random: Random, depth = 0): unknown {
  const leaf = () => (random() < 0.5 ? integer(random, -1_000_000, 1_000_000) : random() < 0.5);
  if (depth > 2) {
    return leaf();
  }
  const child = () => (random() < 0.5 ? text(random, integer(random, 0, 8)) : nonTextual(random, depth + 1));

  return pick(random, [
    leaf,
    () => Array.from({ length: integer(random, 0, 3) }, child),
    () => ({ [text(random, integer(random, 1, 6))]: child() }),
  ])();
}

const NON_TEXTUAL_VALUES = [...NON_TEXTUAL, ...sample((random) => nonTextual(random))];

describe("(a) a value that is not text is refused as invalid, never with a TypeError", () => {
  it("for the company", () => {
    expectForAll([...NON_TEXTUAL_VALUES, null, undefined], (value) =>
      expectInvalid(() => CompanyName.from(value as string)),
    );
  });

  it("for the position", () => {
    expectForAll([...NON_TEXTUAL_VALUES, null, undefined], (value) =>
      expectInvalid(() => createWith({ position: value })),
    );
  });

  it.each(["notes", "offerUrl"])("for %s", (field) => {
    expectForAll(NON_TEXTUAL_VALUES, (value) => expectInvalid(() => createWith({ [field]: value })));
  });

  it.each(["notes", "offerUrl"])("but null and undefined are allowed for %s", (field) => {
    expectForAll([null, undefined], (value) => {
      createWith({ [field]: value });
    });
  });

  it("gives empty notes and no link when they are null or absent", () => {
    expectForAll([null, undefined], (value) => {
      const application = createWith({ notes: value, offerUrl: value });
      expect([application.notes, application.offerUrl]).toEqual(["", null]);
    });
  });
});

const BOUNDED_FIELDS = [
  {
    field: "company",
    max: MAX_COMPANY,
    min: 1,
    make: text,
    read: (value: string) => CompanyName.from(value).toString(),
  },
  {
    field: "position",
    max: MAX_POSITION,
    min: 1,
    make: text,
    read: (value: string) => createWith({ position: value }).position,
  },
  { field: "notes", max: MAX_NOTES, min: 0, make: text, read: (value: string) => createWith({ notes: value }).notes },
  {
    field: "offerUrl",
    max: MAX_LINK,
    min: LINK_PREFIX.length + 1,
    make: link,
    read: (value: string) => createWith({ offerUrl: value }).offerUrl,
  },
];

describe.each(BOUNDED_FIELDS)("(b) $field is at most $max characters", ({ max, min, make, read }) => {
  it("keeps every value up to the bound, the bound included", () => {
    const random = randomSource(SEED);
    const lengths = [min, min + 1, max - 1, max, ...sample((source) => integer(source, min, max), 20)];

    expectForAll(
      lengths.map((length) => make(random, length)),
      (value) => expect(read(value)).toBe(value),
    );
  });

  it("refuses every value over the bound", () => {
    const random = randomSource(SEED);
    const lengths = [max + 1, max + 2, max * 2, 100_000, ...sample((source) => integer(source, max + 1, max * 3), 20)];

    expectForAll(
      lengths.map((length) => make(random, length)),
      (value) => expectInvalid(() => read(value)),
    );
  });
});

const FORBIDDEN_LINKS = [
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  " javascript:alert(1)",
  "\tjavascript:alert(1)",
  "java\nscript:alert(1)",
  "javascript://https://example.test",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "ftp://example.test",
  "ws://example.test",
  "mailto:jobs@example.test",
  "httpx://example.test",
  "xhttp://example.test",
  "http:example.test",
  "https:/example.test",
  "http//example.test",
  "https ://example.test",
  "//example.test",
  "/offers/1",
  "example.test",
  "www.example.test",
];

function mixedCase(random: Random, value: string): string {
  return [...value].map((letter) => (random() < 0.5 ? letter.toUpperCase() : letter.toLowerCase())).join("");
}

describe("(c) an accepted link is null or starts with http:// or https://", () => {
  it("refuses every other scheme, in any case", () => {
    const random = randomSource(SEED);
    const schemes = ["javascript", "data", "ftp", "file", "mailto", "tel", "ssh", "blob", "chrome", "intent"];
    const generated = sample((source) => `${mixedCase(source, pick(source, schemes))}://${text(source, 8)}`);

    expectForAll([...FORBIDDEN_LINKS, ...generated, mixedCase(random, "javascript:alert(1)")], (value) =>
      expectInvalid(() => createWith({ offerUrl: value })),
    );
  });

  it("accepts http and https whatever their case", () => {
    const links = sample(
      (random) => `${mixedCase(random, pick(random, ["http", "https"]))}://example.test/${text(random, 6)}`,
    );

    expectForAll(["http://example.test", "HTTPS://EXAMPLE.TEST", ...links], (value) =>
      expect(createWith({ offerUrl: value }).offerUrl).toBe(value),
    );
  });

  it("never stores anything else, whatever the input", () => {
    const fragments = ["http", "https", "HTTP", "javascript", ":", "/", "//", " ", "\n", "\t", "@", ".", "a", "%"];
    const generated = sample(
      (random) => Array.from({ length: integer(random, 0, 8) }, () => pick(random, fragments)).join(""),
      500,
    );

    expectForAll(["", " ", " https://example.test", "https://", ...generated], (value) => {
      let stored: string | null;
      try {
        stored = createWith({ offerUrl: value }).offerUrl;
      } catch {
        expectInvalid(() => createWith({ offerUrl: value }));

        return;
      }
      if (stored !== null) {
        expect(stored).toMatch(/^https?:\/\//i);
      }
    });
  });
});

const INVALID_DATES: Date[] = [
  new Date(Number.NaN),
  new Date(""),
  new Date("not a date"),
  new Date("2026-13-01"),
  new Date(Number.POSITIVE_INFINITY),
  new Date(8.64e15 + 1),
  new Date(-8.64e15 - 1),
  ...sample((random) => new Date(`x${text(random, integer(random, 0, 12))}`), 10),
];

const NOT_DATES: unknown[] = ["2026-01-01", "", 0, 1, Number.NaN, true, {}, [], { getTime: () => 0 }];

const DATED_OPERATIONS: [string, (date: Date) => unknown][] = [
  ["the application date at creation", (date) => createWith({ applicationDate: date })],
  ["the creation instant", (date) => createWith({}, date)],
  ["the instant of a status change", (date) => createWith().changeStatus("application_sent", date)],
  ["the follow-up date", (date) => sentApplication().planFollowUp(date)],
];

describe("(d) an invalid date is always refused", () => {
  it.each(DATED_OPERATIONS)("as %s", (_label, operation) => {
    expectForAll(INVALID_DATES, (date) => {
      refusal(() => operation(date));
    });
  });

  it.each(DATED_OPERATIONS)("and so is a value that is not a Date, as %s", (_label, operation) => {
    expectForAll(NOT_DATES, (value) => {
      refusal(() => operation(value as Date));
    });
  });

  it("on every status change allowed from every status", () => {
    // A status such as on_hold needs the change that led to it.
    const inStatus = (status: ApplicationStatus) =>
      JobApplication.reconstitute(
        snapshotWith({ status, history: [{ previousStatus: "application_sent", newStatus: status, date: NOW }] }),
      );
    const changes = APPLICATION_STATUSES.flatMap((status) =>
      inStatus(status)
        .allowedNextStatuses()
        .map((next) => ({ status, next })),
    );

    expect(changes.length).toBeGreaterThan(0);
    expectForAll(changes, ({ status, next }) => {
      const application = inStatus(status);
      refusal(() => application.changeStatus(next, new Date(Number.NaN)));
    });
  });

  // Unlike every operation above, reading back is tolerant by design: the rules apply to what comes in,
  // and a record stored before them must stay readable.
  it.each(["applicationDate", "nextFollowUp"] as const)("except when reconstituting %s, kept as stored", (field) => {
    const application = JobApplication.reconstitute(snapshotWith({ [field]: new Date(Number.NaN) }));

    expect(application[field]?.getTime()).toBeNaN();
    expect(application.position).toBe("Developer");
  });
});

describe("(d) counter-examples found", () => {
  it("refuses to send an application at an Invalid Date (seed 20261223, case 1)", () => {
    refusal(() => createWith().changeStatus("application_sent", new Date(Number.NaN)));
  });

  it("refuses to send an application at an instant given as a string", () => {
    refusal(() => createWith().changeStatus("application_sent", "2026-01-01" as unknown as Date));
  });

  it("refuses to create at an Invalid Date instant (seed 20261223, case 0)", () => {
    refusal(() => createWith({}, new Date(Number.NaN)));
  });

  it("refuses to create at an instant given as a string", () => {
    refusal(() => createWith({}, "2026-01-01"));
  });
});

describe("(e) no error message contains the notes", () => {
  const SENTINEL = "PRIVATE-NOTE";

  function expectSilentAboutNotes(operation: () => unknown): void {
    const error = thrownBy(operation) as Error;
    const exposed = `${error.message} ${String(error.cause ?? "")} ${JSON.stringify(error)}`;
    if (exposed.includes(SENTINEL)) {
      throw new Error(`the error exposes the notes: ${exposed.slice(0, 200)}`);
    }
  }

  const refusedOperations: [string, (notes: string) => unknown][] = [
    ["notes over the bound", (notes) => createWith({ notes: notes + "a".repeat(MAX_NOTES) })],
    ["notes in an object", (notes) => createWith({ notes: { content: notes } })],
    ["notes in an array", (notes) => createWith({ notes: [notes] })],
    ["notes behind toString", (notes) => createWith({ notes: { toString: () => notes } })],
    ["a position over the bound", (notes) => createWith({ notes, position: "a".repeat(MAX_POSITION + 1) })],
    ["a position that is not text", (notes) => createWith({ notes, position: 1 })],
    ["a forbidden link", (notes) => createWith({ notes, offerUrl: "javascript:alert(1)" })],
    ["a link over the bound", (notes) => createWith({ notes, offerUrl: LINK_PREFIX + "a".repeat(MAX_LINK) })],
    ["an invalid application date", (notes) => createWith({ notes, applicationDate: new Date(Number.NaN) })],
    [
      "a transition that is not allowed",
      (notes) => {
        const application = createWith({ notes });
        const forbidden = APPLICATION_STATUSES.find((status) => !application.allowedNextStatuses().includes(status));

        return application.changeStatus(forbidden as ApplicationStatus, NOW);
      },
    ],
    ["a transition to the current status", (notes) => sentApplication({ notes }).changeStatus("application_sent", NOW)],
    ["a follow-up before the application is sent", (notes) => createWith({ notes }).planFollowUp(NOW)],
    ["an invalid follow-up date", (notes) => sentApplication({ notes }).planFollowUp(new Date(""))],
  ];

  it.each(refusedOperations)("when refusing %s", (_label, operation) => {
    const notes = sample((random) => `${SENTINEL} ${text(random, integer(random, 0, 40))}`, 10);

    expectForAll(notes, (value) => expectSilentAboutNotes(() => operation(value)));
  });
});

describe("(f) reconstitute accepts stored values over the input bounds", () => {
  it("keeps notes, position and link as they were stored", () => {
    const stored = sample((random) => ({
      notes: text(random, integer(random, MAX_NOTES + 1, MAX_NOTES * 2)),
      position: text(random, integer(random, MAX_POSITION + 1, MAX_POSITION * 3)),
      offerUrl: link(random, integer(random, MAX_LINK + 1, MAX_LINK * 2)),
    }));

    expectForAll(stored, ({ notes, position, offerUrl }) => {
      const application = JobApplication.reconstitute(snapshotWith({ notes, position, offerUrl }));
      expect([application.notes, application.position, application.offerUrl]).toEqual([notes, position, offerUrl]);
    });
  });
});

describe("(g) an application is immutable", () => {
  const STEPS = 25;

  function randomDate(random: Random): Date {
    return random() < 0.2 ? new Date(Number.NaN) : new Date(integer(random, 0, 2_000_000_000_000));
  }

  function randomOperation(random: Random, application: JobApplication): () => JobApplication {
    const date = randomDate(random);
    if (random() < 0.3) {
      return () => application.planFollowUp(date);
    }
    const allowed = application.allowedNextStatuses();
    const status =
      allowed.length > 0 && random() < 0.7
        ? pick(random, allowed)
        : pick(random, [...APPLICATION_STATUSES, "unknown" as ApplicationStatus]);

    return () => application.changeStatus(status, date);
  }

  it("keeps every instance unchanged through random accepted and refused operations", () => {
    let accepted = 0;
    let refused = 0;
    let followUps = 0;

    expectForAll(
      sample((random) => integer(random, 1, 1_000_000_000)),
      (walkSeed) => {
        const random = randomSource(walkSeed);
        let current = createWith({ notes: "note", offerUrl: LINK_PREFIX });
        const seen = [{ application: current, before: observe(current) }];

        for (let step = 0; step < STEPS; step += 1) {
          const operation = randomOperation(random, current);
          try {
            current = operation();
            accepted += 1;
            followUps += current.nextFollowUp === null ? 0 : 1;
            seen.push({ application: current, before: observe(current) });
          } catch {
            refused += 1;
          }
          for (const { application, before } of seen) {
            expect(observe(application)).toBe(before);
          }
        }
      },
    );

    // Guards against a vacuous walk.
    expect(Math.min(accepted, refused, followUps)).toBeGreaterThan(0);
  });

  // The Date objects given or read back, and the entries of `history`, are shared with the caller. That predates
  // these rules and is out of their scope: only the operations and the list itself are covered here.
  it("is not changed by mutating the history list read back", () => {
    const application = sentApplication();
    const before = observe(application);

    application.history.splice(0);

    expect(observe(application)).toBe(before);
  });
});
