#!/bin/zsh -f
# Prepare an empty encrypted workspace and rehearse with synthetic data only.
unsetopt XTRACE VERBOSE
set -e -o pipefail
umask 077

workspace="$HOME/Library/Application Support/MacroLensEvaluation"
image="$workspace/pilot-v1.dmg"
legacy_pending="$workspace/.pilot-v1-pending.dmg"
tool_dir="${0:A:h}"

fail() {
  print -u2 -r -- "$1"
  exit 1
}

private_owner() {
  [[ ! -L "$1" ]] &&
    [[ "$(stat -f '%u:%Lp' "$1")" = "$(id -u):$2" ]] &&
    /bin/ls -lde "$1" | awk 'NR > 1 { bad = 1 } END { exit (NR == 0 || bad) }'
}

excluded() {
  /usr/bin/tmutil isexcluded "$1" | awk '$1 == "[Excluded]" { ok = 1 } END { exit !ok }'
}

[[ $# = 0 || ( $# = 1 && "$1" = --check ) ]] || fail 'Invalid setup option.'
[[ -d "$workspace" && "$(cd -P "$workspace" && pwd -P)" = "$workspace" ]] &&
  private_owner "$workspace" 700 && excluded "$workspace" ||
  fail 'The approved folder must be canonical, owner-only, and excluded from Time Machine.'
[[ ! -e "$image" && ! -L "$image" && ! -e "$legacy_pending" && ! -L "$legacy_pending" ]] ||
  fail 'An existing or pending image was found. Setup made no changes.'
node_bin="$(command -v node)" || fail 'Node is required for the synthetic rehearsal.'
tools_root="${MACROLENS_CLOUDFLARE_TOOLS:-/private/tmp/macrolens-build-tools}"
MACROLENS_CLOUDFLARE_TOOLS="$tools_root" "$node_bin" --input-type=module -e '
  const { tooling } = await import(process.argv[1]);
  tooling("esbuild");
  tooling("sharp");
' "file://$tool_dir/resolve.mjs" >/dev/null 2>&1 || fail 'The existing local image tools are unavailable.'
if [[ "$1" = --check ]]; then
  print 'Workspace and tooling preflight passed.'
  exit 0
fi
[[ -t 0 ]] || fail 'Run setup in your Terminal for hidden passphrase entry.'
unset passphrase repeated
read -rs 'passphrase?New disk image passphrase (hidden): '
printf '\n'
read -rs 'repeated?Repeat passphrase (hidden): '
printf '\n'
[[ ${#passphrase} -ge 16 && "$passphrase" = "$repeated" ]] ||
  fail 'Passphrases must match and contain at least 16 characters.'
unset repeated

lock="$workspace/.setup.lock"
mkdir -m 700 "$lock" || fail 'Setup is already running or requires owner review.'
staging=
scratch=
attached=0
cleanup() {
  unset passphrase repeated
  if [[ -n "$scratch" ]] && (( attached )); then
    /usr/bin/hdiutil detach "$scratch/mount" >/dev/null || {
      print -u2 'Could not detach the temporary image. Setup did not complete.'
      return 1
    }
  fi
  [[ -z "$scratch" ]] || rm -rf -- "$scratch"
  [[ -z "$staging" ]] || rm -rf -- "$staging"
  rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
staging="$(mktemp -d "$workspace/.setup.XXXXXXXX")"
scratch="$(mktemp -d /private/tmp/macrolens-owner-mount.XXXXXXXX)"
pending="$staging/pilot-v1.dmg"
mkdir -m 700 "$scratch/mount"
private_owner "$staging" 700 && excluded "$staging" && private_owner "$scratch" 700 ||
  fail 'Temporary directory checks failed.'
printf '%s\0' "$passphrase" |
  /usr/bin/hdiutil create -size 256m -fs APFS -volname MacroLensPrivate -encryption AES-256 -stdinpass "$pending" >/dev/null
private_owner "$pending" 600 && excluded "$pending" &&
  /usr/bin/hdiutil isencrypted "$pending" 2>/dev/null | awk '$0 ~ /encrypted: YES/ { ok = 1 } END { exit !ok }' ||
  fail 'Encrypted backing file checks failed.'
attached=1
printf '%s\0' "$passphrase" |
  /usr/bin/hdiutil attach -stdinpass -nobrowse -owners on -mountpoint "$scratch/mount" "$pending" >/dev/null ||
  { attached=0; fail 'Could not mount the encrypted image.'; }
unset passphrase
mkdir -m 700 "$scratch/mount/pilot-v1"
private_owner "$scratch/mount/pilot-v1" 700 && excluded "$scratch/mount/pilot-v1" ||
  fail 'Mounted workspace checks failed.'
TMPDIR="$scratch/mount/pilot-v1" MACROLENS_CLOUDFLARE_TOOLS="$tools_root" \
  /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*)' \
  "$node_bin" "$tool_dir/local-evaluation.mjs" rehearse
[[ -z "$(ls -A "$scratch/mount/pilot-v1")" ]] || fail 'Synthetic workspace cleanup was incomplete.'
/usr/bin/hdiutil detach "$scratch/mount" >/dev/null
attached=0
# Keep an existing destination intact if two setup processes race.
[[ ! -e "$image" && ! -L "$image" ]] || fail 'Another setup created the final image.'
/bin/mv -n "$pending" "$image"
[[ ! -e "$pending" ]] || fail 'Another setup created the final image.'
private_owner "$image" 600 && excluded "$image" || fail 'Final image checks failed.'
print 'Encrypted workspace verified, synthetic rehearsal cleaned up, and disk image detached.'
