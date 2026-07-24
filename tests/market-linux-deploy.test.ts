import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function repositoryFile(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

function expectOnlyLoopbackIpv4(source: string): void {
  const literals = source.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
  expect(literals.every((address) => address === "127.0.0.1")).toBe(true);
}

describe("JinmoSkin isolated Linux staging deployment", () => {
  it("keeps the staging Nginx listener loopback-only and free of production routing", () => {
    const nginx = repositoryFile("deploy/nginx/jinmoskin-market-staging.conf.example");
    const listeners = [...nginx.matchAll(/^\s*listen\s+([^;]+);/gm)].map((match) => match[1]);

    expect(listeners).toEqual(["127.0.0.1:8080 default_server"]);
    expectOnlyLoopbackIpv4(nginx);
    expect(nginx).not.toMatch(/\b(?:80|443)\b\s*(?:ssl|http2|default_server|;)/);
    expect(nginx).not.toContain("[::]");
    expect(nginx).not.toContain("ssl_certificate");
    expect(nginx).not.toContain("Strict-Transport-Security");
    expect(nginx).not.toContain("unsafe-eval");

    expect(nginx).toContain("internal;");
    expect(nginx).toContain("proxy_pass http://127.0.0.1:3000;");
    expect(nginx).toContain("proxy_set_header X-Forwarded-For $remote_addr;");
    expect(nginx).not.toContain("$proxy_add_x_forwarded_for");
    expect(nginx).toContain("try_files $uri $uri/ /index.html;");
    expect(nginx).toContain("Content-Security-Policy");
    expect(nginx).toContain("Permissions-Policy");
    expect(nginx).toContain("Cache-Control");
    expect(nginx).toContain("db|map|sqlite|sqlite3");

    for (const sensitiveLogField of [
      "$remote_addr",
      "$request_uri",
      "$request ",
      "$http_cookie",
      "$http_authorization",
      "$http_x_csrf_token",
      "$http_user_agent",
      "$http_referer",
    ]) {
      const format = nginx.slice(
        nginx.indexOf("log_format jinmoskin_staging_privacy"),
        nginx.indexOf("server {"),
      );
      expect(format).not.toContain(sensitiveLogField);
    }
  });

  it("runs the API as a bounded non-root service with exact writable paths", () => {
    const unit = repositoryFile("deploy/systemd/jinmoskin-market-staging.service.example");

    for (const required of [
      "User=jinmoskin",
      "Group=jinmoskin-download",
      "WorkingDirectory=/opt/jinmoskin/current",
      "Environment=NODE_ENV=production",
      "Environment=JINMOSKIN_LOOPBACK_STAGING=true",
      "EnvironmentFile=/etc/jinmoskin/market.env",
      "ExecStart=@JINMOSKIN_NODE_BINARY@ apps/market-api/dist/cli.js",
      "Restart=on-failure",
      "NoNewPrivileges=true",
      "PrivateTmp=true",
      "ProtectSystem=strict",
      "ProtectHome=true",
      "ReadWritePaths=/var/lib/jinmoskin/data /var/lib/jinmoskin/storage",
      "Environment=\"NODE_OPTIONS=--max-old-space-size=192\"",
      "MemoryHigh=256M",
      "MemoryMax=320M",
      "MemorySwapMax=64M",
      "VIPS_CONCURRENCY=1",
      "UV_THREADPOOL_SIZE=2",
      "UMask=0077",
      "CapabilityBoundingSet=",
      "IPAddressDeny=any",
      "IPAddressAllow=localhost",
    ]) {
      expect(unit).toContain(required);
    }
    expect(unit).not.toMatch(/^ExecStart=\/usr\/bin\/node/m);
    expect(unit).not.toContain("RestrictSUIDSGID=");
    expectOnlyLoopbackIpv4(unit);
  });

  it("ships fail-fast administration scripts without embedded hosts or credentials", () => {
    const scripts = [
      "deploy/scripts/provision-staging.sh",
      "deploy/scripts/install-node-runtime.sh",
      "deploy/scripts/install-release.sh",
      "deploy/scripts/install-staging-config.sh",
      "deploy/scripts/verify-linux.sh",
    ].map(repositoryFile);

    for (const script of scripts) {
      expect(script.startsWith("#!/bin/bash -p\n")).toBe(true);
      expect(script).toContain("set -Eeuo pipefail");
      expect(script).toContain(
        "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      );
      expect(script).not.toContain("#!/usr/bin/env bash");
      expectOnlyLoopbackIpv4(script);
      expect(script).not.toMatch(/(?:password|secret|token)\s*=\s*['\"][^$'\"]+/i);
      expect(script).not.toContain("chmod 777");
      expect(script).not.toContain("curl | bash");
      expect(script).not.toMatch(/\breboot\b/);
      expect(script).not.toMatch(/\bgit\s+push\b/);
      expect(script).toContain("BASH_SOURCE[0]");
      expect(script).toContain("-perm /022");
    }
  });

  it("normalizes private storage modes after setgid inheritance", () => {
    const provision = repositoryFile("deploy/scripts/provision-staging.sh");
    const verifier = repositoryFile("deploy/scripts/verify-linux.sh");
    const privateLoop = "for private_directory in previews staging trash recovery; do";
    const privateInstall =
      'runuser -u jinmoskin -- install -d -g jinmoskin-download -m 0700 --';
    const privateChmod =
      'runuser -u jinmoskin -- chmod 0700 -- "$storage_root/$private_directory"';
    const clearInheritedSetgid =
      'runuser -u jinmoskin -- chmod g-s -- "$storage_root/$private_directory"';

    expect(provision).toContain(privateLoop);
    expect(provision).toContain(privateInstall);
    expect(provision).toContain(privateChmod);
    expect(provision).toContain(clearInheritedSetgid);
    expect(provision.indexOf(privateInstall)).toBeLessThan(provision.indexOf(privateChmod));
    expect(provision.indexOf(privateChmod)).toBeLessThan(
      provision.indexOf(clearInheritedSetgid),
    );
    expect(provision).toMatch(/for inherited_function in chmod\b/);
    expect(provision).toMatch(/for command in chmod\b/);
    expect(verifier).toContain("for private_directory in previews staging trash recovery; do");
    expect(verifier).toContain("== 700");
  });

  it("preserves privileged Bash mode through the npm verification entry point", () => {
    const packageJson = JSON.parse(repositoryFile("package.json")) as {
      scripts?: Record<string, string>;
    };
    expect(packageJson.scripts?.["market:verify-linux"]).toBe(
      "/bin/bash -p deploy/scripts/verify-linux.sh",
    );
  });

  it("cleans the isolated Nginx syntax-test PID path", () => {
    const installer = repositoryFile("deploy/scripts/install-staging-config.sh");

    expect(installer).toContain(
      "nginx_test_pid_path=/run/jinmoskin-nginx-config-test.pid",
    );
    expect(installer).toContain('nginx_test_pid=""');
    expect(installer).toContain(
      "/run/jinmoskin-nginx-dump.*|/run/jinmoskin-nginx-config-test.pid|",
    );
    expect(installer).toContain(
      "[[ ! -e \"$nginx_test_pid_path\" && ! -L \"$nginx_test_pid_path\" ]]",
    );
    expect(installer).toContain('nginx_test_pid="$nginx_test_pid_path"');
    expect(installer).toContain("printf 'pid %s;\\n' \"$nginx_test_pid\"");
    expect(installer).toContain('safe_remove_temporary "$nginx_test_pid"');
    expect(installer.indexOf('safe_remove_temporary "$nginx_test_pid"'))
      .toBeGreaterThan(installer.indexOf("nginx -t -q"));
  });

  it("verifies the exact staging environment without treating a fresh SQLite connection as the API", () => {
    const verifier = repositoryFile("deploy/scripts/verify-linux.sh");
    expect(verifier).not.toContain("PRAGMA busy_timeout;");
    expect(verifier).not.toContain("PRAGMA foreign_keys=ON");
    expect(verifier).not.toContain("PRAGMA synchronous;");
    expect(verifier).toContain("PRAGMA foreign_key_check;");
    expect(verifier).toContain("assignments != 15 || NR != 15");
    expect(verifier).toContain('fixed["JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS"] = "5000"');
    expect(verifier).toContain('split(value, hash_parts, /\\$/) != 5');
    expect(verifier).toContain("FragmentPath");
    expect(verifier).toContain("DropInPaths");
    expect(verifier).toContain("NeedDaemonReload");
    expect(verifier).toContain("--property User --value");
    expect(verifier).toContain("--property Group --value");
    expect(verifier).toContain("--property UMask --value");
    expect(verifier).toContain("--property WorkingDirectory --value");
    expect(verifier).toContain("== jinmoskin");
    expect(verifier).toContain("== jinmoskin-download");
    expect(verifier).toContain("== 0077");
    expect(verifier).toContain("== /opt/jinmoskin/current");
    expect(verifier).toContain("--property RestrictSUIDSGID --value");
    expect(verifier).toContain("required setgid storage contract");
    expect(verifier).toContain("== 268435456");
    expect(verifier).toContain("== 335544320");
    expect(verifier).toContain("== 67108864");
    expect(verifier).toContain("JOIN themes t ON t.id = v.theme_fk");
    expect(verifier).not.toContain("v.theme_id");
    expect(verifier).toContain("grep -zFxq");
    expect(verifier).toContain('stat -c \'%U:%G\' "/proc/$main_pid"');
    expect(verifier).toContain("jinmoskin:jinmoskin-download");
    expect(verifier).toContain("assert_live_process_contract");
    expect(verifier).toContain('assert_live_process_contract "$release_target"');
    expect(verifier).toContain('"/proc/$main_pid/cmdline"');
    expect(verifier).toContain('"/proc/$main_pid/cwd"');
  });

  it("provides only placeholder staging environment values", () => {
    const template = repositoryFile("deploy/env/market.staging.example");
    expect(template).toContain("JINMOSKIN_PUBLIC_ORIGIN=http://127.0.0.1:18080");
    expect(template).toContain("JINMOSKIN_API_HOST=127.0.0.1");
    expect(template).toContain("JINMOSKIN_API_PORT=3000");
    expect(template).toContain("JINMOSKIN_TRUST_PROXY=127.0.0.1");
    expect(template).toContain("JINMOSKIN_SECURE_COOKIES=false");
    expect(template).toContain("JINMOSKIN_X_ACCEL_REDIRECT=true");
    expect(template).toContain("REPLACE_WITH_STAGING_SCRYPT_HASH");
    expect(template).toContain("JINMOSKIN_SESSION_SECRET=REPLACE_ME");
    expect(template).not.toContain("REPLACE_WITH_AT_LEAST_32_RANDOM_BYTES");
    const placeholder = /^JINMOSKIN_SESSION_SECRET=(.+)$/m.exec(template)?.[1] ?? "";
    expect(Buffer.byteLength(placeholder, "utf8")).toBeLessThan(32);
    expectOnlyLoopbackIpv4(template);
  });

  it("installs immutable releases without deleting an existing target or executing payload code", () => {
    const installer = repositoryFile("deploy/scripts/install-release.sh");

    expect(installer).toContain("target_created=false");
    expect(installer).toContain('"$target_created" == true');
    expect(installer.indexOf('[[ ! -e "$target" && ! -L "$target" ]]'))
      .toBeLessThan(installer.indexOf("target_created=true"));
    expect(installer).toContain("trusted_verifier");
    expect(installer).toContain("--artifact-only");
    expect(installer).toContain('"$node_binary" "$trusted_verifier"');
    expect(installer).not.toContain('"$node_binary" "$target/scripts/market-linux/verify-release.mjs"');
    expect(installer).toContain("unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS");
    expect(installer).toContain("deploy/scripts/linux-ops-helper.mjs");
    expect(installer).toContain("/run/jinmoskin-release-install.");
    expect(installer).toContain("cp --no-dereference --reflink=never");
    expect(installer).toContain('chmod 0400 "$snapshot_file"');
    expect(installer).toContain("assert_trusted_file_and_ancestors");
    expect(installer).toContain('chmod 0555 "$target/$operator_entry"');
    expect(installer).toContain("<expected-sha256>");
    expect(installer).toContain('"$actual_sha" == "$trusted_expected_sha"');
    expect(installer).toContain('artifact_size="$(stat -c \'%s\' "$artifact")"');
    expect(installer).toContain('"$artifact_size" -le 268435456');
    expect(installer.indexOf("cp --no-dereference"))
      .toBeLessThan(installer.indexOf('sha256sum -- "$artifact"'));
  });

  it("installs secret staging configuration only from protected stdin and a verified release", () => {
    const installer = repositoryFile("deploy/scripts/install-staging-config.sh");
    const template = repositoryFile("deploy/env/market.staging.example");
    const templateKeys = [...template.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)]
      .map((match) => match[1]);
    const allowedBlock = /allowed_keys=\(\n([\s\S]*?)\n\)/.exec(installer)?.[1] ?? "";
    const allowedKeys = allowedBlock.match(/JINMOSKIN_[A-Z0-9_]+/g) ?? [];

    expect(installer.startsWith("#!/bin/bash -p\nset +x\n")).toBe(true);
    expect(installer).toContain("if [[ -t 0 ]]");
    expect(installer).toContain("head -c 65537");
    expect(installer).toContain("allowed_keys=(");
    expect(installer).toContain("JINMOSKIN_ADMIN_PASSWORD_HASH");
    expect(installer).toContain("JINMOSKIN_SESSION_SECRET");
    expect(installer).toContain("source_release");
    expect(installer).toContain('"$node_binary" "$helper" verify-release');
    expect(installer).toContain("rollback_configuration");
    expect(installer).toContain('mv -Tf -- "${candidates[index]}" "${targets[index]}"');
    expect(installer.indexOf("replaced[index]=1"))
      .toBeLessThan(installer.indexOf('mv -Tf -- "${candidates[index]}" "${targets[index]}"'));
    expect(installer).toContain("systemd-analyze verify");
    expect(installer).toContain("nginx -T");
    expect(installer).toContain("logrotate --debug");
    expect(installer).toContain("No service was enabled, started, restarted, or reloaded.");
    expect(templateKeys).toHaveLength(15);
    expect(new Set(allowedKeys)).toEqual(new Set(templateKeys));
    expect(installer).not.toContain("set -x");
    expect(installer).not.toMatch(/\beval\b/);
    expect(installer).not.toMatch(/(?:source|\.)\s+[^\n]*market\.env/);
    expect(installer).not.toMatch(/systemctl\s+(?:enable|start|restart|reload)/);
    expect(installer).not.toContain("cat \"$input_file\"");
  });

  it("signals only the validated root Nginx master during log rotation", () => {
    const policy = repositoryFile("deploy/logrotate/jinmoskin-market-staging");
    expect(policy).toContain('[ ! -L "$pidfile" ]');
    expect(policy).toContain("root:root");
    expect(policy).toContain("-perm /022");
    expect(policy).toContain("^[0-9]+$");
    expect(policy).toContain('"/proc/$nginx_pid/comm"');
    expect(policy).toContain('= nginx ]');
    expect(policy).toContain('kill -USR1 "$nginx_pid"');
    expect(policy).not.toContain('kill -USR1 "$(cat /run/nginx.pid)"');
  });

  it("installs the Node runtime through a validated atomic staging directory", () => {
    const installer = repositoryFile("deploy/scripts/install-node-runtime.sh");
    expect(installer).toContain("curl --disable");
    expect(installer).toContain(".node-install.");
    expect(installer).toContain('mv -T -- "$staged_target" "$target"');
    expect(installer).toContain("validate_runtime_tree");
    expect(installer).toContain("-links +1");
    expect(installer).toContain("--quoting-style=escape");
  });

  it("verifies the live runtime and exact private/public storage permissions", () => {
    const verifier = repositoryFile("deploy/scripts/verify-linux.sh");
    expect(verifier).toContain("/proc/$main_pid/exe");
    expect(verifier).toContain("node-v22.23.1-linux-x64/bin/node");
    expect(verifier).toContain("current_published");
    expect(verifier).toContain("jinmoskin:jinmoskin-download:640");
    expect(verifier).toContain("jinmoskin:jinmoskin-download:600");
    expect(verifier).toContain("cleanup_permission_probe");
    expect(verifier).toContain("for transient in staging trash recovery");
  });
});
