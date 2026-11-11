import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync, statfsSync } from "node:fs";
import path from "node:path";
/** Read-only OS evidence, not authorization. No account/configuration contents are returned. */
export function inspectProposedWorkspace(home: string) {
  const root = path.join(home, "Library/Application Support/MacroLensEvaluation/pilot-v1");
  let fileVault: "on" | "off" | "unknown" = "unknown",
    backupExcluded: "excluded" | "included" | "unknown" = "unknown";
  try {
    const text = execFileSync("/usr/bin/fdesetup", ["status"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (/^FileVault is On\./m.test(text)) fileVault = "on";
    if (/^FileVault is Off\./m.test(text)) fileVault = "off";
  } catch {
    /* unknown fails closed */
  }
  const exists = existsSync(root),
    probe = exists ? root : path.join(home, "Library/Application Support");
  try {
    const text = execFileSync("/usr/bin/tmutil", ["isexcluded", probe], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (text.startsWith("[Excluded]")) backupExcluded = "excluded";
    else if (text.startsWith("[Included]")) backupExcluded = "included";
  } catch {
    /* unknown */
  }
  let parentCanonical = false,
    privatePermissions = false,
    freeBytes: number | null = null;
  try {
    parentCanonical = realpathSync(probe) === probe;
    const s = lstatSync(probe);
    privatePermissions =
      exists &&
      s.isDirectory() &&
      !s.isSymbolicLink() &&
      s.uid === process.getuid?.() &&
      (s.mode & 0o777) === 0o700;
    const disk = statfsSync(probe);
    freeBytes = disk.bavail * disk.bsize;
  } catch {
    /* unknown */
  }
  return {
    workspaceExists: exists,
    parentCanonical,
    privatePermissionsVerified: privatePermissions,
    fileVault,
    timeMachineProbe: backupExcluded,
    timeMachineProbeIsParent: !exists,
    freeBytes,
    syncExclusion: "not-verified",
    aclAccess: "not-verified",
    captureDevice: "iPhone-wired-transfer",
    collectionEnabled: false,
    readyForGenuineCollection: false,
    blockers: [
      "storage-arrangement-review-required",
      ...(fileVault !== "on" ? ["encrypted-storage-not-verified"] : []),
      ...(!exists ? ["workspace-not-created"] : []),
      ...(!privatePermissions ? ["workspace-permissions-not-verified"] : []),
      ...(backupExcluded !== "excluded" ? ["backup-exclusion-not-verified"] : []),
      "sync-and-acl-review-required",
      "device-originals-retention-review-required",
      "final-policy-approval-required",
    ],
  };
}
