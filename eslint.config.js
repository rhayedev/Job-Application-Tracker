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
  eslintConfigPrettier,
);
