#!/usr/bin/env bash
# Can a container host's update check read this published tag? (planning#1723)
#
#   check-image-manifest.sh <repository on ghcr.io> <tag>
#
# The Unraid Docker page asks for the tag with a fixed Accept list that has no plain OCI
# image manifest. A tag pushed as one answers 404 there, and every host shows "not
# available" instead of an update. This asks with exactly that list, without signing in,
# as such a host does. Exit 0 = readable, 1 = not.
set -euo pipefail

REPOSITORY="${1:?repository, e.g. dominevo/dominevo}"
TAG="${2:?tag, e.g. intel-latest}"
ACCEPT='application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.docker.distribution.manifest.v2+json,application/vnd.oci.image.index.v1+json'
ATTEMPTS="${CHECK_IMAGE_ATTEMPTS:-5}"

status=none
for attempt in $(seq 1 "$ATTEMPTS"); do
  token="$(curl -fsS --max-time 20 "https://ghcr.io/token?scope=repository:${REPOSITORY}:pull" |
    sed -n 's/.*"token":"\([^"]*\)".*/\1/p' || true)"
  status="$(curl -sS --max-time 20 -o /dev/null -I -w '%{http_code}' \
    -H "Authorization: Bearer ${token}" -H "Accept: ${ACCEPT}" \
    "https://ghcr.io/v2/${REPOSITORY}/manifests/${TAG}" || true)"
  if [ "$status" = 200 ]; then
    echo "image manifest: ${REPOSITORY}:${TAG} is readable by a host's update check"
    exit 0
  fi
  [ "$attempt" = "$ATTEMPTS" ] || sleep 5
done

echo "image manifest: ${REPOSITORY}:${TAG} answered ${status} to a host's update check." >&2
echo "Push it with Docker media types (oci-mediatypes=false in release.yml)." >&2
exit 1
