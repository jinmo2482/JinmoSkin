#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0022
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT \
  NODE_OPTIONS NODE_PATH CURL_HOME CURL_CA_BUNDLE SSL_CERT_FILE SSL_CERT_DIR \
  http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY no_proxy \
  2>/dev/null || true
for inherited_function in \
  awk chmod chown curl cut dirname find grep install mktemp mv realpath rm sed sha256sum sort stat tar uniq wc; do
  unset -f "$inherited_function" 2>/dev/null || true
done

if (( EUID != 0 )); then
  printf '%s\n' 'Run this Node runtime installer as root.' >&2
  exit 1
fi
if (( $# != 2 )); then
  printf 'Usage: %s <22.23.1|24.18.0> <x64|arm64>\n' "$0" >&2
  exit 2
fi

version="$1"
architecture="$2"
case "$version" in
  22.23.1|24.18.0) ;;
  *) printf '%s\n' 'Node version is not in the staging-validated allowlist.' >&2; exit 2 ;;
esac
case "$architecture" in
  x64|arm64) ;;
  *) printf '%s\n' 'Unsupported Node architecture.' >&2; exit 2 ;;
esac

for command in awk chmod chown curl dirname find grep install mktemp mv realpath rm sed sha256sum sort stat tar uniq wc; do
  command -v "$command" >/dev/null || {
    printf 'Required Node installation command is missing: %s\n' "$command" >&2
    exit 1
  }
done

assert_trusted_script_and_ancestors() {
  local trusted_file="$1"
  local trusted_directory
  [[ -f "$trusted_file" && ! -L "$trusted_file" &&
    "$(stat -c '%U:%G' "$trusted_file")" == root:root &&
    -z "$(find "$trusted_file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'The runtime installer must be root-owned and immutable.' >&2
    exit 1
  }
  trusted_directory="$(dirname -- "$trusted_file")"
  while :; do
    [[ -d "$trusted_directory" && ! -L "$trusted_directory" &&
      "$(realpath -e -- "$trusted_directory")" == "$trusted_directory" &&
      "$(stat -c '%U:%G' "$trusted_directory")" == root:root &&
      -z "$(find "$trusted_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
      printf '%s\n' 'The runtime installer has a mutable or untrusted ancestor.' >&2
      exit 1
    }
    [[ "$trusted_directory" == / ]] && break
    trusted_directory="$(dirname -- "$trusted_directory")"
  done
}
installer_script="$(realpath -e -- "${BASH_SOURCE[0]}")"
assert_trusted_script_and_ancestors "$installer_script"

archive="node-v${version}-linux-${architecture}.tar.xz"
base_url="https://nodejs.org/dist/v${version}"
release_directory="node-v${version}-linux-${architecture}"
runtime_root=/opt/jinmoskin/runtime
target="$runtime_root/$release_directory"

assert_real_root_directory() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" && "$(realpath -e -- "$directory")" == "$directory" &&
    "$(stat -c '%U' "$directory")" == root &&
    -z "$(find "$directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf 'Runtime parent is missing, linked, or writable by another user: %s\n' "$directory" >&2
    exit 1
  }
}

assert_real_root_directory /opt
if [[ -e /opt/jinmoskin || -L /opt/jinmoskin ]]; then
  assert_real_root_directory /opt/jinmoskin
else
  install -d -o root -g root -m 0755 /opt/jinmoskin
fi
if [[ -e "$runtime_root" || -L "$runtime_root" ]]; then
  assert_real_root_directory "$runtime_root"
else
  install -d -o root -g root -m 0755 "$runtime_root"
fi

validate_runtime_tree() {
  local tree="$1"
  [[ -d "$tree" && ! -L "$tree" && "$(realpath -e -- "$tree")" == "$tree" ]] || {
    printf '%s\n' 'Node runtime tree is missing or unsafe.' >&2
    return 1
  }
  if find "$tree" -xdev \( -type b -o -type c -o -type p -o -type s \) -print -quit | grep -q .; then
    printf '%s\n' 'Node runtime contains a device, socket, or pipe.' >&2
    return 1
  fi
  if find "$tree" -xdev -type f -links +1 -print -quit | grep -q .; then
    printf '%s\n' 'Node runtime contains a hard-linked file.' >&2
    return 1
  fi
  local link resolved_link
  while IFS= read -r -d '' link; do
    resolved_link="$(realpath -e -- "$link")" || {
      printf '%s\n' 'Node runtime contains a dangling symbolic link.' >&2
      return 1
    }
    case "$resolved_link" in
      "$tree"/*) ;;
      *) printf '%s\n' 'Node runtime symbolic link escapes its immutable root.' >&2; return 1 ;;
    esac
  done < <(find "$tree" -xdev -type l -print0)

  [[ -f "$tree/bin/node" && ! -L "$tree/bin/node" && -x "$tree/bin/node" ]] || {
    printf '%s\n' 'Node runtime executable is missing or unsafe.' >&2
    return 1
  }
  [[ "$("$tree/bin/node" --version)" == "v$version" ]] || {
    printf '%s\n' 'Node runtime reports an unexpected version.' >&2
    return 1
  }
  [[ "$("$tree/bin/node" -p 'process.platform + ":" + process.arch')" == "linux:$architecture" ]] || {
    printf '%s\n' 'Node runtime reports an unexpected platform or architecture.' >&2
    return 1
  }
  [[ -f "$tree/lib/node_modules/npm/bin/npm-cli.js" &&
    ! -L "$tree/lib/node_modules/npm/bin/npm-cli.js" ]] || {
    printf '%s\n' 'Node runtime npm CLI is missing or unsafe.' >&2
    return 1
  }
  "$tree/bin/node" "$tree/lib/node_modules/npm/bin/npm-cli.js" --version >/dev/null
  "$tree/bin/node" -p 'JSON.stringify(process.versions)' >/dev/null
}

if [[ -e "$target" || -L "$target" ]]; then
  [[ "$(stat -c '%U' "$target")" == root &&
    -z "$(find "$target" -xdev ! -user root -print -quit)" &&
    -z "$(find "$target" -xdev ! -type l -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'Existing Node runtime ownership or permissions are unsafe.' >&2
    exit 1
  }
  validate_runtime_tree "$target"
  [[ -f "$target/SHASUMS256.txt" && ! -L "$target/SHASUMS256.txt" ]] || {
    printf '%s\n' 'Existing Node runtime lacks its official checksum record.' >&2
    exit 1
  }
  existing_checksum="$(grep -E "^[0-9a-f]{64}  ${archive}$" "$target/SHASUMS256.txt" || true)"
  [[ -n "$existing_checksum" && "$(printf '%s\n' "$existing_checksum" | wc -l)" -eq 1 ]] || {
    printf '%s\n' 'Existing Node runtime checksum record is invalid.' >&2
    exit 1
  }
  printf 'Verified existing project Node runtime: v%s (%s)\n' "$version" "$architecture"
  exit 0
fi

download_directory="$(mktemp -d /tmp/jinmoskin-node-download.XXXXXXXX)"
staging_directory="$(mktemp -d "$runtime_root/.node-install.XXXXXXXX")"
entries_file="$download_directory/archive.entries"
types_file="$download_directory/archive.types"
cleanup() {
  if [[ -d "$download_directory" && ! -L "$download_directory" &&
    "$download_directory" == /tmp/jinmoskin-node-download.* ]]; then
    rm -rf --one-file-system -- "$download_directory"
  fi
  if [[ -d "$staging_directory" && ! -L "$staging_directory" &&
    "$staging_directory" == "$runtime_root"/.node-install.* ]]; then
    rm -rf --one-file-system -- "$staging_directory"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

curl --disable --fail --silent --show-error --location \
  --proto '=https' --tlsv1.2 \
  --output "$download_directory/SHASUMS256.txt" "$base_url/SHASUMS256.txt"
curl --disable --fail --silent --show-error --location \
  --proto '=https' --tlsv1.2 \
  --output "$download_directory/$archive" "$base_url/$archive"

expected_line="$(grep -E "^[0-9a-f]{64}  ${archive}$" "$download_directory/SHASUMS256.txt" || true)"
if [[ -z "$expected_line" || "$(printf '%s\n' "$expected_line" | wc -l)" -ne 1 ]]; then
  printf '%s\n' 'Official SHASUMS file does not contain one exact archive entry.' >&2
  exit 1
fi
(
  cd "$download_directory"
  printf '%s\n' "$expected_line" | sha256sum -c -
)

tar --quoting-style=escape -tJf "$download_directory/$archive" >"$entries_file"
[[ -s "$entries_file" ]] || { printf '%s\n' 'Official Node archive is empty.' >&2; exit 1; }
while IFS= read -r entry; do
  [[ "$entry" == "$release_directory" || "$entry" == "$release_directory/" ||
    "$entry" == "$release_directory"/* ]] || {
    printf '%s\n' 'Node archive entry escapes its single expected root.' >&2
    exit 1
  }
  [[ "$entry" != /* && "$entry" != *\\* && "$entry" != *$'\r'* &&
    "$entry" != *'//'* && "/$entry/" != *'/../'* && "/$entry/" != *'/./'* ]] || {
    printf '%s\n' 'Node archive contains an unsafe path.' >&2
    exit 1
  }
done <"$entries_file"
if sed 's:/$::' "$entries_file" | sort | uniq -d | grep -q .; then
  printf '%s\n' 'Node archive contains a duplicate path.' >&2
  exit 1
fi
tar --quoting-style=escape -tvJf "$download_directory/$archive" | \
  awk '{ print substr($1, 1, 1) }' >"$types_file"
if grep -Ev '^[-dl]$' "$types_file" | grep -q .; then
  printf '%s\n' 'Node archive contains a hard link or special filesystem entry.' >&2
  exit 1
fi
[[ "$(wc -l < "$entries_file")" == "$(wc -l < "$types_file")" ]] || {
  printf '%s\n' 'Node archive path and type listings disagree.' >&2
  exit 1
}

tar -xJf "$download_directory/$archive" \
  -C "$staging_directory" \
  --delay-directory-restore \
  --no-overwrite-dir \
  --no-same-owner \
  --no-same-permissions
staged_target="$staging_directory/$release_directory"
[[ -d "$staged_target" && ! -L "$staged_target" ]] || {
  printf '%s\n' 'Node archive did not create its expected root.' >&2
  exit 1
}

chown -hR root:root "$staged_target"
find "$staged_target" -xdev -type d -exec chmod 0755 {} +
find "$staged_target" -xdev -type f -exec chmod go-w {} +
install -o root -g root -m 0644 \
  "$download_directory/SHASUMS256.txt" "$staged_target/SHASUMS256.txt"
validate_runtime_tree "$staged_target"
[[ -z "$(find "$staged_target" -xdev ! -user root -print -quit)" &&
  -z "$(find "$staged_target" -xdev ! -type l -perm /022 -print -quit)" ]] || {
  printf '%s\n' 'Staged Node runtime ownership or permissions are unsafe.' >&2
  exit 1
}

[[ ! -e "$target" && ! -L "$target" ]] || {
  printf '%s\n' 'Node runtime target appeared during installation.' >&2
  exit 1
}
mv -T -- "$staged_target" "$target"
printf 'Installed and verified project Node runtime: v%s (%s)\n' "$version" "$architecture"
