import { describe, expect, it } from "vitest";
import { emptyBackend, missingField, reportSummary, type SyncReport } from "./sync";

const report = (patch: Partial<SyncReport>): SyncReport => ({
  at: "2026-11-25T08:40:00Z",
  uploaded: [],
  downloaded: [],
  merged: [],
  trashed: [],
  conflicts: [],
  notes: [],
  errors: [],
  devices: 2,
  ...patch,
});

describe("sync setup form", () => {
  it("asks for what each backend needs", () => {
    expect(missingField(emptyBackend("folder"), "")).toBe("Choose a folder");
    expect(missingField({ kind: "folder", path: "~/Dropbox/Slate" }, "")).toBeNull();
    expect(missingField({ kind: "webdav", url: "cloud.example.com", username: "me" }, "pw")).toBe("Enter the WebDAV URL");
    expect(missingField({ kind: "webdav", url: "https://cloud.example.com/dav/", username: "me" }, "")).toBe("Enter the password");
    const s3 = emptyBackend("s3");
    expect(missingField(s3, "")).toBe("Enter the bucket");
    expect(missingField({ ...s3, bucket: "b", access_key_id: "AK" } as typeof s3, "SK")).toBeNull();
    expect(missingField(emptyBackend("git"), "")).toBe("Enter the repository URL");
  });
});

describe("sync report summary", () => {
  it("counts what happened", () => {
    expect(reportSummary(report({}))).toBe("Everything in sync");
    expect(reportSummary(report({ uploaded: ["a"], downloaded: ["b", "c"], conflicts: ["d"] }))).toBe("1 sent · 2 received · 1 conflict");
  });
});
