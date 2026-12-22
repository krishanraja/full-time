// No live URLs or credentials. Run explicitly against a disposable local database.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  test: { environment: "node", include: ["tests/*.local.ts"], testTimeout: 60_000 },
});
