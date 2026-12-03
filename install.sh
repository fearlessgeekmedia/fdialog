#!/usr/bin/env bash
# fdialog installer: build the CLI, then install the binary to a bin directory.
#
#   ./install.sh              ask where to install (uses fdialog itself)
#   ./install.sh --user       ~/.local/bin
#   ./install.sh --system     /usr/local/bin
#   ./install.sh --prefix DIR custom directory
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Under doas/sudo, HOME points at the target account (usually /root). Prefer
# the invoking user's home for the personal install path when it is known.
resolve_user_home() {
  local user="${DOAS_USER:-${SUDO_USER:-}}"
  if [ -z "$user" ]; then
    user="$(logname 2>/dev/null || true)"
  fi
  [ -n "$user" ] || return 0
  getent passwd "$user" 2>/dev/null | cut -d: -f6 || true
}

invoker_home="$(resolve_user_home)"
user_bin="${invoker_home:-${HOME:-$here}}/.local/bin"
system_bin="/usr/local/bin"
bin_src="$here/dist/fdialog"

mode=""
prefix=""
do_build=1

info() { printf 'fdialog installer: %s\n' "$*"; }
die() {
  printf 'fdialog installer: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: ./install.sh [options]

Build fdialog and install the binary.

Options:
  --user            install to ~/.local/bin
  --system          install to /usr/local/bin
  --prefix DIR      install to DIR
  --no-build        use the existing dist/fdialog without rebuilding
  -h, --help        show this help

Without --user, --system or --prefix, the installer asks with fdialog itself.
When run as root, the chooser defaults to a system-wide install.
EOF
}

set_mode() {
  [ -z "$mode" ] || die "choose only one of --user, --system or --prefix"
  mode="$1"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --user) set_mode user ;;
    --system) set_mode system ;;
    --prefix)
      [ "$#" -ge 2 ] || die "--prefix requires a directory"
      set_mode prefix
      prefix="$2"
      shift
      ;;
    --prefix=*)
      set_mode prefix
      prefix="${1#*=}"
      ;;
    --no-build) do_build=0 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "unknown option \"$1\" (try --help)" ;;
  esac
  shift
done

[ "$mode" != prefix ] || [ -n "$prefix" ] || die "--prefix requires a directory"

# ---- dependencies and build -----------------------------------------------

ensure_bun() {
  command -v bun >/dev/null 2>&1 && return 0

  local bun_home="${HOME:-$here}"
  if [ -x "$bun_home/.bun/bin/bun" ]; then
    PATH="$bun_home/.bun/bin:$PATH"
    export PATH
    return 0
  fi

  info "Bun is not installed; installing it to $bun_home/.bun"
  command -v curl >/dev/null 2>&1 || die "Bun is required to build fdialog; install it from https://bun.sh"
  curl -fsSL https://bun.sh/install | bash || die "could not install Bun"
  PATH="$bun_home/.bun/bin:$PATH"
  export PATH
  command -v bun >/dev/null 2>&1 || die "Bun was installed but bun is not on PATH"
}

if [ "$do_build" -eq 1 ]; then
  ensure_bun
  info "installing dependencies"
  (cd "$here" && bun install) || die "bun install failed (make sure node_modules and bun.lock are writable by $(id -un))"
  info "building fdialog"
  (cd "$here" && bun run build) || die "build failed"
fi

[ -f "$bin_src" ] || die "no built binary at dist/fdialog (install Bun and rerun, or run 'bun run build')"
chmod +x "$bin_src" 2>/dev/null || true
"$bin_src" --version >/dev/null 2>&1 || die "the fdialog binary does not run on this system"

# ---- destination ----------------------------------------------------------

have_tty() { (exec 3<>/dev/tty) 2>/dev/null; }

choose_mode() {
  have_tty || die "no terminal to ask on; pass --user, --system or --prefix"
  local out
  local user_checked=true system_checked=false
  if [ "$(id -u)" -eq 0 ]; then
    user_checked=false
    system_checked=true
  fi
  if ! out="$("$bin_src" "$here/installer-files/choose-target.xml" \
    --set "user_bin=$user_bin" \
    --set "system_bin=$system_bin" \
    --set "user_checked=$user_checked" \
    --set "system_checked=$system_checked" \
    --format env --quiet)"; then
    info "cancelled"
    exit 1
  fi
  case "$out" in
    *"target_choice='system'"*) mode=system ;;
    *) mode=user ;;
  esac
}

[ -n "$mode" ] || choose_mode

case "$mode" in
  user) dest_dir="$user_bin" ;;
  system) dest_dir="$system_bin" ;;
  prefix) dest_dir="$prefix" ;;
  *) die "internal error: unknown mode \"$mode\"" ;;
esac

elevate() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v doas >/dev/null 2>&1; then
    doas "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    die "administrator permission is required for $dest_dir, but neither doas nor sudo is available"
  fi
}

if [ ! -d "$dest_dir" ]; then
  mkdir -p "$dest_dir" 2>/dev/null || elevate mkdir -p "$dest_dir"
fi

if [ -w "$dest_dir" ]; then
  install -m 0755 "$bin_src" "$dest_dir/fdialog"
else
  info "installing to $dest_dir (administrator permission required)"
  elevate install -m 0755 "$bin_src" "$dest_dir/fdialog"
fi

if ! version="$("$dest_dir/fdialog" --version 2>/dev/null)"; then
  die "installed $dest_dir/fdialog but it does not run"
fi

# ---- report ---------------------------------------------------------------

path_note=""
case ":$PATH:" in
  *":$dest_dir:"*) ;;
  *) path_note="$dest_dir is not on your PATH. Add it to your shell profile, then open a new terminal." ;;
esac

if have_tty; then
  "$bin_src" "$here/installer-files/installed.xml" \
    --set "version=$version" \
    --set "bin_path=$dest_dir/fdialog" \
    --set "path_note=$path_note" >/dev/null || true
fi

info "installed $version to $dest_dir/fdialog"
if [ -n "$path_note" ]; then
  info "$path_note"
fi
