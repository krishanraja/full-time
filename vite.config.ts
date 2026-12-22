// @lovable.dev/vite-tanstack-config already includes the following. Do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { workflow } from "workflow/vite";

const workflowPlugins = workflow({ dirs: ["src/workflows"], runtime: "nodejs24.x" }).map(
  (plugin) => ({ ...plugin, enforce: "pre" as const }),
);

// The Lovable wrapper types only a few Nitro keys but spreads the whole object
// into the Nitro plugin, so the extra production options are typed as an
// opaque object here.
const nitroProductionOptions = {
  // Variant production (TTS, transcription, mastering, share card) runs in the
  // server function via /api/internal/produce-variant and needs the full budget.
  // The ffmpeg binary itself is copied in by scripts/copy-ffmpeg-static.mjs.
  vercel: { functions: { maxDuration: 800 } },
} as object;

// Keep the query hooks with their observer in the initial browser imports.
// Otherwise Today discovers the observer after the main scripts have loaded,
// adding another round trip before a first tap. Leave the server graph alone.
const queryChunk = {
  name: "query",
  test: /[\\/]@tanstack[\\/](?:react-query|query-core)[\\/]/,
  includeDependenciesRecursively: false,
};

// Keep common browser modules with their dependencies. Splitting each
// small shared import into its own file made Today wait for 25 scripts.
const sharedChunk = { name: "shared", minShareCount: 3 };

export default defineConfig({
  // Lovable appends custom plugins after its internal TanStack/Nitro plugins.
  // Workflow directives must transform first or the build silently registers
  // zero workflows, so mark all three integration plugins as pre.
  plugins: workflowPlugins,
  vite: {
    server: { allowedHosts: [".vercel.run"] },
    environments: {
      client: {
        build: {
          rolldownOptions: { output: { codeSplitting: { groups: [queryChunk, sharedChunk] } } },
        },
      },
    },
    // The package is optional because it has no Windows ARM64 binary. Keep it
    // external so Linux production installs can supply it while unsupported
    // runtimes fail closed through FFMPEG_PATH validation.
    ssr: { external: ["ffmpeg-static"] },
    build: { rolldownOptions: { external: ["ffmpeg-static"] } },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  // Force-enable the Nitro deploy build outside the Lovable environment and target Vercel,
  // otherwise the wrapper skips the server bundle and the deployment 404s on SSR routes.
  nitro: { preset: "vercel", ...nitroProductionOptions },
});
