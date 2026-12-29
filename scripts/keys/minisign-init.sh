#!/bin/sh
set -eu

usage="usage: minisign-init.sh [cli|publish]"
[ $# -le 1 ] || { echo "$usage" >&2; exit 2; }
kind="${1:-cli}"

repo="$(cd "$(dirname "$0")/../.." && pwd)"
case "$kind" in
  cli)
    public_key="$repo/apps/cli/update-key.pub"
    secret_key="${MINISIGN_SECRET_KEY:-$HOME/.minisign/minisign.key}"
    trusted_by="the CLI"
    ;;
  publish)
    public_key="$repo/apps/server-app/update-key.pub"
    secret_key="${PUBLISH_MINISIGN_SECRET_KEY:-$HOME/.minisign/rumo-publish.key}"
    trusted_by="the server app"
    ;;
  *)
    echo "$usage" >&2
    exit 2
    ;;
esac

if ! command -v minisign >/dev/null 2>&1; then
  echo "minisign is not installed (brew install minisign)" >&2
  exit 1
fi
if [ -e "$public_key" ]; then
  echo "$public_key already exists; refusing to overwrite the key $trusted_by trusts" >&2
  exit 1
fi
if [ -e "$secret_key" ]; then
  echo "$secret_key already exists; refusing to overwrite a secret key" >&2
  exit 1
fi

mkdir -p "$(dirname "$secret_key")"
minisign -G -p "$public_key" -s "$secret_key"

if [ "$kind" = "publish" ]; then
  cat <<TEXT

Created the publish signing key.

  public key: $public_key
  secret key: $secret_key

Create the two secrets of the repository, then back up the key and its password somewhere safe:

  gh secret set PUBLISH_MINISIGN_KEY < "$secret_key"
  gh secret set PUBLISH_MINISIGN_PASSWORD

The second command asks for the password. Create both secrets BEFORE merging apps/server-app/update-key.pub:
with the public key in the repository and a secret missing, publishing fails.
TEXT
  exit 0
fi

cat <<TEXT

Created the CLI update signing key.

  public key: $public_key
  secret key: $secret_key

Keep the secret key and its password off GitHub. Back both up somewhere safe:
a lost key means a new key and a CLI release built with it.

Commit apps/cli/update-key.pub and merge it BEFORE building the CLI release you
want to trust it. A CLI built earlier has no key built in and checks checksums only.
Sign each release with: pnpm --filter @rumo/cli release:sign <cli-vX.Y.Z>
TEXT
