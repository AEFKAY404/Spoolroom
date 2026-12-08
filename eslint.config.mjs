import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Private artwork workspace: the mascot package's own build tools, not app code.
    "design/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Third-party and generated files, never project code: the locally fetched slicing engine,
    // corresponding-source bundles and validation output, and test reports.
    "public/engines/**",
    "engine/dist/**",
    "dist/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
