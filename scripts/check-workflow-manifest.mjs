import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "../vercel.ts";

const manifestPath = path.join(
  process.cwd(),
  ".vercel",
  "output",
  "functions",
  ".well-known",
  "workflow",
  "v1",
  "manifest.json",
);

const expectedSteps = [
  "claimEditorialRunStep",
  "completeRunStep",
  "confirmRecordingStep",
  "finalizeProducedDropStep",
  "generatePunditStep",
  "persistEditorialStep",
  "prepareEditorialStep",
  "producePunditStep",
  "queueListeningReviewStep",
  "quarantineEditorialDropStep",
  "selectFeatureMatchStep",
];

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, "utf8"));
} catch (error) {
  throw new Error(`Workflow manifest is missing or invalid at ${manifestPath}.`, {
    cause: error,
  });
}

const workflow = manifest.workflows?.["src/workflows/daily-pundit.ts"]?.dailyPunditWorkflow;
const steps = manifest.steps?.["src/workflows/daily-pundit.steps.ts"] ?? {};
const missingSteps = expectedSteps.filter((step) => !steps[step]);

if (!workflow) {
  throw new Error("Production build did not register dailyPunditWorkflow.");
}

if (missingSteps.length > 0) {
  throw new Error(`Production build omitted workflow steps: ${missingSteps.join(", ")}.`);
}

console.log(`Workflow manifest verified: 1 workflow, ${expectedSteps.length} application steps.`);

// A workflow can exist in the manifest even when nothing can run it.
// Check the deployment inputs and emitted functions before any release.
async function readFunction(directory) {
  const settings = JSON.parse(await readFile(path.join(directory, ".vc-config.json"), "utf8"));
  if (settings.runtime !== "nodejs24.x") throw Error(`Unexpected runtime in ${directory}`);
  await access(path.join(directory, settings.handler));
  return settings;
}

for (const [kind, topic] of [
  ["flow", "__wkf_workflow_*"],
  ["step", "__wkf_step_*"],
]) {
  const settings = await readFunction(path.join(path.dirname(manifestPath), `${kind}.func`));
  const trigger = settings.experimentalTriggers?.some(
    (item) => item.type?.startsWith("queue/") && item.topic === topic,
  );
  if (!trigger || settings.maxDuration !== "max")
    throw Error(`Check the ${kind} function's queue trigger and execution time.`);
}

const server = path.resolve(".vercel/output/functions/__server.func");
const settings = await readFunction(server);
if (!Number.isFinite(settings.maxDuration) || settings.maxDuration < 800)
  throw Error("The built intake and recording server needs its 800 second budget.");

const schedules = [
  ["/api/public/cron/ingest", "15 0 * * *"],
  ["/api/internal/daily-rehearsal", "45 4 * * *"],
  ["/api/internal/predictions-register", "30 6,16 * * *"],
];
if (config.crons?.length !== schedules.length) throw Error("Unexpected number of scheduled jobs.");
for (const [path, schedule] of schedules) {
  if (!config.crons.some((job) => job.path === path && job.schedule === schedule))
    throw Error(`Expected ${path} at ${schedule} UTC in vercel.ts.`);
}

// This check runs in its own Node process. Exercise the built GET routes
// in memory, without a cron credential or access to a provider through fetch.
for (const key of Object.keys(process.env)) {
  if (!/^(PATH|SYSTEMROOT|TEMP|TMP|TMPDIR|LANG)$/i.test(key)) delete process.env[key];
}
process.env.NODE_ENV = "production";
process.env.WORKFLOW_DISABLE_TELEMETRY = "1";
process.env.DO_NOT_TRACK = "1";
process.env.VERCEL_TELEMETRY_DISABLED = "1";
let outgoing = 0;
globalThis.fetch = async () => {
  outgoing++;
  throw Error("Unexpected request during scheduled route check.");
};
const app = (await import(pathToFileURL(path.join(server, settings.handler)).href)).default;
for (const [route] of schedules) {
  const response = await app.fetch(new Request(`https://example.invalid${route}`), {});
  await response.body?.cancel();
  if (response.status !== 401 || outgoing)
    throw Error(`Expected ${route} to refuse a credential-free GET before doing any work.`);
}
console.log("Verified three schedule declarations, built GET handlers and both queue triggers.");
