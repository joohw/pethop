import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // The landing page uses plain <img> tags for static pet art and icons so
      // the Worker never needs an image-optimization binding for them.
      "@next/next/no-img-element": "off",
    },
  },
  globalIgnores([
    ".next/**",
    "dist/**",
    "build/**",
    ".wrangler/**",
    "out/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
