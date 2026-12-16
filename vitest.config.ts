import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    testTimeout: 20000,
    // The pump-fun SDK's ESM build named-imports from CommonJS anchor; let Vite handle interop.
    server: { deps: { inline: [/@pump-fun\//] } },
  },
});
