// Use in a protected operator terminal only. Inspect is the default.
import { listeningInbox, resolveRecordingHold } from "../src/lib/pundit/listening-inbox.server";

try {
  const args = process.argv.slice(2);
  const report =
    args.length <= 1 ? await listeningInbox(args[0]) : await resolveRecordingHold(args);
  console.log(JSON.stringify(report, null, 2));
  if (!["published", "awaiting_review"].includes(report.status)) process.exitCode = 2;
} catch {
  console.error(
    "Unable to confirm the listening handoff. Check the day, run, revision, permissions and original receipts.",
  );
  process.exitCode = 1;
}
