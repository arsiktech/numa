/**
 * Master switch for copying Numa Shared household balances into this space.
 * OFF unless the Convex deployment sets NUMA_SHARED_SYNC_ENABLED=1.
 * The Shared key still lives on the link row; this flag only decides whether
 * Pro is allowed to connect, read, or apply a reading.
 */
export function sharedSyncEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NUMA_SHARED_SYNC_ENABLED === "1";
}
