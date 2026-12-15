import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: { environment: "node", testTimeout: 30_000, env: { CARD_PROVIDER: "mock", LITHIC_API_KEY: "", CUSTODY_PROVIDER: "mock" } },
});
