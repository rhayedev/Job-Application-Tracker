import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

// Frontière hexagonale (CLAUDE.md § Frontière hexagonale), vérifiée par
// scripts/ci/architecture-boundaries.test.mjs. `no-restricted-imports` ne
// voit ni les `import()` dynamiques ni les `import("…").Type`, d'où la
// seconde règle.
const forbidImports = (regex, message) => {
  const forbiddenSource = `[source.value=/${regex.replaceAll("/", "\\/")}/]`;
  return {
    "no-restricted-imports": ["error", { patterns: [{ regex, message }] }],
    "no-restricted-syntax": [
      "error",
      { selector: `ImportExpression${forbiddenSource}`, message },
      { selector: `TSImportType${forbiddenSource}`, message },
      {
        selector: "ImportExpression[source.type!='Literal']",
        message: "Chemin d'import() en chaîne simple, sinon la frontière n'est pas vérifiable.",
      },
    ],
  };
};

const INNER_LAYERS = "^@job-tracker/(core|infrastructure)(/|$)|/packages/(core|infrastructure)(/|$)";
const OTHER_APPS = String.raw`(^@job-tracker/|^apps/|\.\./(apps/)?)(api-nest|web-next)(/|$)`;
const OUTSIDE_CORE_FOLDERS = "/(infrastructure|design-tokens|apps|node_modules)(/|$)";
// node:crypto : génération des identifiants, seul module Node admis.
const OUTSIDE_CORE = `^(?!node:crypto$)[^.]|${OUTSIDE_CORE_FOLDERS}`;
const OUTSIDE_CORE_EXCEPT_VITEST = `^(?!(node:crypto|vitest)$)[^.]|${OUTSIDE_CORE_FOLDERS}`;
const CORE_MESSAGE = "packages/core n'a aucune dépendance externe : passe par un port.";

// Chaque route déclare le format de ses entrées (docs § 10).
const VALIDATED_INPUT = "Déclare le DTO avec @ValidatedBody(Dto) (src/validation), pas l'entrée brute.";
const RAW_INPUT_NAMES = "/^(Body|Query|RawBody|Req|Request|createParamDecorator)$/";
const FROM_NEST = "[source.value='@nestjs/common']";
const RAW_INPUT_RULES = [
  {
    selector: `ImportDeclaration${FROM_NEST} > ImportSpecifier[imported.name=${RAW_INPUT_NAMES}]`,
    message: VALIDATED_INPUT,
  },
  {
    selector: `ExportNamedDeclaration${FROM_NEST} > ExportSpecifier[local.name=${RAW_INPUT_NAMES}]`,
    message: VALIDATED_INPUT,
  },
  { selector: `ImportDeclaration${FROM_NEST} > ImportNamespaceSpecifier`, message: VALIDATED_INPUT },
  { selector: `ImportDeclaration${FROM_NEST} > ImportDefaultSpecifier`, message: VALIDATED_INPUT },
  // Le point remplace la barre oblique, qui fermerait l'expression du sélecteur.
  { selector: "[source.value=/^@nestjs.common./]", message: 'Importe depuis "@nestjs/common" directement.' },
  {
    selector: `ImportDeclaration${FROM_NEST} > ImportSpecifier[imported.name='Param']:not([local.name='Param'])`,
    message: "Garde le nom Param : la règle sur le nom du paramètre en dépend.",
  },
  { selector: `ExportAllDeclaration${FROM_NEST}`, message: VALIDATED_INPUT },
  {
    selector: "Decorator > CallExpression[callee.name='Param']:not([arguments.0.type='Literal'])",
    message: 'Nomme le paramètre, @Param("id").',
  },
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/coverage/**",
      "**/.next/**",
      "**/.angular/**",
      "**/storybook-static/**",
      "**/*.tsbuildinfo",
      "**/playwright-report/**",
      "**/test-results/**",
      ".claude/worktrees/**",
    ],
  },
  // Racine explicite : chaque worktree de ticket (.claude/worktrees/) a ses
  // propres tsconfig, et typescript-eslint refuse de choisir entre deux.
  { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { sonarjs },
    rules: {
      "prefer-destructuring": "error",
      "prefer-object-spread": "error",
      "prefer-spread": "error",
      "@typescript-eslint/no-magic-numbers": [
        "error",
        {
          enforceConst: true,
          ignore: [0, 1, -1],
          ignoreArrayIndexes: true,
          ignoreEnums: true,
          ignoreReadonlyClassProperties: true,
        },
      ],
      "sonarjs/no-duplicate-string": "error",
    },
  },
  {
    files: ["**/*.test.ts", "**/*.spec.ts", "**/*.stories.tsx"],
    rules: {
      "@typescript-eslint/no-magic-numbers": "off",
      "sonarjs/no-duplicate-string": "off",
    },
  },
  {
    files: ["scripts/**/*.mjs"],
    rules: {
      "@typescript-eslint/no-magic-numbers": "off",
      "sonarjs/no-duplicate-string": "off",
    },
  },
  {
    files: ["apps/web-angular/**/*.ts"],
    rules: forbidImports(
      `${INNER_LAYERS}|${OTHER_APPS}`,
      "web-angular ne connaît que l'API HTTP d'api-nest, jamais le domaine, l'infrastructure ni le code d'une autre app.",
    ),
  },
  {
    files: ["packages/core/src/**/*.ts"],
    rules: forbidImports(OUTSIDE_CORE, CORE_MESSAGE),
  },
  {
    files: ["packages/core/src/**/*.test.ts"],
    rules: forbidImports(OUTSIDE_CORE_EXCEPT_VITEST, CORE_MESSAGE),
  },
  {
    files: ["apps/api-nest/src/**/*.ts"],
    ignores: ["apps/api-nest/src/validation/validated-body.ts"],
    rules: { "no-restricted-syntax": ["error", ...RAW_INPUT_RULES] },
  },
  eslintConfigPrettier,
);
