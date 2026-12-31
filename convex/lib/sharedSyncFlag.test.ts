import { describe, expect, it } from "vitest";
import { sharedSyncEnabled } from "./sharedSyncFlag";

describe("Numa Shared sync flag", () => {
  it("stays off unless the deployment sets the flag to 1", () => {
    expect(sharedSyncEnabled({})).toBe(false);
    expect(sharedSyncEnabled({ NUMA_SHARED_SYNC_ENABLED: undefined })).toBe(false);
    expect(sharedSyncEnabled({ NUMA_SHARED_SYNC_ENABLED: "" })).toBe(false);
    expect(sharedSyncEnabled({ NUMA_SHARED_SYNC_ENABLED: "0" })).toBe(false);
    expect(sharedSyncEnabled({ NUMA_SHARED_SYNC_ENABLED: "true" })).toBe(false);
    expect(sharedSyncEnabled({ NUMA_SHARED_SYNC_ENABLED: "1" })).toBe(true);
  });
});
