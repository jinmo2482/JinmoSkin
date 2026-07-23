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
  chmod chown dirname find getent grep install realpath rm sqlite3 stat; do
  unset -f "$inherited_function" 2>/dev/null || true
done

if (( EUID != 0 )); then
  printf '%s\n' 'Run the staging restore as root.' >&2
  exit 1
fi
if (( $# != 2 )); then
  printf 'Usage: %s /var/backups/jinmoskin-staging/<backup-id> /var/lib/jinmoskin-restore-<restore-id>\n' "$0" >&2
  exit 2
fi

backup_path="$1"
restore_path="$2"
backup_root=/var/backups/jinmoskin-staging
script_directory="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
helper="$script_directory/linux-ops-helper.mjs"
for command in chmod chown dirname find getent grep install realpath rm sqlite3 stat; do
  command -v "$command" >/dev/null || {
    printf 'Required restore command is missing: %s\n' "$command" >&2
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
  printf '%s\n' 'A trusted Node executable is required for restore validation.' >&2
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

"$node_binary" "$helper" validate-path backup "$backup_path" >/dev/null
"$node_binary" "$helper" validate-path restore "$restore_path" >/dev/null
[[ "$(dirname -- "$backup_path")" == "$backup_root" ]] || {
  printf '%s\n' 'Backup source is outside its allowlist.' >&2
  exit 2
}
[[ "$restore_path" != /var/lib/jinmoskin && "$restore_path" != /var/lib/jinmoskin/* ]] || {
  printf '%s\n' 'Restore must never target the live staging data tree.' >&2
  exit 2
}

getent passwd jinmoskin >/dev/null || {
  printf '%s\n' 'The dedicated JinmoSkin service user is missing.' >&2
  exit 1
}
getent group jinmoskin-download >/dev/null || {
  printf '%s\n' 'The dedicated JinmoSkin download group is missing.' >&2
  exit 1
}

assert_root_immutable_directory() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" &&
    "$(realpath -e -- "$directory")" == "$directory" &&
    "$(stat -c '%U' "$directory")" == root &&
    -z "$(find "$directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Required restore directory is missing, linked, non-root-owned, or mutable: %s\n' "$directory" >&2
    exit 1
  }
}

assert_root_immutable_directory /var
assert_root_immutable_directory /var/backups
assert_root_immutable_directory "$backup_root"
assert_root_immutable_directory "$backup_path"
assert_root_immutable_directory /var/lib

if find "$backup_path" -xdev \
  \( ! -user root -o -perm /022 -o -type l -o -type b -o -type c -o -type p -o -type s \) \
  -print -quit | grep -q .; then
  printf '%s\n' 'Backup tree is mutable, linked, special, or not wholly root-owned.' >&2
  exit 1
fi
if find "$backup_path" -xdev -type f -links +1 -print -quit | grep -q .; then
  printf '%s\n' 'Backup tree contains a hard-linked file.' >&2
  exit 1
fi
backup_device="$(stat -c '%d' "$backup_path")"
while IFS= read -r -d '' backup_entry; do
  [[ "$(stat -c '%d' "$backup_entry")" == "$backup_device" ]] || {
    printf '%s\n' 'Backup tree crosses a filesystem boundary.' >&2
    exit 1
  }
done < <(find "$backup_path" -xdev -print0)
[[ ! -e "$restore_path" && ! -L "$restore_path" ]] || {
  printf '%s\n' 'Restore target must be a brand-new path.' >&2
  exit 1
}

# Verification happens before creating the destination. It checks the detached
# manifest hash, every database/storage hash, and all filesystem entry types.
"$node_binary" "$helper" verify-backup "$backup_path" >/dev/null

created=0
completed=0
cleanup_restore() {
  local status=$?
  trap - EXIT INT TERM
  if (( created && ! completed )) && [[ "$restore_path" == /var/lib/jinmoskin-restore-* &&
    -d "$restore_path" && ! -L "$restore_path" ]]; then
    rm -rf --one-file-system -- "$restore_path"
  fi
  exit "$status"
}
trap cleanup_restore EXIT
trap 'exit 130' INT TERM

install -d -o root -g root -m 0700 "$restore_path"
created=1
"$node_binary" "$helper" restore-copy "$backup_path" "$restore_path"

restored_database="$restore_path/data/jinmoskin.sqlite"
[[ -f "$restored_database" && ! -L "$restored_database" ]] || {
  printf '%s\n' 'Restored database has an unsafe filesystem type.' >&2
  exit 1
}
[[ "$(sqlite3 -init /dev/null -readonly "$restored_database" 'PRAGMA integrity_check;')" == ok ]] || {
  printf '%s\n' 'Restored SQLite database failed integrity verification.' >&2
  exit 1
}
foreign_key_errors="$(sqlite3 -init /dev/null -readonly "$restored_database" 'PRAGMA foreign_keys=ON; PRAGMA foreign_key_check;')"
[[ -z "$foreign_key_errors" ]] || {
  printf '%s\n' 'Restored SQLite database failed foreign-key verification.' >&2
  exit 1
}
required_tables="$(sqlite3 -init /dev/null -readonly "$restored_database" \
  "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN
   ('schema_migrations','themes','theme_versions','downloads','admin_sessions','audit_log','file_operations');")"
[[ "$required_tables" == 7 ]] || {
  printf '%s\n' 'Restored SQLite database is missing required tables.' >&2
  exit 1
}
[[ "$(sqlite3 -init /dev/null -readonly "$restored_database" 'SELECT COUNT(*) FROM file_operations;')" == 0 ]] || {
  printf '%s\n' 'Restored database contains pending durable file operations.' >&2
  exit 1
}
"$node_binary" "$helper" verify-restore "$backup_path" "$restore_path" >/dev/null

# The isolated copy is usable by a separately configured staging instance, but
# no environment file is read, copied, generated, or modified here. Permissions
# are set and content is reverified while the service account still cannot
# traverse data/storage. Their top-level directories are handed over last.
chown root:jinmoskin-download "$restore_path"
chmod 0750 "$restore_path"
find "$restore_path/data" -xdev -type d -exec chmod 0700 {} +
find "$restore_path/data" -xdev -type f -exec chmod 0600 {} +
chmod 2750 "$restore_path/storage" "$restore_path/storage/themes"
find "$restore_path/storage/themes" -xdev -type d -exec chmod 2750 {} +
# Startup reconciliation grants 0640 only to the DB-current published archive.
# A restored tree stays fail-closed until that application-owned step succeeds.
find "$restore_path/storage/themes" -xdev -type f -exec chmod 0600 {} +
chmod 0700 "$restore_path/storage/previews"
find "$restore_path/storage/previews" -xdev -type d -exec chmod 0700 {} +
find "$restore_path/storage/previews" -xdev -type f -exec chmod 0600 {} +
for transient in staging trash recovery; do
  chmod 0700 "$restore_path/storage/$transient"
done
chown root:root "$restore_path/backup-manifest.json"
chmod 0600 "$restore_path/backup-manifest.json"

"$node_binary" "$helper" verify-restore "$backup_path" "$restore_path" >/dev/null
find "$restore_path/data" "$restore_path/storage" -xdev -mindepth 1 \
  -exec chown -h jinmoskin:jinmoskin-download {} +
chown jinmoskin:jinmoskin-download "$restore_path/data" "$restore_path/storage"
completed=1
printf 'Verified isolated staging restore created: %s\n' "$restore_path"
