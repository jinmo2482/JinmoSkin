#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0027
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
NO_PROXY=127.0.0.1,localhost
no_proxy="$NO_PROXY"
export PATH LC_ALL NO_PROXY no_proxy
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH CURL_HOME CURL_CA_BUNDLE SSL_CERT_FILE SSL_CERT_DIR \
  http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY 2>/dev/null || true
for inherited_function in \
  chown curl dirname find ln mktemp mv readlink realpath rm runuser sleep sqlite3 stat systemctl; do
  unset -f "$inherited_function" 2>/dev/null || true
done

service_name=jinmoskin-market-staging.service
release_root=/opt/jinmoskin/releases
current_link=/opt/jinmoskin/current
database_path=/var/lib/jinmoskin/data/jinmoskin.sqlite

if (( EUID != 0 )); then
  printf '%s\n' 'Run the release switch as root.' >&2
  exit 1
fi
if (( $# != 2 )); then
  printf 'Usage: %s <--activate|--rollback> /opt/jinmoskin/releases/<release-id>\n' "$0" >&2
  exit 2
fi

mode="$1"
target_release="$2"
case "$mode" in
  --activate|--rollback) ;;
  *) printf '%s\n' 'Release mode must be explicit: --activate or --rollback.' >&2; exit 2 ;;
esac

script_directory="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
helper="$script_directory/linux-ops-helper.mjs"
node_command="${JINMOSKIN_NODE_BINARY:-$(command -v node || true)}"
[[ -n "$node_command" && "$node_command" == /* && "$node_command" != *..* ]] || {
  printf '%s\n' 'A trusted Node executable is required for release validation.' >&2
  exit 1
}
node_binary="$(realpath -e -- "$node_command")"
[[ "$node_binary" =~ ^(/usr(/local)?/bin/node|/opt/jinmoskin/runtime/node-v(22\.23\.1|24\.18\.0)-linux-(x64|arm64)/bin/node)$ &&
  -f "$node_binary" && ! -L "$node_binary" && -x "$node_binary" ]] || {
  printf '%s\n' 'The Node executable is outside the trusted runtime allowlist.' >&2
  exit 1
}
[[ -f "$helper" && ! -L "$helper" ]] || {
  printf '%s\n' 'The Linux operations helper is missing or unsafe.' >&2
  exit 1
}

for command in chown curl dirname find ln mktemp mv readlink realpath rm runuser sleep sqlite3 stat systemctl; do
  command -v "$command" >/dev/null || {
    printf 'Required release command is missing: %s\n' "$command" >&2
    exit 1
  }
done

assert_trusted_file_and_ancestors() {
  local trusted_file="$1"
  local trusted_directory
  [[ -f "$trusted_file" && ! -L "$trusted_file" &&
    "$(stat -c '%U' "$trusted_file")" == root &&
    -z "$(find "$trusted_file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Trusted operations file is mutable or not root-owned: %s\n' "$trusted_file" >&2
    exit 1
  }
  trusted_directory="$(dirname -- "$trusted_file")"
  while :; do
    [[ -d "$trusted_directory" && ! -L "$trusted_directory" &&
      "$(realpath -e -- "$trusted_directory")" == "$trusted_directory" &&
      "$(stat -c '%U' "$trusted_directory")" == root &&
      -z "$(find "$trusted_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
      printf 'Trusted operations path has a mutable ancestor: %s\n' "$trusted_directory" >&2
      exit 1
    }
    [[ "$trusted_directory" == / ]] && break
    trusted_directory="$(dirname -- "$trusted_directory")"
  done
}
script_path="$(realpath -e -- "${BASH_SOURCE[0]}")"
assert_trusted_file_and_ancestors "$script_path"

[[ "$(stat -c '%U' "$node_binary")" == root &&
  -z "$(find "$node_binary" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The Node executable must be root-owned and immutable to other users.' >&2
  exit 1
}
assert_trusted_file_and_ancestors "$node_binary"
case "$("$node_binary" --version)" in v22.23.1|v24.18.0) ;; *)
  printf '%s\n' 'The Node runtime has not been validated for staging operations.' >&2; exit 1 ;;
esac
[[ "$(stat -c '%U' "$helper")" == root && -z "$(find "$helper" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The Linux operations helper must be root-owned and immutable to other users.' >&2
  exit 1
}
helper="$(realpath -e -- "$helper")"
assert_trusted_file_and_ancestors "$helper"

for directory in /opt /opt/jinmoskin "$release_root"; do
  [[ -d "$directory" && ! -L "$directory" && "$(realpath -e -- "$directory")" == "$directory" &&
    "$(stat -c '%U' "$directory")" == root &&
    -z "$(find "$directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Release directory is unsafe: %s\n' "$directory" >&2
    exit 1
  }
done

assert_immutable_release() {
  local release="$1"
  local unsafe_entry
  "$node_binary" "$helper" validate-path release "$release" >/dev/null
  [[ -d "$release" && ! -L "$release" && "$(realpath -e -- "$release")" == "$release" ]] || {
    printf '%s\n' 'Release is missing or contains a symbolic-link ancestor.' >&2
    exit 1
  }
  unsafe_entry="$(find "$release" -xdev \
    \( -type l -o -type b -o -type c -o -type p -o -type s \) -print -quit)"
  [[ -z "$unsafe_entry" ]] || {
    printf '%s\n' 'Release contains a symbolic link, device, socket, or pipe.' >&2
    exit 1
  }
  unsafe_entry="$(find "$release" -xdev -type f -links +1 -print -quit)"
  [[ -z "$unsafe_entry" ]] || {
    printf '%s\n' 'Release contains a hard-linked file.' >&2
    exit 1
  }
  unsafe_entry="$(find "$release" -xdev ! -user root -print -quit)"
  [[ -z "$unsafe_entry" ]] || {
    printf '%s\n' 'Every release entry must be owned by root.' >&2
    exit 1
  }
  unsafe_entry="$(find "$release" -xdev -perm /022 -print -quit)"
  [[ -z "$unsafe_entry" ]] || {
    printf '%s\n' 'Release entries must not be group- or world-writable.' >&2
    exit 1
  }
  runuser -u jinmoskin -- test ! -w "$release" || {
    printf '%s\n' 'The API service account can modify the release.' >&2
    exit 1
  }
  [[ -f "$release/release-manifest.json" && ! -L "$release/release-manifest.json" ]] || {
    printf '%s\n' 'The root release-manifest.json is required.' >&2
    exit 1
  }
  "$node_binary" "$helper" verify-release "$release" >/dev/null
}

assert_immutable_release "$target_release"

old_release=""
current_existed=0
if [[ -L "$current_link" ]]; then
  old_release="$(realpath -e -- "$current_link")"
  assert_immutable_release "$old_release"
  current_existed=1
elif [[ -e "$current_link" ]]; then
  printf '%s\n' 'Current release path exists but is not a symbolic link.' >&2
  exit 1
elif [[ "$mode" == --rollback ]]; then
  printf '%s\n' 'Rollback requires an existing current release.' >&2
  exit 1
fi
if [[ "$mode" == --rollback && "$target_release" == "$old_release" ]]; then
  printf '%s\n' 'Rollback target must differ from the current release.' >&2
  exit 2
fi
if [[ "$target_release" == "$old_release" ]]; then
  printf '%s\n' 'Target release is already current and remains verified.'
  exit 0
fi

service_state="$(systemctl is-active "$service_name" 2>/dev/null || true)"
case "$service_state" in
  active) service_was_active=1 ;;
  inactive) service_was_active=0 ;;
  *) printf 'Staging service is in an unsafe state for switching: %s\n' "$service_state" >&2; exit 1 ;;
esac

bootstrap_mode=0
if (( ! current_existed )); then
  (( service_was_active == 0 )) || {
    printf '%s\n' 'First activation requires the staging service to be inactive.' >&2
    exit 1
  }
  for database_entry in "$database_path" "$database_path-wal" "$database_path-shm"; do
    [[ ! -e "$database_entry" && ! -L "$database_entry" ]] || {
      printf '%s\n' 'First activation requires a completely absent staging database.' >&2
      exit 1
    }
  done
  bootstrap_mode=1
else
  [[ -f "$database_path" && ! -L "$database_path" &&
    "$(realpath -e -- "$database_path")" == "$database_path" ]] || {
    printf '%s\n' 'The live staging database is missing or unsafe.' >&2
    exit 1
  }
fi

state_directory=""
migration_inventory=""
temporary_link="/opt/jinmoskin/.current-$$-$RANDOM"
link_switched=0
completed=0
service_changed=0

atomic_link() {
  local release="$1"
  [[ "$release" == /opt/jinmoskin/releases/* && "$temporary_link" == /opt/jinmoskin/.current-* ]] || return 1
  [[ ! -e "$temporary_link" && ! -L "$temporary_link" ]] || return 1
  ln -s -- "$release" "$temporary_link"
  chown -h root:root "$temporary_link"
  mv -Tf -- "$temporary_link" "$current_link"
}

restore_after_failure() {
  local failed=0
  if (( service_changed && service_was_active )); then
    systemctl stop "$service_name" >/dev/null 2>&1 || failed=1
  fi
  if (( link_switched && ! completed )); then
    if (( current_existed )); then
      atomic_link "$old_release" || failed=1
    elif [[ -L "$current_link" && "$(readlink -f -- "$current_link" || true)" == "$target_release" ]]; then
      rm -f -- "$current_link" || failed=1
    else
      failed=1
    fi
  fi
  if (( service_changed )); then
    if (( service_was_active )); then
      systemctl start "$service_name" >/dev/null 2>&1 || failed=1
    else
      systemctl stop "$service_name" >/dev/null 2>&1 || failed=1
    fi
  fi
  return "$failed"
}

finish() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -L "$temporary_link" ]]; then rm -f -- "$temporary_link"; fi
  if ! restore_after_failure; then
    printf '%s\n' 'Release switch failed and automatic state restoration was incomplete.' >&2
    status=1
  fi
  if [[ -n "$state_directory" && -d "$state_directory" && ! -L "$state_directory" &&
    "$state_directory" == /run/jinmoskin-switch.* ]]; then
    rm -rf --one-file-system -- "$state_directory"
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

if (( ! bootstrap_mode )); then
  state_directory="$(mktemp -d /run/jinmoskin-switch.XXXXXXXX)"
  migration_inventory="$state_directory/migrations.json"
  sqlite3 -init /dev/null -readonly -json "$database_path" \
    'SELECT version, name, checksum FROM schema_migrations ORDER BY version;' >"$migration_inventory"
  if [[ ! -s "$migration_inventory" ]]; then printf '%s\n' '[]' >"$migration_inventory"; fi
  # This is a read-only compatibility check. The switch script never invokes a
  # migration and never rewrites or removes database or storage content.
  "$node_binary" "$helper" check-migrations "$target_release" "$migration_inventory" >/dev/null
fi

if (( service_was_active )); then
  service_changed=1
  systemctl stop "$service_name"
fi

atomic_link "$target_release"
link_switched=1

if (( service_was_active )); then
  systemctl start "$service_name"
  healthy=0
  # A constrained shared staging host can spend more than 15 seconds loading
  # native dependencies and reconciling storage even when the release is
  # healthy. Keep this bounded, but allow a conservative 30-second window.
  for _attempt in {1..30}; do
    if systemctl is-active --quiet "$service_name" &&
      curl --disable --fail --silent --show-error --max-time 2 \
      http://127.0.0.1:3000/api/health >/dev/null; then
      healthy=1
      break
    fi
    sleep 1
  done
  (( healthy == 1 )) || {
    printf '%s\n' 'Target release failed its loopback health check.' >&2
    exit 1
  }
  systemctl is-active --quiet "$service_name"
  completed=1
  service_changed=0
else
  completed=1
fi
action=activated
if [[ "$mode" == --rollback ]]; then action='rolled back'; fi
printf 'Staging release %s: %s\n' "$action" "$target_release"
