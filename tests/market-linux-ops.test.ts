import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function repositoryFile(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

const backup = repositoryFile("deploy/scripts/backup-staging.sh");
const restore = repositoryFile("deploy/scripts/restore-staging.sh");
const release = repositoryFile("deploy/scripts/switch-release.sh");
const helperPath = resolve(process.cwd(), "deploy/scripts/linux-ops-helper.mjs");
const helper = repositoryFile("deploy/scripts/linux-ops-helper.mjs");

function validatePath(kind: "backup" | "restore" | "release", path: string): number | null {
  return spawnSync(process.execPath, [helperPath, "validate-path", kind, path], {
    encoding: "utf8",
    windowsHide: true,
  }).status;
}

describe("JinmoSkin Linux staging operations", () => {
  it("ships fail-fast scripts with no embedded endpoint or secret handling", () => {
    for (const script of [backup, restore, release]) {
      expect(script.startsWith("#!/bin/bash -p\n")).toBe(true);
      expect(script).toContain("set -Eeuo pipefail");
      expect(script).toContain("IFS=$'\\n\\t'");
      expect(script).toContain(
        "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      );
      expect(script).not.toContain("#!/usr/bin/env bash");
      const ipv4Literals = script.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
      expect(ipv4Literals.every((address) => address === "127.0.0.1")).toBe(true);
      const httpHosts = [...script.matchAll(/https?:\/\/([^/:\s]+)/g)].map((match) => match[1]);
      expect(httpHosts.every((host) => host === "127.0.0.1")).toBe(true);
      expect(script).not.toMatch(/(?:password|secret|token)\s*=\s*['\"][^$'\"]+/i);
      expect(script).not.toMatch(/\b(?:reboot|shutdown|git\s+push)\b/);
      expect(script).not.toContain("chmod 777");
      expect(script).not.toContain("0.0.0.0");
      expect(script).toContain("unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS");
      expect(script).toContain("NODE_OPTIONS NODE_PATH");
      expect(script).toContain("assert_trusted_file_and_ancestors");
    }
    expect(`${backup}\n${restore}`).not.toMatch(/(?:source|\.|cat|cp)\s+[^\n]*market\.env/);
  });

  it("backs up SQLite through its backup API and pairs database-declared objects", () => {
    expect(backup).toContain("set -Eeuo pipefail");
    expect(backup).toContain(".backup '");
    expect(backup).not.toMatch(/\bcp\b[^\n]*(?:sqlite|database_path)/i);
    expect(backup).toContain("SELECT COUNT(*) FROM file_operations");
    expect(backup).toContain("$storage_root/staging");
    expect(backup).toContain("$storage_root/trash");
    expect(backup).toContain("$storage_root/recovery");
    expect(backup).toContain("archive_path AS archivePath");
    expect(backup).toContain("preview_path AS previewPath");
    expect(backup).toContain("create-backup");
    expect(backup).toContain("PRAGMA journal_mode=DELETE;");
    expect(backup).toContain('"$work_database-wal"');
    expect(backup).toContain('"$work_database-shm"');
    expect(backup).toContain("SQLite backup retained an undeclared sidecar.");
    expect(backup).toContain("sha256sum manifest.json");
    expect(backup).toContain("verify-backup");
    expect(backup).toContain("trap finish EXIT");
    expect(backup.indexOf("systemctl stop")).toBeLessThan(backup.indexOf(".backup '"));

    expect(helper).toContain("O_NOFOLLOW");
    expect(helper).toContain("tree contains a device or other non-regular entry");
    expect(helper).toContain("database inventory contains a duplicate object path");
    expect(helper).toContain("backup file does not match its manifest");
  });

  it("restores only to an explicit, new, isolated data tree", () => {
    expect(restore).toContain("if (( $# != 2 ))");
    expect(restore).toContain("/var/lib/jinmoskin-restore-");
    expect(restore).toContain("Restore target must be a brand-new path");
    expect(restore).toContain("Restore must never target the live staging data tree");
    expect(restore).toContain("verify-backup");
    expect(restore).toContain("verify-restore");
    expect(restore).toContain("PRAGMA integrity_check");
    expect(restore).toContain("PRAGMA foreign_key_check");
    expect(restore).toContain("chmod 0600");
    expect(restore).toContain('assert_root_immutable_directory "$backup_path"');
    expect(restore).toContain("Backup tree contains a hard-linked file");
    expect(restore).toContain("Backup tree crosses a filesystem boundary");
    expect(restore).not.toContain("chmod 0640");
    expect(restore).toContain(
      'find "$restore_path/storage/themes" -xdev -type f -exec chmod 0600 {} +',
    );
    expect(restore.lastIndexOf('"$node_binary" "$helper" verify-restore'))
      .toBeLessThan(restore.indexOf("-exec chown -h jinmoskin:jinmoskin-download"));
    expect(restore.indexOf("-exec chown -h jinmoskin:jinmoskin-download"))
      .toBeLessThan(restore.indexOf(
        'chown jinmoskin:jinmoskin-download "$restore_path/data" "$restore_path/storage"',
      ));
    expect(restore).not.toMatch(/\b(?:systemctl|reboot|mount)\b/);
    expect(restore).not.toMatch(/\bcp\b[^\n]*(?:\.env|market\.env)/i);
  });

  it("switches only verified immutable releases with an explicit rollback mode", () => {
    expect(release).toContain("--activate|--rollback");
    expect(release).toContain("/opt/jinmoskin/releases/");
    expect(release).toContain("release-manifest.json");
    expect(release).toContain("! -user root");
    expect(release).toContain("-perm /022");
    expect(release).toContain("verify-release");
    expect(release).toContain('assert_immutable_release "$target_release"');
    expect(release).toContain('assert_immutable_release "$old_release"');
    expect(release.indexOf('assert_immutable_release "$old_release"'))
      .toBeLessThan(release.indexOf('systemctl is-active "$service_name"'));
    expect(release).toContain("Release contains a hard-linked file");
    expect(release).toContain("check-migrations");
    expect(helper).toContain("migrations.size !== appliedVersions.size");
    expect(helper).toContain("target release contains an unapplied database migration");
    expect(release).toContain("sqlite3 -init /dev/null -readonly -json");
    expect(release).toContain("mv -Tf");
    expect(release).toContain("http://127.0.0.1:3000/api/health");
    expect(release).toContain("curl --disable --fail");
    expect(release).toContain("for _attempt in {1..30}; do");
    expect(release).not.toContain("for _attempt in {1..15}; do");
    expect(release).toContain("bootstrap_mode=1");
    expect(release).toContain("First activation requires a completely absent staging database");
    expect(release).toContain('systemctl is-active --quiet "$service_name" &&');
    expect(release).not.toMatch(/\b(?:DELETE|DROP|VACUUM|migrate-cli|reboot)\b/);
    expect(release).not.toMatch(/rm\s+-rf[^\n]*(?:jinmoskin\/data|jinmoskin\/storage)/);
  });

  it("enforces absolute path allowlists without touching Linux state on Windows", () => {
    for (const [kind, path] of [
      ["backup", "/var/backups/jinmoskin-staging/20260723T120000Z"],
      ["restore", "/var/lib/jinmoskin-restore-drill-1"],
      ["release", "/opt/jinmoskin/releases/v0.1.0-staging.1"],
    ] as const) {
      expect(validatePath(kind, path)).toBe(0);
    }

    for (const [kind, path] of [
      ["backup", "/var/backups/jinmoskin-staging/../escape"],
      ["backup", "relative/backup"],
      ["restore", "/var/lib/jinmoskin"],
      ["restore", "/var/lib/jinmoskin/data"],
      ["restore", "/var/lib/jinmoskin-restore-good/child"],
      ["release", "/opt/jinmoskin/current"],
      ["release", "/opt/jinmoskin/releases/../../escape"],
    ] as const) {
      expect(validatePath(kind, path)).not.toBe(0);
    }
  });
});
