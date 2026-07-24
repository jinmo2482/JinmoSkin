#!/bin/bash -p
set +x
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
SYSTEMD_PAGER='cat'
SYSTEMD_COLORS=0
export PATH LC_ALL SYSTEMD_PAGER SYSTEMD_COLORS
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH LD_PRELOAD LD_LIBRARY_PATH SYSTEMD_UNIT_PATH \
  http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY \
  CURL_HOME CURL_CA_BUNDLE SSL_CERT_FILE SSL_CERT_DIR 2>/dev/null || true
for inherited_function in \
  awk chmod chown cmp cp dirname find getent grep head id logrotate mktemp mv nginx \
  od realpath rm stat systemctl systemd-analyze tr wc; do
  unset -f "$inherited_function" 2>/dev/null || true
done

if (( EUID != 0 )); then
  printf '%s\n' 'Run the staging configuration installer as root.' >&2
  exit 1
fi
if (( $# != 1 )); then
  printf 'Usage: %s /opt/jinmoskin/runtime/node-v<version>-linux-x64/bin/node < protected-market.env\n' "$0" >&2
  exit 2
fi
if [[ -t 0 ]]; then
  printf '%s\n' 'The complete staging environment must be provided through redirected stdin.' >&2
  exit 2
fi

for required_command in \
  awk chmod chown cmp cp dirname find getent grep head id logrotate mktemp mv nginx \
  od realpath rm stat systemctl systemd-analyze tr wc; do
  command -v "$required_command" >/dev/null || {
    printf 'Required configuration installation command is missing: %s\n' "$required_command" >&2
    exit 1
  }
done

assert_root_immutable_directory() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" &&
    "$(realpath -e -- "$directory")" == "$directory" &&
    "$(stat -c '%U:%G' "$directory")" == root:root &&
    -z "$(find "$directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Trusted configuration directory is missing, linked, mutable, or not root-owned: %s\n' "$directory" >&2
    exit 1
  }
}

assert_root_immutable_file() {
  local file="$1"
  [[ -f "$file" && ! -L "$file" &&
    "$(realpath -e -- "$file")" == "$file" &&
    "$(stat -c '%U:%G' "$file")" == root:root &&
    -z "$(find "$file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Trusted configuration file is missing, linked, mutable, or not root-owned: %s\n' "$file" >&2
    exit 1
  }
}

script_path="$(realpath -e -- "${BASH_SOURCE[0]}")"
case "$script_path" in
  /opt/jinmoskin/releases/*/deploy/scripts/install-staging-config.sh) ;;
  *) printf '%s\n' 'Run this installer only from an installed immutable release.' >&2; exit 1 ;;
esac
source_release="${script_path%/deploy/scripts/install-staging-config.sh}"
[[ "$source_release" != */releases/*/* ]]
for immutable_parent in /opt /opt/jinmoskin /opt/jinmoskin/releases "$source_release"; do
  assert_root_immutable_directory "$immutable_parent"
done
if find "$source_release" -xdev \
  \( ! -user root -o -perm /022 -o -type l -o -type b -o -type c -o -type p -o -type s \) \
  -print -quit | grep -q .; then
  printf '%s\n' 'The source release is mutable, linked, special, or not wholly root-owned.' >&2
  exit 1
fi
if find "$source_release" -xdev -type f -links +1 -print -quit | grep -q .; then
  printf '%s\n' 'The source release contains a hard-linked file.' >&2
  exit 1
fi
current_release="$(realpath -e -- /opt/jinmoskin/current)"
[[ -L /opt/jinmoskin/current && "$current_release" == "$source_release" ]] || {
  printf '%s\n' 'The immutable source release must already be the inactive current release.' >&2
  exit 1
}
[[ "$(stat -c '%U' /opt/jinmoskin/current)" == root ]] || {
  printf '%s\n' 'The current release link must be root-owned.' >&2
  exit 1
}
service_state="$(systemctl is-active jinmoskin-market-staging.service 2>/dev/null || true)"
case "$service_state" in
  inactive|unknown) ;;
  *) printf 'Staging service must be inactive while installing configuration: %s\n' "$service_state" >&2; exit 1 ;;
esac

node_input="$1"
[[ -f "$node_input" && ! -L "$node_input" && -x "$node_input" ]] || {
  printf '%s\n' 'The project Node binary is missing, linked, or non-executable.' >&2
  exit 1
}
node_binary="$(realpath -e -- "$node_input")"
case "$node_binary" in
  /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node|\
  /opt/jinmoskin/runtime/node-v24.18.0-linux-x64/bin/node) ;;
  *) printf '%s\n' 'The project Node binary is outside the staging x64 allowlist.' >&2; exit 1 ;;
esac
node_version_root="$(dirname -- "$(dirname -- "$node_binary")")"
for trusted_node_directory in \
  /opt /opt/jinmoskin /opt/jinmoskin/runtime "$node_version_root" "$node_version_root/bin"; do
  assert_root_immutable_directory "$trusted_node_directory"
done
assert_root_immutable_file "$node_binary"
[[ "$("$node_binary" -p 'process.platform + ":" + process.arch')" == linux:x64 ]] || {
  printf '%s\n' 'The project Node binary does not report linux/x64.' >&2
  exit 1
}
case "$node_binary:$("$node_binary" --version)" in
  */node-v22.23.1-linux-x64/bin/node:v22.23.1|\
  */node-v24.18.0-linux-x64/bin/node:v24.18.0) ;;
  *) printf '%s\n' 'The project Node version does not match its immutable path.' >&2; exit 1 ;;
esac

helper="$source_release/deploy/scripts/linux-ops-helper.mjs"
manifest="$source_release/release-manifest.json"
assert_root_immutable_file "$helper"
assert_root_immutable_file "$manifest"
"$node_binary" "$helper" verify-release "$source_release" >/dev/null

unit_template="$source_release/deploy/systemd/jinmoskin-market-staging.service.example"
nginx_template="$source_release/deploy/nginx/jinmoskin-market-staging.conf.example"
logrotate_template="$source_release/deploy/logrotate/jinmoskin-market-staging"
for trusted_template in "$unit_template" "$nginx_template" "$logrotate_template"; do
  assert_root_immutable_file "$trusted_template"
done
[[ "$(grep -Foc '@JINMOSKIN_NODE_BINARY@' "$unit_template")" == 1 ]]

for destination_parent in \
  /run /etc /etc/jinmoskin /etc/systemd /etc/systemd/system \
  /etc/nginx /etc/nginx/conf.d /etc/logrotate.d; do
  assert_root_immutable_directory "$destination_parent"
done
nginx_user=www-data
getent passwd "$nginx_user" >/dev/null || {
  printf '%s\n' 'The expected isolated Nginx account is missing.' >&2
  exit 1
}
[[ "$(id -u "$nginx_user")" != 0 && "$nginx_user" != jinmoskin ]] || {
  printf '%s\n' 'The expected Nginx account must be a distinct non-root identity.' >&2
  exit 1
}

environment_target=/etc/jinmoskin/market.env
unit_target=/etc/systemd/system/jinmoskin-market-staging.service
nginx_target=/etc/nginx/conf.d/jinmoskin-market-staging.conf
logrotate_target=/etc/logrotate.d/jinmoskin-market-staging
targets=("$environment_target" "$unit_target" "$nginx_target" "$logrotate_target")
target_modes=(600 644 644 644)
candidates=("" "" "" "")
backups=("" "" "" "")
replaced=(0 0 0 0)
had_existing=(0 0 0 0)
input_file="$(mktemp /run/jinmoskin-market-env-input.XXXXXXXX)"
nginx_wrapper=""
nginx_dump=""
nginx_test_pid_path=/run/jinmoskin-nginx-config-test.pid
nginx_test_pid=""
logrotate_state=""
commit_started=0
completed=0

safe_remove_temporary() {
  local temporary="$1"
  [[ -n "$temporary" ]] || return 0
  case "$temporary" in
    /run/jinmoskin-market-env-input.*|/run/jinmoskin-nginx-wrapper.*|\
    /run/jinmoskin-nginx-dump.*|/run/jinmoskin-nginx-config-test.pid|\
    /run/jinmoskin-logrotate-state.*|\
    /etc/jinmoskin/.market.env.*|\
    /etc/systemd/system/.jinmoskin-market-staging.service.*|\
    /etc/nginx/conf.d/.jinmoskin-market-staging.conf.*|\
    /etc/logrotate.d/.jinmoskin-market-staging.*)
      rm -f -- "$temporary"
      ;;
    *) printf '%s\n' 'Refusing to clean an unexpected configuration path.' >&2; return 1 ;;
  esac
}

rollback_configuration() {
  local failed=0
  local index
  (( commit_started && ! completed )) || return 0
  for index in 3 2 1 0; do
    (( replaced[index] )) || continue
    if (( had_existing[index] )); then
      [[ -f "${backups[index]}" && ! -L "${backups[index]}" ]] &&
        mv -Tf -- "${backups[index]}" "${targets[index]}" || failed=1
      backups[index]=""
    else
      if [[ -e "${targets[index]}" || -L "${targets[index]}" ]]; then
        [[ -f "${targets[index]}" && ! -L "${targets[index]}" ]] &&
          rm -f -- "${targets[index]}" || failed=1
      fi
    fi
    replaced[index]=0
  done
  return "$failed"
}

finish() {
  local status=$?
  local temporary
  trap - EXIT INT TERM
  if ! rollback_configuration; then
    printf '%s\n' 'Configuration installation failed and rollback was incomplete.' >&2
    status=1
  fi
  for temporary in "$input_file" "$nginx_wrapper" "$nginx_dump" "$nginx_test_pid" \
    "$logrotate_state" \
    "${candidates[@]}" "${backups[@]}"; do
    safe_remove_temporary "$temporary" || status=1
  done
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

chmod 0600 "$input_file"
chown root:root "$input_file"
head -c 65537 >"$input_file"
input_size="$(stat -c '%s' "$input_file")"
[[ "$input_size" =~ ^[0-9]+$ && "$input_size" -ge 1 && "$input_size" -le 65536 ]] || {
  printf '%s\n' 'Staging environment input is empty or exceeds 65536 bytes.' >&2
  exit 1
}
last_byte="$(od -An -t u1 -j "$((input_size - 1))" -N 1 "$input_file" | tr -d '[:space:]')"
[[ "$last_byte" == 10 ]] || {
  printf '%s\n' 'Staging environment input must end with one newline.' >&2
  exit 1
}
non_nul_size="$(tr -d '\000' <"$input_file" | wc -c | tr -d '[:space:]')"
[[ "$non_nul_size" == "$input_size" ]] || {
  printf '%s\n' 'Staging environment input contains a NUL byte.' >&2
  exit 1
}
if grep -q $'\r' "$input_file"; then
  printf '%s\n' 'Staging environment input must use LF line endings.' >&2
  exit 1
fi

allowed_keys=(
  JINMOSKIN_ADMIN_PASSWORD_HASH
  JINMOSKIN_SESSION_SECRET
  JINMOSKIN_DATABASE_PATH
  JINMOSKIN_STORAGE_PATH
  JINMOSKIN_PUBLIC_ORIGIN
  JINMOSKIN_API_HOST
  JINMOSKIN_API_PORT
  JINMOSKIN_TRUST_PROXY
  JINMOSKIN_SECURE_COOKIES
  JINMOSKIN_X_ACCEL_REDIRECT
  JINMOSKIN_COMMERCIAL_ASSETS_PATH
  JINMOSKIN_SESSION_TTL_SECONDS
  JINMOSKIN_SESSION_CLEANUP_SECONDS
  JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS
  JINMOSKIN_LOG_LEVEL
)
declare -A environment_values=()
while IFS= read -r environment_line; do
  [[ -n "$environment_line" && ${#environment_line} -le 4096 && "$environment_line" == *=* ]] || {
    printf '%s\n' 'Every staging environment line must be one bounded KEY=VALUE assignment.' >&2
    exit 1
  }
  environment_key="${environment_line%%=*}"
  environment_value="${environment_line#*=}"
  case "$environment_key" in
    JINMOSKIN_ADMIN_PASSWORD_HASH|JINMOSKIN_SESSION_SECRET|\
    JINMOSKIN_DATABASE_PATH|JINMOSKIN_STORAGE_PATH|JINMOSKIN_PUBLIC_ORIGIN|\
    JINMOSKIN_API_HOST|JINMOSKIN_API_PORT|JINMOSKIN_TRUST_PROXY|\
    JINMOSKIN_SECURE_COOKIES|JINMOSKIN_X_ACCEL_REDIRECT|\
    JINMOSKIN_COMMERCIAL_ASSETS_PATH|JINMOSKIN_SESSION_TTL_SECONDS|\
    JINMOSKIN_SESSION_CLEANUP_SECONDS|JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS|\
    JINMOSKIN_LOG_LEVEL) ;;
    *) printf 'Staging environment contains a forbidden key: %s\n' "$environment_key" >&2; exit 1 ;;
  esac
  [[ -z "${environment_values[$environment_key]+present}" ]] || {
    printf 'Staging environment contains a duplicate key: %s\n' "$environment_key" >&2
    exit 1
  }
  [[ -n "$environment_value" ]] || {
    printf 'Staging environment contains an empty value for: %s\n' "$environment_key" >&2
    exit 1
  }
  environment_values["$environment_key"]="$environment_value"
done <"$input_file"
[[ "${#environment_values[@]}" == "${#allowed_keys[@]}" ]] || {
  printf '%s\n' 'Staging environment does not contain the exact required key set.' >&2
  exit 1
}
for required_key in "${allowed_keys[@]}"; do
  [[ -n "${environment_values[$required_key]+present}" ]] || {
    printf 'Staging environment is missing required key: %s\n' "$required_key" >&2
    exit 1
  }
done

[[ "${environment_values[JINMOSKIN_ADMIN_PASSWORD_HASH]}" =~ ^scrypt\$v=1\$N=32768,r=8,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$ ]] || {
  printf '%s\n' 'Administrator password hash is not the expected staging scrypt format.' >&2
  exit 1
}
[[ "${environment_values[JINMOSKIN_SESSION_SECRET]}" =~ ^[A-Za-z0-9_-]{32,256}$ ]] || {
  printf '%s\n' 'Session secret must be 32-256 bytes of base64url-safe text.' >&2
  exit 1
}
declare -A fixed_values=(
  [JINMOSKIN_DATABASE_PATH]='/var/lib/jinmoskin/data/jinmoskin.sqlite'
  [JINMOSKIN_STORAGE_PATH]='/var/lib/jinmoskin/storage'
  [JINMOSKIN_PUBLIC_ORIGIN]='http://127.0.0.1:18080'
  [JINMOSKIN_API_HOST]='127.0.0.1'
  [JINMOSKIN_API_PORT]='3000'
  [JINMOSKIN_TRUST_PROXY]='127.0.0.1'
  [JINMOSKIN_SECURE_COOKIES]='false'
  [JINMOSKIN_X_ACCEL_REDIRECT]='true'
  [JINMOSKIN_COMMERCIAL_ASSETS_PATH]='/opt/jinmoskin/current/config/commercial-assets.json'
  [JINMOSKIN_SESSION_TTL_SECONDS]='43200'
  [JINMOSKIN_SESSION_CLEANUP_SECONDS]='300'
  [JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS]='5000'
  [JINMOSKIN_LOG_LEVEL]='info'
)
for fixed_key in "${!fixed_values[@]}"; do
  [[ "${environment_values[$fixed_key]}" == "${fixed_values[$fixed_key]}" ]] || {
    printf 'Staging environment value violates the fixed isolation contract: %s\n' "$fixed_key" >&2
    exit 1
  }
done

candidates[0]="$(mktemp /etc/jinmoskin/.market.env.XXXXXXXX)"
candidates[1]="$(mktemp /etc/systemd/system/.jinmoskin-market-staging.service.XXXXXXXX)"
candidates[2]="$(mktemp /etc/nginx/conf.d/.jinmoskin-market-staging.conf.XXXXXXXX)"
candidates[3]="$(mktemp /etc/logrotate.d/.jinmoskin-market-staging.XXXXXXXX)"

{
  for environment_key in "${allowed_keys[@]}"; do
    printf '%s=%s\n' "$environment_key" "${environment_values[$environment_key]}"
  done
} >"${candidates[0]}"
awk -v node="$node_binary" '{
  sub(/@JINMOSKIN_NODE_BINARY@/, node)
  print
}' "$unit_template" >"${candidates[1]}"
cp --no-dereference --reflink=never --sparse=never --no-preserve=all -- \
  "$nginx_template" "${candidates[2]}"
cp --no-dereference --reflink=never --sparse=never --no-preserve=all -- \
  "$logrotate_template" "${candidates[3]}"

for index in 0 1 2 3; do
  chown root:root "${candidates[index]}"
  chmod "${target_modes[index]}" "${candidates[index]}"
  [[ -f "${candidates[index]}" && ! -L "${candidates[index]}" ]]
done
[[ "$(grep -Foc '@JINMOSKIN_NODE_BINARY@' "${candidates[1]}")" == 0 ]]
[[ "$(grep -Fxc "ExecStart=$node_binary apps/market-api/dist/cli.js" "${candidates[1]}")" == 1 ]]
[[ "$(grep -Fxc '    listen 127.0.0.1:8080 default_server;' "${candidates[2]}")" == 1 ]]
if grep -Eq '(^|[^0-9])(0\.0\.0\.0|\[::\])([^0-9]|$)' "${candidates[2]}"; then
  printf '%s\n' 'Rendered Nginx configuration contains a wildcard listener.' >&2
  exit 1
fi

[[ ! -e "$nginx_test_pid_path" && ! -L "$nginx_test_pid_path" ]] || {
  printf '%s\n' 'The isolated Nginx syntax-test PID path is already occupied.' >&2
  exit 1
}
nginx_test_pid="$nginx_test_pid_path"
nginx_wrapper="$(mktemp /run/jinmoskin-nginx-wrapper.XXXXXXXX)"
chmod 0600 "$nginx_wrapper"
{
  printf 'pid %s;\n' "$nginx_test_pid"
  printf '%s\n' 'error_log /dev/null emerg;'
  printf '%s\n' 'events {}'
  printf 'http { include %s; }\n' "${candidates[2]}"
} >"$nginx_wrapper"
if ! nginx -t -q -p / -c "$nginx_wrapper" >/dev/null 2>&1; then
  printf '%s\n' 'Rendered isolated Nginx configuration failed syntax validation.' >&2
  exit 1
fi
safe_remove_temporary "$nginx_test_pid"
nginx_test_pid=""
logrotate_state="$(mktemp /run/jinmoskin-logrotate-state.XXXXXXXX)"
if ! logrotate --debug --state "$logrotate_state" "${candidates[3]}" >/dev/null 2>&1; then
  printf '%s\n' 'Rendered logrotate configuration failed syntax validation.' >&2
  exit 1
fi

for index in 0 1 2 3; do
  if [[ -e "${targets[index]}" || -L "${targets[index]}" ]]; then
    [[ -f "${targets[index]}" && ! -L "${targets[index]}" &&
      "$(realpath -e -- "${targets[index]}")" == "${targets[index]}" &&
      "$(stat -c '%U:%G' "${targets[index]}")" == root:root &&
      -z "$(find "${targets[index]}" -maxdepth 0 -perm /022 -print -quit)" ]] || {
      printf 'Existing configuration target is unsafe: %s\n' "${targets[index]}" >&2
      exit 1
    }
    had_existing[index]=1
  fi
done

commit_started=1
for index in 0 1 2 3; do
  if (( had_existing[index] )) &&
    [[ "$(stat -c '%a' "${targets[index]}")" == "${target_modes[index]}" ]] &&
    cmp -s -- "${candidates[index]}" "${targets[index]}"; then
    safe_remove_temporary "${candidates[index]}"
    candidates[index]=""
    continue
  fi
  if (( had_existing[index] )); then
    case "$index" in
      0) backups[index]="$(mktemp /etc/jinmoskin/.market.env.rollback.XXXXXXXX)" ;;
      1) backups[index]="$(mktemp /etc/systemd/system/.jinmoskin-market-staging.service.rollback.XXXXXXXX)" ;;
      2) backups[index]="$(mktemp /etc/nginx/conf.d/.jinmoskin-market-staging.conf.rollback.XXXXXXXX)" ;;
      3) backups[index]="$(mktemp /etc/logrotate.d/.jinmoskin-market-staging.rollback.XXXXXXXX)" ;;
    esac
    cp --no-dereference --reflink=never --preserve=mode,ownership,timestamps -- \
      "${targets[index]}" "${backups[index]}"
  fi
  replaced[index]=1
  mv -Tf -- "${candidates[index]}" "${targets[index]}"
  candidates[index]=""
done

for index in 0 1 2 3; do
  [[ -f "${targets[index]}" && ! -L "${targets[index]}" &&
    "$(stat -c '%U:%G:%a' "${targets[index]}")" == "root:root:${target_modes[index]}" ]] || {
    printf 'Installed configuration has unsafe metadata: %s\n' "${targets[index]}" >&2
    exit 1
  }
done
if ! systemd-analyze verify -- "$unit_target" >/dev/null 2>&1; then
  printf '%s\n' 'Installed staging systemd unit failed validation.' >&2
  exit 1
fi
nginx_dump="$(mktemp /run/jinmoskin-nginx-dump.XXXXXXXX)"
if ! nginx -T >"$nginx_dump" 2>&1; then
  printf '%s\n' 'Installed Nginx configuration failed global validation.' >&2
  exit 1
fi
grep -Fq "# configuration file $nginx_target:" "$nginx_dump" || {
  printf '%s\n' 'The installed staging Nginx configuration is not included by nginx.conf.' >&2
  exit 1
}
if ! logrotate --debug --state "$logrotate_state" "$logrotate_target" >/dev/null 2>&1; then
  printf '%s\n' 'Installed logrotate configuration failed validation.' >&2
  exit 1
fi

completed=1
printf '%s\n' 'Installed verified JinmoSkin staging environment, systemd, Nginx, and logrotate configuration.'
printf '%s\n' 'No service was enabled, started, restarted, or reloaded.'
