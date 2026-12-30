#!/usr/bin/env bash
# Deletes the older copies of the big Actions caches, newest kept.
#
# A repository has 10 GB of caches. A publish changes the lockfile, so it saves a new
# Nx cache (~2.7 GB) and a new npm cache (~0.6 GB); after three publishes in a day the
# least recently used entry is dropped, and that was `node_modules`: every test job
# then installs again (~75 s each). Only entries of this ref are touched.
#
# usage: prune-actions-caches.sh <ref> [keep]      needs `actions: write` in GH_TOKEN
set -euo pipefail
REF=${1:?ref, for example refs/heads/main}
KEEP=${2:-1}
for PREFIX in nx- node-cache-; do
  gh cache list --ref "$REF" --key "$PREFIX" --sort created_at --order desc --limit 100 \
    --json id,key --jq ".[${KEEP}:][] | [.id, .key] | @tsv" |
    while IFS=$'\t' read -r ID KEY; do
      echo "prune: $KEY"
      gh cache delete "$ID" || echo "prune: $ID was already gone"
    done
done
