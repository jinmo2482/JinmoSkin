#!/bin/bash -p
set -Eeuo pipefail
IFS=$'\n\t'
umask 0027
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS NODE_OPTIONS NODE_PATH 2>/dev/null || true
for inherited_function in chmod cut dirname find getent groupadd id install realpath runuser sort stat tr useradd usermod; do
  unset -f "$inherited_function" 2>/dev/null || true
done

if (( EUID != 0 )); then
  printf '%s\n' 'Run this provisioning script as root.' >&2
  exit 1
fi

for command in chmod cut dirname find getent groupadd id install realpath runuser sort stat tr useradd usermod; do
  command -v "$command" >/dev/null || {
    printf 'Required provisioning command is missing: %s\n' "$command" >&2
    exit 1
  }
done

assert_trusted_script_and_ancestors() {
  local trusted_file="$1"
  local trusted_directory
  [[ -f "$trusted_file" && ! -L "$trusted_file" &&
    "$(stat -c '%U:%G' "$trusted_file")" == root:root &&
    -z "$(find "$trusted_file" -maxdepth 0 -perm /022 -print -quit)" ]] || {
    printf '%s\n' 'The provisioning script must be root-owned and immutable.' >&2
    exit 1
  }
  trusted_directory="$(dirname -- "$trusted_file")"
  while :; do
    [[ -d "$trusted_directory" && ! -L "$trusted_directory" &&
      "$(realpath -e -- "$trusted_directory")" == "$trusted_directory" &&
      "$(stat -c '%U:%G' "$trusted_directory")" == root:root &&
      -z "$(find "$trusted_directory" -maxdepth 0 -perm /022 -print -quit)" ]] || {
      printf '%s\n' 'The provisioning script has a mutable or untrusted ancestor.' >&2
      exit 1
    }
    [[ "$trusted_directory" == / ]] && break
    trusted_directory="$(dirname -- "$trusted_directory")"
  done
}
provision_script="$(realpath -e -- "${BASH_SOURCE[0]}")"
assert_trusted_script_and_ancestors "$provision_script"

nginx_user="${JINMOSKIN_NGINX_USER:-www-data}"
if [[ ! "$nginx_user" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
  printf '%s\n' 'Invalid Nginx user name.' >&2
  exit 1
fi
getent passwd "$nginx_user" >/dev/null
getent group adm >/dev/null || {
  printf '%s\n' 'Required restricted log-reader group is missing.' >&2
  exit 1
}
[[ "$nginx_user" != jinmoskin && "$(id -u "$nginx_user")" != 0 ]] || {
  printf '%s\n' 'Nginx user must be a distinct non-root account.' >&2
  exit 1
}

release_root=/opt/jinmoskin
runtime_root=/opt/jinmoskin/runtime
config_root=/etc/jinmoskin
state_root=/var/lib/jinmoskin
data_root=/var/lib/jinmoskin/data
storage_root=/var/lib/jinmoskin/storage
log_root=/var/log/jinmoskin

for required in \
  "$release_root" "$runtime_root" "$config_root" "$state_root" \
  "$data_root" "$storage_root" "$log_root"; do
  case "$required" in
    /opt/jinmoskin|/opt/jinmoskin/*|/etc/jinmoskin|/var/lib/jinmoskin|/var/lib/jinmoskin/*|/var/log/jinmoskin) ;;
    *) printf 'Refusing unexpected target: %s\n' "$required" >&2; exit 1 ;;
  esac
done

assert_real_directory() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" && "$(realpath -e -- "$directory")" == "$directory" ]] || {
    printf 'Provisioning directory is missing, linked, or not a directory: %s\n' "$directory" >&2
    exit 1
  }
}

for system_parent in /opt /etc /var /var/lib /var/log; do
  assert_real_directory "$system_parent"
done
for managed in \
  "$release_root" "$release_root/releases" "$runtime_root" "$config_root" \
  "$state_root" "$data_root" "$storage_root" "$storage_root/themes" \
  "$storage_root/previews" "$storage_root/staging" "$storage_root/trash" \
  "$storage_root/recovery" "$log_root"; do
  if [[ -e "$managed" || -L "$managed" ]]; then assert_real_directory "$managed"; fi
done

if ! getent group jinmoskin-download >/dev/null; then
  groupadd --system jinmoskin-download
fi
download_gid="$(getent group jinmoskin-download | cut -d: -f3)"
[[ "$download_gid" =~ ^[0-9]+$ && "$download_gid" != 0 ]] || {
  printf '%s\n' 'JinmoSkin download group must have a non-root numeric GID.' >&2
  exit 1
}

if ! getent passwd jinmoskin >/dev/null; then
  useradd \
    --system \
    --gid jinmoskin-download \
    --home-dir "$state_root" \
    --shell /usr/sbin/nologin \
    --no-create-home \
    jinmoskin
fi

jinmoskin_uid="$(id -u jinmoskin)"
jinmoskin_gid="$(id -g jinmoskin)"
[[ "$jinmoskin_uid" =~ ^[0-9]+$ && "$jinmoskin_uid" != 0 &&
  "$jinmoskin_gid" == "$download_gid" ]] || {
  printf '%s\n' 'Existing jinmoskin identity has an unsafe UID or primary group.' >&2
  exit 1
}
jinmoskin_shell="$(getent passwd jinmoskin | cut -d: -f7)"
if [[ "$jinmoskin_shell" != /usr/sbin/nologin && "$jinmoskin_shell" != /sbin/nologin ]]; then
  printf '%s\n' 'Existing jinmoskin user has an interactive shell; refusing to continue.' >&2
  exit 1
fi
mapfile -t jinmoskin_groups < <(id -G jinmoskin | tr ' ' '\n' | sort -u)
if (( ${#jinmoskin_groups[@]} != 1 )) || [[ "${jinmoskin_groups[0]}" != "$download_gid" ]]; then
  printf '%s\n' 'Existing jinmoskin user has unexpected supplementary group membership.' >&2
  exit 1
fi

download_members="$(getent group jinmoskin-download | cut -d: -f4)"
while IFS= read -r member; do
  [[ -z "$member" || "$member" == "$nginx_user" ]] || {
    printf '%s\n' 'JinmoSkin download group contains an unexpected account.' >&2
    exit 1
  }
done < <(printf '%s\n' "$download_members" | tr ',' '\n')
usermod -a -G jinmoskin-download "$nginx_user"

# Parent trees remain root-owned. The service can mutate only the exact data
# and storage subtrees named by systemd ReadWritePaths.
install -d -o root -g root -m 0755 "$release_root" "$release_root/releases" "$runtime_root"
install -d -o root -g root -m 0700 "$config_root"
install -d -o root -g root -m 0711 "$state_root"
install -d -o jinmoskin -g jinmoskin-download -m 0700 "$data_root"
install -d -o jinmoskin -g jinmoskin-download -m 2750 "$storage_root"
# storage_root is service-owned, so every path walk below it is deliberately
# performed as the service identity. A compromised account can race only paths
# it already controls; root will not follow a swapped child symlink.
runuser -u jinmoskin -- install -d -g jinmoskin-download -m 2750 -- "$storage_root/themes"
for private_directory in previews staging trash recovery; do
  runuser -u jinmoskin -- install -d -g jinmoskin-download -m 0700 -- \
    "$storage_root/$private_directory"
  # A newly created directory inherits SGID from storage_root on Linux, and
  # chmod's numeric directory mode can preserve that bit. Clear it explicitly
  # so provisioning alone satisfies the private 0700 contract.
  runuser -u jinmoskin -- chmod 0700 -- "$storage_root/$private_directory"
  runuser -u jinmoskin -- chmod g-s -- "$storage_root/$private_directory"
done
install -d -o root -g adm -m 0750 "$log_root"

for managed in \
  "$release_root" "$release_root/releases" "$runtime_root" "$config_root" \
  "$state_root" "$data_root" "$storage_root" "$storage_root/themes" \
  "$storage_root/previews" "$storage_root/staging" "$storage_root/trash" \
  "$storage_root/recovery" "$log_root"; do
  assert_real_directory "$managed"
done

printf '%s\n' 'JinmoSkin staging users and directories provisioned.'
