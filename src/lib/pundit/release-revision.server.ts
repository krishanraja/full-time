export function deployedRevision() {
  return process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "";
}

export function canRecordRevision(revision: string) {
  return (
    process.env.ENABLE_RELEASE_SNAPSHOT_WRITE === "true" &&
    /^[0-9a-f]{40}$/.test(revision) &&
    revision === deployedRevision()
  );
}
