#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0027
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH 2>/dev/null || true
for inherited_function in \
  awk basename chmod chown cp cut dirname find grep install mktemp realpath rm sed sha256sum sort stat tar tr uniq wc; do
  unset -f "$inherited_function" 2>/dev/null || true
done

if (( EUID != 0 )); then
  printf '%s\n' 'Run this immutable release installer as root.' >&2
  exit 1
fi
if (( $# != 6 )); then
  printf 'Usage: %s <artifact.tar.gz> <artifact.sha256> <manifest.json> <expected-sha256> <release-id> <node-binary>\n' "$0" >&2
  exit 2
fi

for command in awk basename chmod chown cp cut dirname find grep install mktemp realpath rm sed sha256sum sort stat tar tr uniq wc; do
  command -v "$command" >/dev/null || {
    printf 'Required release installation command is missing: %s\n' "$command" >&2
    exit 1
  }
done

artifact_input="$1"
checksum_input="$2"
manifest_input="$3"
trusted_expected_sha="$4"
release_id="$5"
node_input="$6"
[[ "$trusted_expected_sha" =~ ^[0-9a-f]{64}$ ]] || {
  printf '%s\n' 'Expected artifact SHA-256 must be exactly 64 lowercase hexadecimal characters.' >&2
  exit 2
}
for input in "$artifact_input" "$checksum_input" "$manifest_input"; do
  [[ -f "$input" && ! -L "$input" ]] || {
    printf 'Release input is not a regular non-symlink file: %s\n' "$input" >&2
    exit 1
  }
done
[[ -f "$node_input" && ! -L "$node_input" && -x "$node_input" ]] || {
  printf '%s\n' 'Node binary is missing, non-executable, or a symlink.' >&2
  exit 1
}

node_binary="$(realpath -e -- "$node_input")"

assert_trusted_file_and_ancestors() {
  local trusted_file="$1"
  local trusted_directory
  [[ -f "$trusted_file" && ! -L "$trusted_file" &&
    "$(stat -c '%U' "$trusted_file")" == root &&
    -z "$(find "$trusted_file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Trusted executable or verifier is mutable: %s\n' "$trusted_file" >&2
    exit 1
  }
  trusted_directory="$(dirname -- "$trusted_file")"
  while :; do
    [[ -d "$trusted_directory" && ! -L "$trusted_directory" &&
      "$(realpath -e -- "$trusted_directory")" == "$trusted_directory" &&
      "$(stat -c '%U' "$trusted_directory")" == root &&
      -z "$(find "$trusted_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
      printf 'Trusted path has a mutable ancestor: %s\n' "$trusted_directory" >&2
      exit 1
    }
    [[ "$trusted_directory" == / ]] && break
    trusted_directory="$(dirname -- "$trusted_directory")"
  done
}

case "$node_binary" in
  /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node|\
  /opt/jinmoskin/runtime/node-v24.18.0-linux-x64/bin/node) ;;
  *) printf '%s\n' 'Node binary is outside the project runtime root.' >&2; exit 1 ;;
esac
assert_trusted_file_and_ancestors "$node_binary"
[[ "$("$node_binary" -p 'process.platform + ":" + process.arch')" == linux:x64 ]] || {
  printf '%s\n' 'Node runtime does not report linux/x64.' >&2
  exit 1
}
case "$node_binary:$("$node_binary" --version)" in
  */node-v22.23.1-linux-x64/bin/node:v22.23.1|\
  */node-v24.18.0-linux-x64/bin/node:v24.18.0) ;;
  *) printf '%s\n' 'Node runtime version does not match its immutable path.' >&2; exit 1 ;;
esac

[[ -f "${BASH_SOURCE[0]}" && ! -L "${BASH_SOURCE[0]}" ]] || {
  printf '%s\n' 'The release installer itself must be a regular non-symlink file.' >&2
  exit 1
}
script_path="$(realpath -e -- "${BASH_SOURCE[0]}")"
assert_trusted_file_and_ancestors "$script_path"
script_directory="$(dirname -- "$script_path")"
trusted_verifier_input="$script_directory/../../scripts/market-linux/verify-release.mjs"
[[ -f "$trusted_verifier_input" && ! -L "$trusted_verifier_input" ]] || {
  printf '%s\n' 'Trusted release verifier is missing beside the installer source tree.' >&2
  exit 1
}
trusted_verifier="$(realpath -e -- "$trusted_verifier_input")"
assert_trusted_file_and_ancestors "$trusted_verifier"
if [[ ! "$release_id" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ || "$release_id" == *..* ]]; then
  printf '%s\n' 'Release identifier is unsafe.' >&2
  exit 2
fi

[[ -d /run && ! -L /run && "$(realpath -e -- /run)" == /run &&
  "$(stat -c '%U' /run)" == root &&
  -z "$(find /run -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The root-only runtime directory is unsafe.' >&2
  exit 1
}

artifact_name="$(basename -- "$artifact_input")"
[[ "$artifact_name" =~ ^jinmoskin-market-linux-[0-9A-Za-z.+-]+\.tar\.gz$ &&
  "$artifact_name" != *..* ]] || {
  printf '%s\n' 'Artifact filename does not match the JinmoSkin release contract.' >&2
  exit 1
}
snapshot_directory="$(mktemp -d /run/jinmoskin-release-install.XXXXXXXX)"
chmod 0700 "$snapshot_directory"
chown root:root "$snapshot_directory"
artifact="$snapshot_directory/$artifact_name"
checksum_file="$snapshot_directory/checksum.sha256"
manifest="$snapshot_directory/manifest.json"
entries_file=""
types_file=""
release_root=/opt/jinmoskin/releases
target="$release_root/$release_id"
installed=false
target_created=false
cleanup() {
  if [[ "$installed" != true && "$target_created" == true && -d "$target" && ! -L "$target" ]]; then
    case "$(realpath -m -- "$target")" in
      /opt/jinmoskin/releases/"$release_id") rm -rf --one-file-system -- "$target" ;;
      *) printf '%s\n' 'Refusing to clean an unexpected release path.' >&2 ;;
    esac
  fi
  if [[ -d "$snapshot_directory" && ! -L "$snapshot_directory" &&
    "$snapshot_directory" == /run/jinmoskin-release-install.* ]]; then
    rm -rf --one-file-system -- "$snapshot_directory"
  fi
}
trap cleanup EXIT

# Freeze all three caller-controlled files in a root-only directory before
# checking any relationship between them. GNU cp -P prevents a raced symlink
# from being followed; a copied symlink or non-regular output is rejected.
cp --no-dereference --reflink=never --sparse=never --no-preserve=all -- "$artifact_input" "$artifact"
cp --no-dereference --reflink=never --sparse=never --no-preserve=all -- "$checksum_input" "$checksum_file"
cp --no-dereference --reflink=never --sparse=never --no-preserve=all -- "$manifest_input" "$manifest"
for snapshot_file in "$artifact" "$checksum_file" "$manifest"; do
  [[ -f "$snapshot_file" && ! -L "$snapshot_file" ]] || {
    printf '%s\n' 'A release input changed type while it was being snapshotted.' >&2
    exit 1
  }
  chown root:root "$snapshot_file"
  chmod 0400 "$snapshot_file"
done

artifact_size="$(stat -c '%s' "$artifact")"
checksum_size="$(stat -c '%s' "$checksum_file")"
manifest_size="$(stat -c '%s' "$manifest")"
[[ "$artifact_size" =~ ^[0-9]+$ && "$artifact_size" -ge 1 &&
  "$artifact_size" -le 268435456 ]] || {
  printf '%s\n' 'Release artifact is empty or exceeds the 256 MiB limit.' >&2
  exit 1
}
[[ "$checksum_size" =~ ^[0-9]+$ && "$checksum_size" -le 256 ]] || {
  printf '%s\n' 'Checksum file is unreasonably large.' >&2
  exit 1
}
[[ "$manifest_size" =~ ^[0-9]+$ && "$manifest_size" -ge 1 &&
  "$manifest_size" -le 16777216 ]] || {
  printf '%s\n' 'Release manifest is empty or unreasonably large.' >&2
  exit 1
}
checksum_line="$(tr -d '\r' < "$checksum_file")"
if [[ "$checksum_line" == *$'\n'* || ! "$checksum_line" =~ ^([0-9a-f]{64})[[:space:]]+\*?([^/[:space:]]+)$ ]]; then
  printf '%s\n' 'Checksum file must contain one safe SHA-256 entry.' >&2
  exit 1
fi
checksum_sha="${BASH_REMATCH[1]}"
expected_name="${BASH_REMATCH[2]}"
[[ "$expected_name" == "$artifact_name" ]] || {
  printf '%s\n' 'Checksum filename does not match the artifact.' >&2
  exit 1
}
actual_sha="$(sha256sum -- "$artifact" | cut -d' ' -f1)"
[[ "$actual_sha" == "$trusted_expected_sha" ]] || {
  printf '%s\n' 'Artifact SHA-256 does not match the trusted expected hash.' >&2
  exit 1
}
[[ "$actual_sha" == "$checksum_sha" ]] || {
  printf '%s\n' 'Artifact SHA-256 does not match the checksum file.' >&2
  exit 1
}
"$node_binary" "$trusted_verifier" \
  --manifest "$manifest" \
  --artifact "$artifact" \
  --artifact-only >/dev/null

entries_file="$(mktemp "$snapshot_directory/tar-entries.XXXXXXXX")"
types_file="$(mktemp "$snapshot_directory/tar-types.XXXXXXXX")"

tar --quoting-style=escape -tzf "$artifact" > "$entries_file"
[[ -s "$entries_file" ]]
while IFS= read -r entry; do
  [[ "$entry" == jinmoskin-market || "$entry" == jinmoskin-market/ || "$entry" == jinmoskin-market/* ]] || {
    printf 'Archive entry is outside the single payload root: %s\n' "$entry" >&2
    exit 1
  }
  [[ "$entry" != /* && "$entry" != *\\* && "$entry" != *$'\r'* ]] || {
    printf '%s\n' 'Archive contains an absolute or non-POSIX path.' >&2
    exit 1
  }
  if [[ "/$entry/" == *'/../'* || "/$entry/" == *'/./'* || "$entry" == *'//'* ]]; then
    printf 'Archive contains an unsafe path component: %s\n' "$entry" >&2
    exit 1
  fi
  case "$entry" in
    jinmoskin-market/.git|jinmoskin-market/.git/*|\
    jinmoskin-market/.env|jinmoskin-market/.env.*|\
    jinmoskin-market/data|jinmoskin-market/data/*|\
    jinmoskin-market/storage|jinmoskin-market/storage/*|\
    jinmoskin-market/staging|jinmoskin-market/staging/*|\
    jinmoskin-market/trash|jinmoskin-market/trash/*|\
    jinmoskin-market/recovery|jinmoskin-market/recovery/*|\
    *.sqlite|*.sqlite-wal|*.sqlite-shm|*.sqlite-journal|*.map|\
    *id_rsa*|*id_ed25519*|*.pem|*.key)
      printf 'Archive contains a forbidden release path: %s\n' "$entry" >&2
      exit 1
      ;;
  esac
done < "$entries_file"

if sed 's:/$::' "$entries_file" | sort | uniq -d | grep -q .; then
  printf '%s\n' 'Archive contains duplicate paths.' >&2
  exit 1
fi
tar --quoting-style=escape -tvzf "$artifact" | awk '{ print substr($1, 1, 1) }' > "$types_file"
[[ "$(wc -l < "$entries_file")" == "$(wc -l < "$types_file")" ]] || {
  printf '%s\n' 'Archive path and type listings disagree.' >&2
  exit 1
}
if grep -Ev '^[-d]$' "$types_file" | grep -q .; then
  printf '%s\n' 'Archive contains a link or non-regular filesystem entry.' >&2
  exit 1
fi

[[ -d /opt/jinmoskin && ! -L /opt/jinmoskin &&
  "$(realpath -e -- /opt/jinmoskin)" == /opt/jinmoskin ]] || {
  printf '%s\n' 'The immutable release parent is missing or unsafe.' >&2
  exit 1
}
[[ "$(stat -c '%U' /opt/jinmoskin)" == root &&
  -z "$(find /opt/jinmoskin -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The immutable release parent must be root-owned and immutable to other users.' >&2
  exit 1
}
if [[ -e "$release_root" || -L "$release_root" ]]; then
  [[ -d "$release_root" && ! -L "$release_root" &&
    "$(realpath -e -- "$release_root")" == "$release_root" ]] || {
    printf '%s\n' 'The immutable release root is unsafe.' >&2
    exit 1
  }
else
  install -d -o root -g root -m 0755 "$release_root"
fi
[[ "$(stat -c '%U' "$release_root")" == root &&
  -z "$(find "$release_root" -maxdepth 0 -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'The immutable release root must be root-owned and immutable to other users.' >&2
  exit 1
}
[[ "$(realpath -m -- "$target")" == "/opt/jinmoskin/releases/$release_id" ]]
[[ ! -e "$target" && ! -L "$target" ]] || {
  printf '%s\n' 'Immutable release target already exists.' >&2
  exit 1
}
install -d -o root -g root -m 0755 "$target"
target_created=true
tar -xzf "$artifact" \
  -C "$target" \
  --strip-components=1 \
  --delay-directory-restore \
  --no-overwrite-dir \
  --no-same-owner \
  --no-same-permissions

if find "$target" -xdev \( -type l -o -type b -o -type c -o -type p -o -type s \) -print -quit | grep -q .; then
  printf '%s\n' 'Extracted release contains an unsafe filesystem entry.' >&2
  exit 1
fi
if find "$target" -xdev -type f -links +1 -print -quit | grep -q .; then
  printf '%s\n' 'Extracted release contains a hard-linked file.' >&2
  exit 1
fi
for required in \
  apps/market-api/dist/cli.js \
  apps/market-web/dist/index.html \
  deploy/scripts/backup-staging.sh \
  deploy/scripts/install-node-runtime.sh \
  deploy/scripts/install-release.sh \
  deploy/scripts/install-staging-config.sh \
  deploy/scripts/linux-ops-helper.mjs \
  deploy/scripts/provision-staging.sh \
  deploy/scripts/restore-staging.sh \
  deploy/scripts/switch-release.sh \
  deploy/scripts/verify-linux.sh \
  packages/market-core/dist/migrate-cli.js \
  packages/theme-core/dist/index.js \
  packages/theme-schema/dist/index.js \
  config/commercial-assets.json \
  LICENSE \
  THIRD_PARTY_NOTICES.md \
  scripts/market-linux/verify-release.mjs; do
  [[ -f "$target/$required" && ! -L "$target/$required" ]] || {
    printf 'Release is missing required file: %s\n' "$required" >&2
    exit 1
  }
done

"$node_binary" "$trusted_verifier" \
  --manifest "$manifest" \
  --payload "$target" \
  --artifact "$artifact" >/dev/null

install -o root -g root -m 0444 "$manifest" "$target/release-manifest.json"
chown -R root:root "$target"
find "$target" -xdev -type d -exec chmod 0555 {} +
find "$target" -xdev -type f -exec chmod 0444 {} +
for operator_entry in \
  deploy/scripts/backup-staging.sh \
  deploy/scripts/install-node-runtime.sh \
  deploy/scripts/install-release.sh \
  deploy/scripts/install-staging-config.sh \
  deploy/scripts/provision-staging.sh \
  deploy/scripts/restore-staging.sh \
  deploy/scripts/switch-release.sh \
  deploy/scripts/verify-linux.sh; do
  chmod 0555 "$target/$operator_entry"
done
installed=true
printf 'Installed immutable JinmoSkin release: %s sha256=%s\n' "$release_id" "$actual_sha"
