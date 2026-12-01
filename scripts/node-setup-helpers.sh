#!/usr/bin/env bash

gyds_is_valid_ipv4() {
  local address="${1:-}" octet
  local -a octets=()
  [[ "$address" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  IFS='.' read -r -a octets <<< "$address"
  [ "${#octets[@]}" -eq 4 ] || return 1
  for octet in "${octets[@]}"; do
    [ "${#octet}" -le 3 ] || return 1
    (( 10#${octet} <= 255 )) || return 1
  done
}

gyds_is_valid_ipv4_cidr() {
  local value="${1:-}" address prefix
  [[ "$value" == */* ]] || return 1
  address="${value%/*}"
  prefix="${value##*/}"
  gyds_is_valid_ipv4 "$address" || return 1
  [[ "$prefix" =~ ^[0-9]{1,2}$ ]] || return 1
  (( 10#${prefix} <= 32 ))
}

gyds_interface_ipv4_addresses() {
  local interface="${1:-}"
  [ -n "$interface" ] || return 1
  ip -o -4 addr show dev "$interface" 2>/dev/null |
    awk '{ split($4, address, "/"); if (address[1] !~ /^127\./ && address[1] !~ /^169\.254\./) print address[1] }'
}

gyds_ufw_delete_simple_rule() {
  local action="${1:-}" port="${2:-}" attempt
  [ -n "$action" ] && [ -n "$port" ] || return 1
  for attempt in {1..20}; do
    ufw --force delete "$action" "$port" >/dev/null 2>&1 || break
  done
}

gyds_geth_supports_flag() {
  local binary="${1:-}"
  local flag="${2:-}"
  local help_output
  [ -x "$binary" ] && [ -n "$flag" ] || return 1
  help_output="$("$binary" --help 2>&1 || true)"
  [[ "$help_output" =~ (^|[[:space:]])${flag}([[:space:]]|$) ]]
}

gyds_geth_is_pinned() {
  local binary="${1:-}"
  local version="${2:-}"
  local release="${version%-*}"
  local commit="${version##*-}"
  local version_output
  [ -x "$binary" ] && [ -n "$version" ] || return 1
  version_output="$("$binary" version 2>/dev/null || true)"
  [[ "$version_output" == *"Version: ${release}-stable"* ]] || return 1
  [[ "$version_output" == *"Git Commit: ${commit}"* ]] || return 1
  gyds_geth_supports_flag "$binary" "--mine"
}

gyds_download_pinned_geth() {
  local version="${1:-}"
  local destination="${2:-}"
  local architecture geth_arch archive_name package_dir download_url archive_path listing_path binary_path archive_member
  [ -n "$version" ] && [ -n "$destination" ] || {
    echo "A Geth version and temporary destination are required." >&2
    return 1
  }
  command -v dpkg >/dev/null 2>&1 || {
    echo "dpkg is required to identify the Geth build architecture." >&2
    return 1
  }
  architecture="$(dpkg --print-architecture)"
  case "$architecture" in
    amd64|arm64) geth_arch="$architecture" ;;
    *)
      echo "Unsupported architecture for the pinned Geth build: ${architecture}" >&2
      return 1
      ;;
  esac

  archive_name="geth-linux-${geth_arch}-${version}.tar.gz"
  package_dir="geth-linux-${geth_arch}-${version}"
  download_url="https://gethstore.blob.core.windows.net/builds/${archive_name}"
  archive_path="${destination}/${archive_name}"
  listing_path="${destination}/archive.contents"
  mkdir -p "$destination"

  if command -v curl >/dev/null 2>&1; then
    if ! curl --fail --location --silent --show-error \
      --retry 5 --retry-all-errors --retry-delay 2 \
      --connect-timeout 20 --max-time 600 \
      "$download_url" --output "$archive_path"; then
      rm -f -- "$archive_path"
      if ! command -v wget >/dev/null 2>&1; then
        echo "Could not download the official Geth archive after retries; check outbound HTTPS to gethstore.blob.core.windows.net." >&2
        return 1
      fi
      echo "curl download failed; retrying the official Geth archive with wget." >&2
      wget --quiet --tries=5 --waitretry=2 --timeout=30 --read-timeout=60 \
        "$download_url" --output-document="$archive_path" || {
        rm -f -- "$archive_path"
        echo "Could not download the official Geth archive with curl or wget." >&2
        return 1
      }
    fi
  elif command -v wget >/dev/null 2>&1; then
    wget --quiet --tries=5 --waitretry=2 --timeout=30 --read-timeout=60 \
      "$download_url" --output-document="$archive_path" || {
      rm -f -- "$archive_path"
      echo "Could not download the official Geth archive; check outbound HTTPS to gethstore.blob.core.windows.net." >&2
      return 1
    }
  else
    echo "Install curl or wget, then rerun node setup." >&2
    return 1
  fi

  if ! tar -tzf "$archive_path" > "$listing_path"; then
    echo "The downloaded Geth archive is invalid or incomplete." >&2
    return 1
  fi
  grep -Fqx "${package_dir}/geth" "$listing_path" || {
    echo "The Geth archive does not contain the expected executable." >&2
    return 1
  }
  while IFS= read -r archive_member; do
    case "$archive_member" in
      "${package_dir}"/*) ;;
      *)
        echo "The Geth archive contains an unexpected path; refusing extraction." >&2
        return 1
        ;;
    esac
  done < "$listing_path"

  tar -xzf "$archive_path" -C "$destination" --no-same-owner "${package_dir}/geth" || {
    echo "Could not extract the Geth executable from the archive." >&2
    return 1
  }
  binary_path="${destination}/${package_dir}/geth"
  gyds_geth_is_pinned "$binary_path" "$version" || {
    echo "Downloaded Geth failed pinned version, commit, or --mine validation." >&2
    return 1
  }
  printf '%s\n' "$binary_path"
}

gyds_install_pinned_geth() {
  local version="${1:-}"
  local target="/usr/local/bin/geth"
  local current temp_dir downloaded staged backup_path
  [ -n "$version" ] || {
    echo "A pinned Geth version is required." >&2
    return 1
  }

  PATH="/usr/local/bin:${PATH}"
  export PATH
  hash -r
  current="$(command -v geth || true)"
  if [ -n "$current" ] && gyds_geth_is_pinned "$current" "$version"; then
    GETH_BIN="$current"
    echo "Using pinned Geth ${version} at ${GETH_BIN}."
    return 0
  fi

  echo "Installing project-pinned Geth ${version} for this GYDS node."
  temp_dir="$(mktemp -d)" || return 1
  if ! downloaded="$(gyds_download_pinned_geth "$version" "$temp_dir")"; then
    rm -rf -- "$temp_dir"
    return 1
  fi

  install -d -o root -g root -m 0755 /usr/local/bin || {
    rm -rf -- "$temp_dir"
    return 1
  }
  staged="${target}.gyds-new.$$"
  if ! install -o root -g root -m 0755 "$downloaded" "$staged" ||
     ! gyds_geth_is_pinned "$staged" "$version"; then
    rm -f -- "$staged"
    rm -rf -- "$temp_dir"
    echo "Staged Geth failed validation; the installed binary was not changed." >&2
    return 1
  fi

  if [ -e "$target" ]; then
    install -d -o root -g root -m 0750 "${BACKUP_DIR:-/var/backups/gyds}" || {
      rm -f -- "$staged"
      rm -rf -- "$temp_dir"
      return 1
    }
    backup_path="${BACKUP_DIR:-/var/backups/gyds}/geth-before-node-setup-$(date -u +%Y%m%dT%H%M%SZ)-$$"
    cp -a -- "$target" "$backup_path" || {
      rm -f -- "$staged"
      rm -rf -- "$temp_dir"
      echo "Could not back up the existing /usr/local/bin/geth; it was not replaced." >&2
      return 1
    }
    echo "Saved the previous /usr/local/bin/geth to ${backup_path}."
  fi

  if ! mv -f -- "$staged" "$target"; then
    rm -f -- "$staged"
    rm -rf -- "$temp_dir"
    echo "Could not install the validated Geth binary." >&2
    return 1
  fi
  rm -rf -- "$temp_dir"
  hash -r
  GETH_BIN="$target"
  echo "Installed pinned Geth ${version} at ${GETH_BIN}."
}

gyds_network_chain_id() {
  case "${1,,}" in
    mainnet) printf '198282\n' ;;
    testnet) printf '198281\n' ;;
    *) return 1 ;;
  esac
}

gyds_network_default_port() {
  local network="${1,,}"
  local service="${2,,}"
  case "${network}:${service}" in
    mainnet:rpc) printf '8545\n' ;;
    mainnet:ws) printf '8546\n' ;;
    mainnet:p2p) printf '30303\n' ;;
    mainnet:metrics) printf '6060\n' ;;
    testnet:rpc) printf '9545\n' ;;
    testnet:ws) printf '9546\n' ;;
    testnet:p2p) printf '30304\n' ;;
    testnet:metrics) printf '6061\n' ;;
    *) return 1 ;;
  esac
}

gyds_normalize_enode_output() {
  local value="${1:-}"
  value="${value//$'\r'/}"
  if [[ "${#value}" -ge 2 && "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s\n' "$value"
}

gyds_is_valid_enode_url() {
  local value="${1:-}"
  [[ "$value" =~ ^enode://[0-9a-fA-F]{128}@([[:alnum:].-]+|\[[0-9a-fA-F:.]+\]):[0-9]{1,5}(\?[^[:space:]]*)?$ ]]
}

gyds_normalize_uint() {
  local value="${1:-}"
  [[ "$value" =~ ^[0-9]+$ ]] || return 1
  value="${value#"${value%%[!0]*}"}"
  printf '%s\n' "${value:-0}"
}

gyds_uint_le() {
  local LC_ALL=C
  local value limit
  value="$(gyds_normalize_uint "${1:-}")" || return 1
  limit="$(gyds_normalize_uint "${2:-}")" || return 1

  if [ "${#value}" -lt "${#limit}" ]; then
    return 0
  fi
  if [ "${#value}" -gt "${#limit}" ]; then
    return 1
  fi
  [[ "$value" == "$limit" || "$value" < "$limit" ]]
}

gyds_validate_and_init_genesis() {
  local genesis_file="${1:-}"
  local expected_chain_id="${2:-}"
  local data_dir="${3:-}"
  local geth_bin="${4:-}"
  local genesis_chain_id

  if [ -z "$genesis_file" ] || [ ! -f "$genesis_file" ]; then
    echo "Genesis file not found: ${genesis_file:-not specified}." >&2
    return 1
  fi
  if ! genesis_chain_id="$(jq -er \
    '.config.chainId | select(type == "number" and floor == . and . > 0)' \
    "$genesis_file" 2>/dev/null)"; then
    echo "Genesis file has no valid positive integer config.chainId." >&2
    return 1
  fi
  if [ "$genesis_chain_id" != "$expected_chain_id" ]; then
    echo "Genesis chainId ${genesis_chain_id} does not match ${expected_chain_id}." >&2
    return 1
  fi
  if [ -z "$data_dir" ] || [ -z "$geth_bin" ] || [ ! -x "$geth_bin" ]; then
    echo "A data directory and executable Geth binary are required." >&2
    return 1
  fi

  "$geth_bin" init --datadir "$data_dir" "$genesis_file"
}
