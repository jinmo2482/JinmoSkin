#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0027
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
NO_PROXY=127.0.0.1,localhost
no_proxy="$NO_PROXY"
SYSTEMD_PAGER='cat'
SYSTEMD_COLORS=0
export PATH LC_ALL NO_PROXY no_proxy SYSTEMD_PAGER SYSTEMD_COLORS
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH LD_PRELOAD LD_LIBRARY_PATH SQLITE_TMPDIR SQLITE_HISTORY \
  http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY \
  CURL_CA_BUNDLE SSL_CERT_FILE SSL_CERT_DIR SYSTEMD_UNIT_PATH 2>/dev/null || true
for inherited_function in \
  awk cat curl dirname find getent grep id mktemp nginx od readlink realpath rm runuser \
  sqlite3 ss stat sudo systemctl systemd-analyze; do
  unset -f "$inherited_function" 2>/dev/null || true
done

service_name="${JINMOSKIN_SERVICE_NAME:-jinmoskin-market-staging.service}"
unit_file="${JINMOSKIN_UNIT_FILE:-/etc/systemd/system/jinmoskin-market-staging.service}"
database_path="${JINMOSKIN_DATABASE_PATH:-/var/lib/jinmoskin/data/jinmoskin.sqlite}"
storage_root="${JINMOSKIN_STORAGE_PATH:-/var/lib/jinmoskin/storage}"
environment_file="${JINMOSKIN_ENVIRONMENT_FILE:-/etc/jinmoskin/market.env}"
nginx_user="${JINMOSKIN_NGINX_USER:-www-data}"
current_release=/opt/jinmoskin/current

if [[ ! "$service_name" =~ ^[A-Za-z0-9_][A-Za-z0-9_.@-]*\.service$ ]]; then
  printf '%s\n' 'Invalid systemd service name.' >&2
  exit 2
fi
if [[ ! "$nginx_user" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
  printf '%s\n' 'Invalid Nginx account name.' >&2
  exit 2
fi
[[ "$unit_file" == "/etc/systemd/system/$service_name" ]] || {
  printf '%s\n' 'Unit path must exactly match the staging service name.' >&2
  exit 2
}
[[ "$database_path" == /var/lib/jinmoskin/data/jinmoskin.sqlite ]] || {
  printf '%s\n' 'Unsafe database path.' >&2
  exit 2
}
[[ "$storage_root" == /var/lib/jinmoskin/storage ]] || {
  printf '%s\n' 'Unsafe storage path.' >&2
  exit 2
}
[[ "$environment_file" == /etc/jinmoskin/market.env ]] || {
  printf '%s\n' 'Unsafe environment path.' >&2
  exit 2
}

required_commands=(
  awk cat curl dirname find getent grep id mktemp nginx od readlink realpath rm runuser
  sqlite3 ss stat systemctl systemd-analyze
)
if (( EUID != 0 )); then required_commands+=(sudo); fi
for required_command in "${required_commands[@]}"; do
  command -v "$required_command" >/dev/null || {
    printf 'Required verification command is missing: %s\n' "$required_command" >&2
    exit 1
  }
done

getent passwd "$nginx_user" >/dev/null || {
  printf '%s\n' 'The configured Nginx account does not exist.' >&2
  exit 1
}
getent passwd jinmoskin >/dev/null || {
  printf '%s\n' 'The dedicated JinmoSkin service account does not exist.' >&2
  exit 1
}
getent group jinmoskin-download >/dev/null || {
  printf '%s\n' 'The dedicated JinmoSkin service group does not exist.' >&2
  exit 1
}
[[ "$nginx_user" != jinmoskin && "$(id -u "$nginx_user")" != 0 ]] || {
  printf '%s\n' 'Nginx must use a distinct non-root account.' >&2
  exit 1
}
[[ "$(id -u jinmoskin)" != 0 ]] || {
  printf '%s\n' 'The JinmoSkin service account must not be root.' >&2
  exit 1
}

sudo_prefix=()
if (( EUID != 0 )); then
  sudo -n true
  sudo_prefix=(sudo -n)
fi
as_root() { "${sudo_prefix[@]}" "$@"; }
as_user() { as_root runuser -u "$1" -- "${@:2}"; }

permission_probe=""
cleanup_permission_probe() {
  local cleanup_failed=0
  if [[ -n "$permission_probe" ]]; then
    case "$permission_probe" in
      "$storage_root"/recovery/mode-probe.*)
        # Remove as the service identity so a raced service-owned path walk can
        # never turn cleanup into a root deletion outside storage.
        as_user jinmoskin rm -f -- "$permission_probe" >/dev/null 2>&1 || cleanup_failed=1
        ;;
      *) cleanup_failed=1 ;;
    esac
    permission_probe=""
  fi
  return "$cleanup_failed"
}
finish() {
  local status=$?
  trap - EXIT INT TERM
  if ! cleanup_permission_probe; then
    printf '%s\n' 'Failed to clean the storage permission probe.' >&2
    status=1
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

assert_real_directory() {
  local directory="$1"
  local resolved
  if ! as_root test -d "$directory" || as_root test -L "$directory"; then
    printf 'Required directory is missing, linked, or unsafe: %s\n' "$directory" >&2
    exit 1
  fi
  resolved="$(as_root realpath -e -- "$directory")"
  [[ "$resolved" == "$directory" ]] || {
    printf 'Required directory has a symbolic-link ancestor: %s\n' "$directory" >&2
    exit 1
  }
}

assert_real_file() {
  local file="$1"
  local resolved
  if ! as_root test -f "$file" || as_root test -L "$file"; then
    printf 'Required file is missing, linked, or unsafe: %s\n' "$file" >&2
    exit 1
  fi
  resolved="$(as_root realpath -e -- "$file")"
  [[ "$resolved" == "$file" ]] || {
    printf 'Required file has a symbolic-link ancestor: %s\n' "$file" >&2
    exit 1
  }
}

verifier_script="$(as_root realpath -e -- "${BASH_SOURCE[0]}")"
assert_real_file "$verifier_script"
[[ "$(as_root stat -c '%U:%G' "$verifier_script")" == root:root &&
  -z "$(as_root find "$verifier_script" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The Linux verifier must be root-owned and immutable.' >&2
  exit 1
}
verifier_directory="$(dirname -- "$verifier_script")"
while :; do
  assert_real_directory "$verifier_directory"
  [[ "$(as_root stat -c '%U:%G' "$verifier_directory")" == root:root &&
    -z "$(as_root find "$verifier_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'The Linux verifier has a mutable or untrusted ancestor.' >&2
    exit 1
  }
  [[ "$verifier_directory" == / ]] && break
  verifier_directory="$(dirname -- "$verifier_directory")"
done

assert_real_directory /etc
assert_real_directory /etc/systemd
assert_real_directory /etc/systemd/system
assert_real_directory /etc/jinmoskin
assert_real_directory /var
assert_real_directory /var/lib
assert_real_directory /var/lib/jinmoskin
assert_real_directory /var/lib/jinmoskin/data
assert_real_directory "$storage_root"
for storage_directory in themes previews staging trash recovery; do
  assert_real_directory "$storage_root/$storage_directory"
done
assert_real_file "$unit_file"
assert_real_file "$environment_file"
assert_real_file "$database_path"

[[ "$(as_root stat -c '%U:%G:%a' "$unit_file")" == root:root:* &&
  -z "$(as_root find "$unit_file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The systemd unit must be root-owned and immutable to other users.' >&2
  exit 1
}
[[ "$(as_root stat -c '%U:%G:%a' "$environment_file")" == root:root:600 ]] || {
  printf '%s\n' 'The environment file must be exactly root:root mode 0600.' >&2
  exit 1
}

environment_size="$(as_root stat -c '%s' "$environment_file")"
[[ "$environment_size" =~ ^[0-9]+$ && "$environment_size" -gt 0 && "$environment_size" -le 65536 ]] || {
  printf '%s\n' 'The environment file has an unsafe size.' >&2
  exit 1
}
# The single-quoted program is intentionally evaluated only by the protected
# child Bash; no parent-shell expansion is allowed.
# shellcheck disable=SC2016
if ! as_root /bin/bash -p -c '
  set -o pipefail
  od -An -v -t u1 -- "$1" | awk -v expected_bytes="$2" '\''
    {
      for (field_index = 1; field_index <= NF; field_index += 1) {
        bytes += 1
        if ($field_index == 0) nul = 1
        last = $field_index
      }
    }
    END { exit !(bytes == expected_bytes && !nul && last == 10) }
  '\''
' verify-environment-bytes "$environment_file" "$environment_size"; then
  printf '%s\n' 'The environment file must be NUL-free and end with one LF-delimited assignment.' >&2
  exit 1
fi
# The awk program is data, not a parent-shell interpolation context.
# shellcheck disable=SC2016
if ! as_root awk '
  BEGIN {
    fixed["JINMOSKIN_DATABASE_PATH"] = "/var/lib/jinmoskin/data/jinmoskin.sqlite"
    fixed["JINMOSKIN_STORAGE_PATH"] = "/var/lib/jinmoskin/storage"
    fixed["JINMOSKIN_PUBLIC_ORIGIN"] = "http://127.0.0.1:18080"
    fixed["JINMOSKIN_API_HOST"] = "127.0.0.1"
    fixed["JINMOSKIN_API_PORT"] = "3000"
    fixed["JINMOSKIN_TRUST_PROXY"] = "127.0.0.1"
    fixed["JINMOSKIN_SECURE_COOKIES"] = "false"
    fixed["JINMOSKIN_X_ACCEL_REDIRECT"] = "true"
    fixed["JINMOSKIN_COMMERCIAL_ASSETS_PATH"] = "/opt/jinmoskin/current/config/commercial-assets.json"
    fixed["JINMOSKIN_SESSION_TTL_SECONDS"] = "43200"
    fixed["JINMOSKIN_SESSION_CLEANUP_SECONDS"] = "300"
    fixed["JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS"] = "5000"
    fixed["JINMOSKIN_LOG_LEVEL"] = "info"
    allowed["JINMOSKIN_ADMIN_PASSWORD_HASH"] = 1
    allowed["JINMOSKIN_SESSION_SECRET"] = 1
    for (key in fixed) allowed[key] = 1
  }
  {
    separator = index($0, "=")
    if (length($0) == 0 || length($0) > 4096 || separator <= 1) exit 1
    key = substr($0, 1, separator - 1)
    value = substr($0, separator + 1)
    if (!(key in allowed) || (key in seen) || length(value) == 0) exit 1
    seen[key] = 1
    assignments += 1
    if (key == "JINMOSKIN_ADMIN_PASSWORD_HASH") {
      delete hash_parts
      if (split(value, hash_parts, /\$/) != 5 ||
          hash_parts[1] != "scrypt" || hash_parts[2] != "v=1" ||
          hash_parts[3] != "N=32768,r=8,p=1" ||
          length(hash_parts[4]) != 22 || hash_parts[4] !~ /^[A-Za-z0-9_-]+$/ ||
          length(hash_parts[5]) != 43 || hash_parts[5] !~ /^[A-Za-z0-9_-]+$/) exit 1
    } else if (key == "JINMOSKIN_SESSION_SECRET") {
      if (length(value) < 32 || length(value) > 256 || value !~ /^[A-Za-z0-9_-]+$/) exit 1
    } else if (value != fixed[key]) {
      exit 1
    }
  }
  END {
    if (assignments != 15 || NR != 15) exit 1
    for (key in allowed) if (!(key in seen)) exit 1
  }
' "$environment_file"; then
  printf '%s\n' 'The environment file violates the exact staging configuration contract.' >&2
  exit 1
fi

as_root systemd-analyze verify -- "$unit_file"
as_root nginx -t
as_root systemctl is-active --quiet -- "$service_name"

[[ "$(as_root systemctl show --property FragmentPath --value -- "$service_name")" == "$unit_file" ]] || {
  printf '%s\n' 'The loaded staging unit does not use the verified unit file.' >&2
  exit 1
}
[[ -z "$(as_root systemctl show --property DropInPaths --value -- "$service_name")" ]] || {
  printf '%s\n' 'The staging unit must not have systemd drop-in overrides.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property NeedDaemonReload --value -- "$service_name")" == no ]] || {
  printf '%s\n' 'The systemd manager has not loaded the verified staging unit.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property User --value -- "$service_name")" == jinmoskin ]] || {
  printf '%s\n' 'The loaded staging unit does not use the dedicated service account.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property Group --value -- "$service_name")" == jinmoskin-download ]] || {
  printf '%s\n' 'The loaded staging unit does not use the dedicated service group.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property UMask --value -- "$service_name")" == 0077 ]] || {
  printf '%s\n' 'The loaded staging unit does not enforce UMask 0077.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property WorkingDirectory --value -- "$service_name")" == /opt/jinmoskin/current ]] || {
  printf '%s\n' 'The loaded staging unit has an unexpected working directory.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property RestrictSUIDSGID --value -- "$service_name")" == no ]] || {
  printf '%s\n' 'RestrictSUIDSGID conflicts with the required setgid storage contract.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property MemoryHigh --value -- "$service_name")" == 268435456 ]] || {
  printf '%s\n' 'The loaded staging unit does not enforce MemoryHigh=256M.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property MemoryMax --value -- "$service_name")" == 335544320 ]] || {
  printf '%s\n' 'The loaded staging unit does not enforce MemoryMax=320M.' >&2
  exit 1
}
[[ "$(as_root systemctl show --property MemorySwapMax --value -- "$service_name")" == 67108864 ]] || {
  printf '%s\n' 'The loaded staging unit does not enforce MemorySwapMax=64M.' >&2
  exit 1
}

main_pid="$(as_root systemctl show --property MainPID --value -- "$service_name")"
[[ "$main_pid" =~ ^[1-9][0-9]*$ ]] || {
  printf '%s\n' 'The staging service has no valid main process.' >&2
  exit 1
}
runtime_executable="$(as_root readlink -f -- "/proc/$main_pid/exe")"
case "$runtime_executable" in
  /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node|\
  /opt/jinmoskin/runtime/node-v24.18.0-linux-x64/bin/node) ;;
  *) printf '%s\n' 'The running API is not using an approved project Node runtime.' >&2; exit 1 ;;
esac
runtime_version_root="$(dirname -- "$(dirname -- "$runtime_executable")")"
for trusted_runtime_directory in /opt /opt/jinmoskin /opt/jinmoskin/runtime "$runtime_version_root" "$runtime_version_root/bin"; do
  assert_real_directory "$trusted_runtime_directory"
  [[ "$(as_root stat -c '%U:%G' "$trusted_runtime_directory")" == root:root &&
    -z "$(as_root find "$trusted_runtime_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'The runtime has a mutable or non-root-owned ancestor.' >&2
    exit 1
  }
done
assert_real_file "$runtime_executable"
[[ "$(as_root stat -c '%U:%G' "$runtime_executable")" == root:root &&
  -z "$(as_root find "$runtime_executable" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The running Node executable is mutable or not root-owned.' >&2
  exit 1
}
[[ "$("$runtime_executable" -p 'process.platform + ":" + process.arch')" == linux:x64 ]] || {
  printf '%s\n' 'The approved runtime does not report linux/x64.' >&2
  exit 1
}
case "$runtime_executable:$("$runtime_executable" --version)" in
  */node-v22.23.1-linux-x64/bin/node:v22.23.1|\
  */node-v24.18.0-linux-x64/bin/node:v24.18.0) ;;
  *) printf '%s\n' 'The running Node version does not match its immutable path.' >&2; exit 1 ;;
esac
for expected_environment in \
  'NODE_OPTIONS=--max-old-space-size=192' \
  'VIPS_CONCURRENCY=1' \
  'MALLOC_ARENA_MAX=2' \
  'UV_THREADPOOL_SIZE=2'; do
  as_root grep -zFxq -- "$expected_environment" "/proc/$main_pid/environ" || {
    printf '%s\n' 'The running API is missing a required resource environment setting.' >&2
    exit 1
  }
done

assert_live_process_contract() {
  local expected_release="${1:-}"
  local observed_executable
  local -a observed_args=()
  [[ "$(as_root systemctl show --property MainPID --value -- "$service_name")" == "$main_pid" ]] || {
    printf '%s\n' 'The staging main process changed during verification.' >&2
    exit 1
  }
  as_root systemctl is-active --quiet -- "$service_name" || {
    printf '%s\n' 'The staging service stopped during verification.' >&2
    exit 1
  }
  [[ "$(as_root stat -c '%U:%G' "/proc/$main_pid")" == jinmoskin:jinmoskin-download ]] || {
    printf '%s\n' 'The staging main process is not running as the dedicated service identity.' >&2
    exit 1
  }
  observed_executable="$(as_root readlink -f -- "/proc/$main_pid/exe")"
  [[ "$observed_executable" == "$runtime_executable" ]] || {
    printf '%s\n' 'The staging main process changed its executable during verification.' >&2
    exit 1
  }
  mapfile -d '' -t observed_args < <(as_root cat -- "/proc/$main_pid/cmdline")
  [[ "${#observed_args[@]}" == 2 && "${observed_args[0]}" == "$runtime_executable" &&
    "${observed_args[1]}" == apps/market-api/dist/cli.js ]] || {
    printf '%s\n' 'The running API command line does not match the verified service contract.' >&2
    exit 1
  }
  if [[ -n "$expected_release" ]]; then
    [[ "$(as_root readlink -f -- "/proc/$main_pid/cwd")" == "$expected_release" ]] || {
      printf '%s\n' 'The running API working directory is not the current immutable release.' >&2
      exit 1
    }
  fi
  [[ "$(as_root systemctl show --property MainPID --value -- "$service_name")" == "$main_pid" ]] || {
    printf '%s\n' 'The staging main process changed during verification.' >&2
    exit 1
  }
  as_root systemctl is-active --quiet -- "$service_name" || {
    printf '%s\n' 'The staging service stopped during verification.' >&2
    exit 1
  }
}

assert_live_process_contract

as_root test -L "$current_release" || {
  printf '%s\n' 'Current release must be an atomic symbolic link.' >&2
  exit 1
}
[[ "$(as_root stat -c '%U' "$current_release")" == root ]] || {
  printf '%s\n' 'Current release link must be root-owned.' >&2
  exit 1
}
release_target="$(as_root readlink -f -- "$current_release")"
case "$release_target" in
  /opt/jinmoskin/releases/*) ;;
  *) printf '%s\n' 'Current release link escapes the immutable release root.' >&2; exit 1 ;;
esac
assert_real_directory "$release_target"
for immutable_parent in /opt /opt/jinmoskin /opt/jinmoskin/releases; do
  assert_real_directory "$immutable_parent"
  [[ "$(as_root stat -c '%U:%G' "$immutable_parent")" == root:root &&
    -z "$(as_root find "$immutable_parent" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'The release has a mutable or non-root-owned ancestor.' >&2
    exit 1
  }
done
if as_root find "$release_target" -xdev \
  \( ! -user root -o -perm /022 -o -type l -o -type b -o -type c -o -type p -o -type s \) \
  -print -quit | grep -q .; then
  printf '%s\n' 'Current release is mutable, linked, special, or not wholly root-owned.' >&2
  exit 1
fi
as_user jinmoskin test ! -w "$release_target"
as_user jinmoskin test ! -w "$current_release"
assert_live_process_contract "$release_target"

mapfile -t listeners < <(as_root ss -H -lnt | awk '$4 ~ /:(3000|8080)$/ {print $4}')
if (( ${#listeners[@]} != 2 )); then
  printf '%s\n' 'Expected exactly two TCP listeners for ports 3000 and 8080.' >&2
  exit 1
fi
printf '%s\n' "${listeners[@]}" | grep -Fxq '127.0.0.1:3000'
printf '%s\n' "${listeners[@]}" | grep -Fxq '127.0.0.1:8080'
if printf '%s\n' "${listeners[@]}" | grep -Eq '(^|\[)(0\.0\.0\.0|::|\*)'; then
  printf '%s\n' 'A staging service is listening on a wildcard address.' >&2
  exit 1
fi

curl --disable --fail --silent --show-error --max-time 10 \
  http://127.0.0.1:3000/api/health >/dev/null
curl --disable --fail --silent --show-error --max-time 10 \
  http://127.0.0.1:8080/api/health >/dev/null

[[ "$(as_root stat -c '%a' /var/lib/jinmoskin/data)" == 700 ]]
[[ "$(as_root stat -c '%U:%G' /var/lib/jinmoskin/data)" == jinmoskin:jinmoskin-download ]]
[[ "$(as_root stat -c '%a' "$storage_root")" == 2750 ]]
[[ "$(as_root stat -c '%a' "$storage_root/themes")" == 2750 ]]
[[ "$(as_root stat -c '%a' "$storage_root/previews")" == 700 ]]
[[ "$(as_root stat -c '%U:%G' "$storage_root")" == jinmoskin:jinmoskin-download ]]
[[ "$(as_root stat -c '%U:%G' "$storage_root/themes")" == jinmoskin:jinmoskin-download ]]
for private_directory in previews staging trash recovery; do
  [[ "$(as_root stat -c '%a' "$storage_root/$private_directory")" == 700 ]]
  [[ "$(as_root stat -c '%U:%G' "$storage_root/$private_directory")" == jinmoskin:jinmoskin-download ]]
done
as_user "$nginx_user" test ! -r "$environment_file"
as_user "$nginx_user" test ! -r "$database_path"
as_user "$nginx_user" test ! -x "$storage_root/previews"
as_user "$nginx_user" test ! -w "$storage_root"
as_user jinmoskin test -w /var/lib/jinmoskin/data
as_user jinmoskin test -w "$storage_root"

[[ "$(as_root stat -c '%U:%G:%a' "$database_path")" == jinmoskin:jinmoskin-download:600 ]]
for sqlite_sidecar in "$database_path-wal" "$database_path-shm"; do
  if as_root test -e "$sqlite_sidecar" || as_root test -L "$sqlite_sidecar"; then
    assert_real_file "$sqlite_sidecar"
    [[ "$(as_root stat -c '%U:%G:%a' "$sqlite_sidecar")" == jinmoskin:jinmoskin-download:600 ]]
  fi
done

if as_root find "$storage_root" -xdev \
  \( -type l -o -type b -o -type c -o -type p -o -type s \) -print -quit | grep -q .; then
  printf '%s\n' 'Storage contains a link, device, socket, or pipe.' >&2
  exit 1
fi
if as_root find "$storage_root" -xdev -type f -links +1 -print -quit | grep -q .; then
  printf '%s\n' 'Storage contains a hard-linked file.' >&2
  exit 1
fi

integrity="$(as_user jinmoskin sqlite3 -init /dev/null -readonly "$database_path" 'PRAGMA integrity_check;')"
[[ "$integrity" == ok ]]
foreign_key_violations="$(as_user jinmoskin sqlite3 -init /dev/null -readonly "$database_path" 'PRAGMA foreign_key_check;')"
[[ -z "$foreign_key_violations" ]]
journal_mode="$(as_user jinmoskin sqlite3 -init /dev/null -readonly "$database_path" 'PRAGMA journal_mode;')"
[[ "$journal_mode" == wal ]]
# foreign_keys, synchronous, and busy_timeout are connection-local. The exact
# root-only environment contract above and the immutable release code configure
# the live API connection; a fresh sqlite3 process cannot prove those settings.
intents="$(as_user jinmoskin sqlite3 -init /dev/null -readonly "$database_path" 'SELECT COUNT(*) FROM file_operations;')"
[[ "$intents" == 0 ]]
tables="$(as_user jinmoskin sqlite3 -init /dev/null -readonly "$database_path" \
  "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('schema_migrations','themes','theme_versions','downloads','admin_sessions','audit_log','file_operations') ORDER BY name;")"
expected_tables=$'admin_sessions\naudit_log\ndownloads\nfile_operations\nschema_migrations\ntheme_versions\nthemes'
[[ "$tables" == "$expected_tables" ]]

for transient in staging trash recovery; do
  if as_root find "$storage_root/$transient" -xdev -mindepth 1 -print -quit | grep -q .; then
    printf 'Transient directory is not empty: %s\n' "$storage_root/$transient" >&2
    exit 1
  fi
done

declare -A current_published=()
version_files="$(as_user jinmoskin sqlite3 -init /dev/null -readonly -separator $'\t' "$database_path" \
  "SELECT v.archive_path,
          CASE WHEN t.current_version_id = v.id AND t.status = 'published' AND v.status = 'published'
               THEN 'published' ELSE 'private' END,
          v.preview_path
     FROM theme_versions v JOIN themes t ON t.id = v.theme_fk
    ORDER BY v.archive_path;")"
while IFS=$'\t' read -r archive_path visibility preview_path; do
  [[ -z "$archive_path" && -z "$visibility" && -z "$preview_path" ]] && continue
  [[ "$archive_path" =~ ^themes/[a-z0-9]([a-z0-9.-]*[a-z0-9])?/[a-z0-9]([a-z0-9.-]*[a-z0-9])?/[0-9a-f]{64}\.ocskin$ ]]
  [[ "$preview_path" =~ ^previews/[a-z0-9]([a-z0-9.-]*[a-z0-9])?/[a-z0-9]([a-z0-9.-]*[a-z0-9])?/[0-9a-f]{64}\.webp$ ]]
  archive="$storage_root/$archive_path"
  preview="$storage_root/$preview_path"
  assert_real_file "$archive"
  assert_real_file "$preview"
  [[ "$(as_root stat -c '%U:%G:%a' "$preview")" == jinmoskin:jinmoskin-download:600 ]]
  case "$visibility" in
    published)
      [[ "$(as_root stat -c '%U:%G:%a' "$archive")" == jinmoskin:jinmoskin-download:640 ]]
      as_user "$nginx_user" test -r "$archive"
      as_user "$nginx_user" test ! -w "$archive"
      current_published["$archive_path"]=1
      ;;
    private)
      [[ "$(as_root stat -c '%U:%G:%a' "$archive")" == jinmoskin:jinmoskin-download:600 ]]
      as_user "$nginx_user" test ! -r "$archive"
      ;;
    *) printf '%s\n' 'Database returned an invalid archive visibility.' >&2; exit 1 ;;
  esac
done <<< "$version_files"

while IFS= read -r -d '' theme_file; do
  theme_relative="${theme_file#"$storage_root"/}"
  theme_metadata="$(as_root stat -c '%U:%G:%a' "$theme_file")"
  case "$theme_metadata" in
    jinmoskin:jinmoskin-download:600) ;;
    jinmoskin:jinmoskin-download:640)
      [[ "${current_published[$theme_relative]:-}" == 1 ]] || {
        printf 'A non-current archive is group-readable: %s\n' "$theme_relative" >&2
        exit 1
      }
      ;;
    *) printf 'Theme archive has unsafe ownership or mode: %s\n' "$theme_relative" >&2; exit 1 ;;
  esac
done < <(as_root find "$storage_root/themes" -xdev -type f -print0)

while IFS= read -r -d '' preview_file; do
  [[ "$(as_root stat -c '%U:%G:%a' "$preview_file")" == jinmoskin:jinmoskin-download:600 ]] || {
    printf '%s\n' 'A preview has unsafe ownership or mode.' >&2
    exit 1
  }
done < <(as_root find "$storage_root/previews" -xdev -type f -print0)

while IFS= read -r -d '' theme_directory; do
  [[ "$(as_root stat -c '%U:%G:%a' "$theme_directory")" == jinmoskin:jinmoskin-download:2750 ]] || {
    printf '%s\n' 'A theme directory has unsafe ownership or mode.' >&2
    exit 1
  }
done < <(as_root find "$storage_root/themes" -xdev -type d -print0)
while IFS= read -r -d '' preview_directory; do
  [[ "$(as_root stat -c '%U:%G:%a' "$preview_directory")" == jinmoskin:jinmoskin-download:700 ]] || {
    printf '%s\n' 'A preview directory has unsafe ownership or mode.' >&2
    exit 1
  }
done < <(as_root find "$storage_root/previews" -xdev -type d -print0)

permission_probe="$(as_user jinmoskin mktemp "$storage_root/recovery/mode-probe.XXXXXXXX")"
case "$permission_probe" in
  "$storage_root"/recovery/mode-probe.*) ;;
  *) printf '%s\n' 'Unsafe mode probe path.' >&2; exit 1 ;;
esac
as_root test -f "$permission_probe"
as_root test ! -L "$permission_probe"
permission_probe_mode="$(as_root stat -c '%a' "$permission_probe")"
cleanup_permission_probe
[[ "$permission_probe_mode" == 600 ]]

as_root systemctl show \
  -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemoryHigh -p MemoryMax \
  -p MemorySwapCurrent -p MemorySwapMax \
  -p TasksCurrent -p OOMPolicy --no-pager -- "$service_name"
printf '%s\n' 'JinmoSkin Linux staging verification passed.'
