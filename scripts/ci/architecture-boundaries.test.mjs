// Garde-fou de la frontière hexagonale (CLAUDE.md § Frontière hexagonale) :
// un import interdit doit faire échouer `pnpm lint`, pas seulement la
// relecture. Même chose pour une route de l'API qui lirait une entrée sans la
// valider (CLAUDE.md § Sécurité). Lancé par `pnpm test:scripts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../..", import.meta.url));
const eslint = new ESLint({ cwd: root });
const BOUNDARY_RULES = new Set(["no-restricted-imports", "no-restricted-syntax"]);

const boundaryErrors = async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  const fatal = result.messages.find((message) => message.fatal);
  assert.equal(fatal, undefined, fatal?.message);
  return result.messages.filter(({ ruleId }) => BOUNDARY_RULES.has(ruleId));
};

const ANGULAR = "apps/web-angular/src/app/services/example.ts";
const CORE = "packages/core/src/domain/example.ts";
const API = "apps/api-nest/src/example/example.controller.ts";
const API_VALIDATION = "apps/api-nest/src/validation/validated-body.ts";
const param = (args) =>
  `import { Param } from "@nestjs/common"; export class X { get(@Param(${args}) id: string) { return id; } }`;

const forbidden = [
  [API, 'import { Body } from "@nestjs/common";'],
  [API, 'import { Get, Body as RequestBody } from "@nestjs/common";'],
  [API, 'import { Query } from "@nestjs/common";'],
  [API, 'import { Req } from "@nestjs/common";'],
  [API, 'import * as nest from "@nestjs/common";'],
  [API, 'export { Body } from "@nestjs/common";'],
  [API, 'import nest from "@nestjs/common";'],
  [API, 'import { Body } from "@nestjs/common/decorators";'],
  [API, 'export * from "@nestjs/common/decorators";'],
  [API, 'import { Param as P } from "@nestjs/common";'],
  [API, 'import { createParamDecorator } from "@nestjs/common";'],
  [API, param("")],
  [API, param("new ParseUUIDPipe()")],
  [ANGULAR, 'import { x } from "@job-tracker/core/domain/job-application";'],
  [ANGULAR, 'import type { X } from "@job-tracker/core/domain/job-application";'],
  [ANGULAR, 'export { x } from "@job-tracker/core";'],
  [ANGULAR, 'import { x } from "@job-tracker/infrastructure/services/clock.impl";'],
  [ANGULAR, 'import { x } from "../../../../../packages/core/src/domain/job-application";'],
  [ANGULAR, 'export const load = () => import("@job-tracker/core/domain/job-application");'],
  [ANGULAR, 'export type X = import("@job-tracker/core/domain/job-application").JobApplication;'],
  [ANGULAR, 'export type X = import("../../../../../../packages/core/src/domain/x").X;'],
  [ANGULAR, "export const load = () => import(`@job-tracker/core/domain/job-application`);"],
  [CORE, 'export type X = import("mongodb").ObjectId;'],
  ["apps/web-angular/src/app/example.spec.ts", 'import { x } from "@job-tracker/core";'],
  [ANGULAR, 'import type { X } from "../../../../../api-nest/src/job-applications/x.dto";'],
  [ANGULAR, 'import { x } from "../../../../../web-next/src/server/x";'],
  [ANGULAR, 'export type X = import("../../../../../../apps/api-nest/src/x").X;'],
  [ANGULAR, 'export const load = () => import("../../../../../web-next/src/server/x");'],
  [ANGULAR, 'import type { X } from "@job-tracker/api-nest/src/x";'],
  [ANGULAR, 'import { x } from "@job-tracker/web-next";'],
  [ANGULAR, 'export const load = () => import("@job-tracker/web-next/src/server/x");'],
  [ANGULAR, 'import { x } from "apps/api-nest/src/x";'],
  [CORE, 'import { x } from "../../../design-tokens/src/index";'],
  [CORE, 'import { x } from "../../../design-tokens";'],
  [CORE, 'import { x } from "../../../../node_modules/mongodb";'],
  [CORE, 'import { x } from "../../../infrastructure";'],
  ["packages/core/src/domain/example.test.ts", 'import { x } from "../../../infrastructure";'],
  [CORE, 'import { Injectable } from "@nestjs/common";'],
  [CORE, 'import { ObjectId } from "mongodb";'],
  [CORE, 'import { x } from "@job-tracker/infrastructure/services/clock.impl";'],
  [CORE, 'import { x } from "../../../infrastructure/src/services/clock.impl";'],
  [CORE, 'import { readFile } from "node:fs/promises";'],
  [CORE, 'export const load = () => import("next/headers");'],
  ["packages/core/src/domain/example.test.ts", 'import { Test } from "@nestjs/testing";'],
];

for (const [filePath, code] of forbidden) {
  test(`interdit dans ${filePath} : ${code}`, async () => {
    assert.notEqual((await boundaryErrors(filePath, code)).length, 0);
  });
}

const allowed = [
  [API, 'import { Get, Param } from "@nestjs/common";'],
  [API, 'import { ValidatedBody } from "../validation/validated-body";'],
  [API, param('"id"')],
  [API_VALIDATION, 'import { Body, ValidationPipe } from "@nestjs/common";'],
  [ANGULAR, 'import { Component } from "@angular/core";'],
  [ANGULAR, 'import { cssVariables } from "@job-tracker/design-tokens";'],
  [ANGULAR, 'export const load = () => import("./home/home");'],
  [CORE, 'import { CompanyName } from "./value-objects/company-name";'],
  [ANGULAR, 'export type X = import("./home/home").Home;'],
  [ANGULAR, 'import { x } from "./api-nest-status/api-nest-status";'],
  [CORE, 'import { x } from "./infrastructure-error";'],
  [CORE, 'import { randomUUID } from "node:crypto";'],
  ["packages/core/src/domain/example.test.ts", 'import { expect } from "vitest";'],
  ["packages/infrastructure/src/example.ts", 'import { x } from "@job-tracker/core/domain/job-application";'],
  ["apps/api-nest/src/example.ts", 'import { x } from "@job-tracker/core/domain/job-application";'],
  ["apps/web-next/src/server/example.ts", 'import { x } from "@job-tracker/infrastructure/services/clock.impl";'],
];

for (const [filePath, code] of allowed) {
  test(`permis dans ${filePath} : ${code}`, async () => {
    assert.deepEqual(await boundaryErrors(filePath, code), []);
  });
}
