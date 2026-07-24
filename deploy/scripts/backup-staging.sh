#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH 2>/dev/null || true
for inherited_function in \
  chmod chown dirname find grep install mktemp mv realpath rm sha256sum sqlite3 stat systemctl; do
  unset -f "$inherited_function" 2>/dev/null || true
done

service_name=jinmoskin-market-staging.service
database_path=/var/lib/jinmoskin/data/jinmoskin.sqlite
storage_root=/var/lib/jinmoskin/storage
backup_root=/var/backups/jinmoskin-staging

if (( EUID != 0 )); then
  printf '%s\n' 'Run the staging backup as root.' >&2
  exit 1
fi
if (( $# != 1 )); then
  printf 'Usage: %s /var/backups/jinmoskin-staging/<backup-id>\n' "$0" >&2
  exit 2
fi

destination="$1"
script_directory="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
helper="$script_directory/linux-ops-helper.mjs"
for command in chmod chown dirname find grep install mktemp mv realpath rm sha256sum sqlite3 stat systemctl; do
  command -v "$command" >/dev/null || {
    printf 'Required backup command is missing: %s\n' "$command" >&2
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
node_command="${JINMOSKIN_NODE_BINARY:-$(command -v node || true)}"
[[ -n "$node_command" && "$node_command" == /* && "$node_command" != *..* ]] || {
  printf '%s\n' 'A trusted Node executable is required for backup validation.' >&2
  exit 1
}
node_binary="$(realpath -e -- "$node_command")"
assert_trusted_file_and_ancestors "$node_binary"
[[ "$node_binary" =~ ^(/usr(/local)?/bin/node|/opt/jinmoskin/runtime/node-v(22\.23\.1|24\.18\.0)-linux-(x64|arm64)/bin/node)$ &&
  -f "$node_binary" && ! -L "$node_binary" && -x "$node_binary" &&
  "$(stat -c '%U' "$node_binary")" == root &&
  -z "$(find "$node_binary" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The Node executable is outside the trusted runtime allowlist.' >&2
  exit 1
}
case "$("$node_binary" --version)" in v22.23.1|v24.18.0) ;; *)
  printf '%s\n' 'The Node runtime has not been validated for staging operations.' >&2; exit 1 ;;
esac
[[ -f "$helper" && ! -L "$helper" ]] || {
  printf '%s\n' 'The Linux operations helper is missing or unsafe.' >&2
  exit 1
}
helper="$(realpath -e -- "$helper")"
assert_trusted_file_and_ancestors "$helper"
[[ "$(stat -c '%U' "$helper")" == root && -z "$(find "$helper" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The Linux operations helper must be root-owned and immutable to other users.' >&2
  exit 1
}
"$node_binary" "$helper" validate-path backup "$destination" >/dev/null
[[ "$(dirname -- "$destination")" == "$backup_root" ]] || {
  printf '%s\n' 'Backup destination is outside the staging backup allowlist.' >&2
  exit 2
}

assert_real_directory() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" && "$(realpath -e -- "$directory")" == "$directory" ]] || {
    printf 'Required directory is unsafe: %s\n' "$directory" >&2
    exit 1
  }
}

assert_root_backup_directory() {
  local directory="$1"
  assert_real_directory "$directory"
  [[ "$(stat -c '%U:%G' "$directory")" == root:root &&
    -z "$(find "$directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Backup parent must be root-owned and immutable to other users: %s\n' "$directory" >&2
    exit 1
  }
}

assert_root_backup_directory /var
if [[ -e /var/backups || -L /var/backups ]]; then
  assert_root_backup_directory /var/backups
else
  install -d -o root -g root -m 0700 /var/backups
  assert_root_backup_directory /var/backups
fi
if [[ -e "$backup_root" || -L "$backup_root" ]]; then
  assert_root_backup_directory "$backup_root"
else
  install -d -o root -g root -m 0700 "$backup_root"
  assert_root_backup_directory "$backup_root"
fi
[[ ! -e "$destination" && ! -L "$destination" ]] || {
  printf '%s\n' 'Backup destination already exists; refusing to overwrite it.' >&2
  exit 1
}

assert_real_directory /var/lib/jinmoskin/data
assert_real_directory "$storage_root"
for required_directory in themes previews staging trash recovery; do
  assert_real_directory "$storage_root/$required_directory"
done
[[ -f "$database_path" && ! -L "$database_path" &&
  "$(realpath -e -- "$database_path")" == "$database_path" ]] || {
  printf '%s\n' 'The staging database is missing or is not a safe regular file.' >&2
  exit 1
}

unsafe_storage_entry="$(find "$storage_root" -xdev \
  \( -type l -o -type b -o -type c -o -type p -o -type s \) -print -quit)"
[[ -z "$unsafe_storage_entry" ]] || {
  printf '%s\n' 'Storage contains a symbolic link, device, socket, or pipe.' >&2
  exit 1
}

work_directory="$backup_root/work-$$-$RANDOM"
state_directory="$(mktemp -d /run/jinmoskin-backup.XXXXXXXX)"
inventory_path="$state_directory/versions.json"
service_was_active=0
service_changed=0
committed=0

cleanup_partial() {
  if [[ -n "${work_directory:-}" && "$work_directory" == "$backup_root"/work-* &&
    -d "$work_directory" && ! -L "$work_directory" ]]; then
    rm -rf --one-file-system -- "$work_directory"
  fi
  if [[ -n "${state_directory:-}" && "$state_directory" == /run/jinmoskin-backup.* &&
    -d "$state_directory" && ! -L "$state_directory" ]]; then
    rm -rf --one-file-system -- "$state_directory"
  fi
}

restore_service_state() {
  local failed=0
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
  if ! restore_service_state; then
    printf '%s\n' 'Failed to restore the original staging service state.' >&2
    status=1
  fi
  if (( ! committed )); then cleanup_partial; else
    if [[ -d "$state_directory" && ! -L "$state_directory" ]]; then
      rm -rf --one-file-system -- "$state_directory"
    fi
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

service_state="$(systemctl is-active "$service_name" 2>/dev/null || true)"
case "$service_state" in
  active) service_was_active=1 ;;
  inactive) service_was_active=0 ;;
  *) printf 'Staging service is in an unsafe state for backup: %s\n' "$service_state" >&2; exit 1 ;;
esac

if (( service_was_active )); then
  service_changed=1
  systemctl stop "$service_name"
  [[ "$(systemctl is-active "$service_name" 2>/dev/null || true)" == inactive ]] || {
    printf '%s\n' 'Staging API did not stop cleanly.' >&2
    exit 1
  }
fi

# The API remains paused for this consistency window. SQLite is always copied
# through its backup API; the active database file is never copied directly.
intent_count="$(sqlite3 -init /dev/null -readonly "$database_path" 'SELECT COUNT(*) FROM file_operations;')"
[[ "$intent_count" == 0 ]] || {
  printf '%s\n' 'Durable file operations are pending; backup refused.' >&2
  exit 1
}
for transient in "$storage_root/staging" "$storage_root/trash" "$storage_root/recovery"; do
  if find "$transient" -xdev -mindepth 1 -print -quit | grep -q .; then
    printf '%s\n' 'A transient storage directory is not empty; backup refused.' >&2
    exit 1
  fi
done

install -d -o root -g root -m 0700 "$work_directory"
install -d -o root -g root -m 0700 "$work_directory/database"
work_database="$work_directory/database/jinmoskin.sqlite"
sqlite3 -init /dev/null "$database_path" ".backup '$work_database'"
# The backup API copies the live database's WAL journal setting. Normalize only
# the offline copy before hashing it so read-only validation cannot leave
# undeclared -wal/-shm sidecars in the exact backup tree.
backup_journal_mode="$(sqlite3 -init /dev/null "$work_database" 'PRAGMA journal_mode=DELETE;')"
[[ "$backup_journal_mode" == delete ]] || {
  printf '%s\n' 'SQLite backup journal-mode normalization failed.' >&2
  exit 1
}
for backup_sidecar in "$work_database-wal" "$work_database-shm" "$work_database-journal"; do
  [[ ! -e "$backup_sidecar" && ! -L "$backup_sidecar" ]] || {
    printf '%s\n' 'SQLite backup retained an undeclared sidecar.' >&2
    exit 1
  }
done
[[ "$(sqlite3 -init /dev/null -readonly "$work_database" 'PRAGMA integrity_check;')" == ok ]] || {
  printf '%s\n' 'SQLite backup integrity verification failed.' >&2
  exit 1
}
foreign_key_errors="$(sqlite3 -init /dev/null -readonly "$work_database" 'PRAGMA foreign_keys=ON; PRAGMA foreign_key_check;')"
[[ -z "$foreign_key_errors" ]] || {
  printf '%s\n' 'SQLite backup foreign-key verification failed.' >&2
  exit 1
}

sqlite3 -init /dev/null -readonly -json "$work_database" \
  'SELECT id, archive_path AS archivePath, archive_sha256 AS archiveSha256,
          archive_size AS archiveSize, preview_path AS previewPath,
          preview_sha256 AS previewSha256, preview_size AS previewSize
     FROM theme_versions ORDER BY id;' >"$inventory_path"
if [[ ! -s "$inventory_path" ]]; then printf '%s\n' '[]' >"$inventory_path"; fi

"$node_binary" "$helper" create-backup "$storage_root" "$work_directory" "$inventory_path"
(
  cd -- "$work_directory"
  sha256sum manifest.json >manifest.json.sha256
)
"$node_binary" "$helper" verify-backup "$work_directory" >/dev/null

chown -R root:root "$work_directory"
find "$work_directory" -xdev -type d -exec chmod 0700 {} +
find "$work_directory" -xdev -type f -exec chmod 0600 {} +

if (( service_was_active )); then
  systemctl start "$service_name"
  systemctl is-active --quiet "$service_name"
  service_changed=0
fi

mv -T -- "$work_directory" "$destination"
committed=1
printf 'Verified staging backup created: %s\n' "$destination"
