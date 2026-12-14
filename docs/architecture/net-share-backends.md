---
title: Net-tools share backends (SFTP, SMB)
covers:
  - packages/addon-net-tools/src/reach/share-backend.ts
  - packages/addon-net-tools/src/reach/smb.ts
  - packages/addon-net-tools/src/reach/smb-worker.ts
  - packages/addon-net-tools/src/reach/smb-prepare.ts
  - packages/addon-net-tools/src/reach/swap-over.ts
  - packages/addon-net-tools/python/**
---

# Net-tools share backends

Read this page when a share "does not browse", or before adding a share protocol. Why SMB runs
as a Python worker: D1181.

## Routing

A share carries a `protocol`; every neutral `share*` method of `net-reach` takes a route
(`NetShareRoute`) tagged by it. The hub (`hub/files-provider.ts`) builds the route (SFTP: the
pinned host key; SMB: port 445 by default, the share name, signing, encryption, minimum
dialect, no pin) and asks the host's reach node. The node resolves a backend from its own
registry; a node that serves no backend for the protocol refuses `kind-not-supported`, and the
detail names the protocol, the node and the cause. The hub never judges a protocol with its own
registry, and never reroutes to another node.

## What a node serves

`net-reach.shareBackends` answers one row per protocol: `ready | preparing | unavailable`, and
for `unavailable` the cause. SFTP is built in. SMB is prepared off the init path
(`smb-prepare.ts`): embedded Python, the pinned `requirements-smb.txt`, an import self-check;
the backend is registered only when that passed, and `retryShareBackend` starts it again. A
node that did not answer is unknown, never "not installed" (D315): `listReachNodes`
marks it `known: false`. An agent that predates the method is taken to serve SFTP only.

## The SMB worker

One short-lived child per operation (`python/smb_worker.py`, `smbprotocol`). The first stdin
line is a JSON request carrying the sign-in; argv holds only the script path and nothing secret
is in the environment. Short operations answer one JSON line on stdout; transfers move raw bytes
(stdout for a read, stdin for a write) with `@@ <json>` events on stderr. The password is
scrubbed from anything the child prints. Signing defaults to required; SMB1 and guest sign-in
are never used.

A write is staged in `<name>.part`. `create` commits by a rename that never replaces; `replace`
commits with an atomic replace and, for ACCESS_DENIED or SHARING_VIOLATION only, falls back to
the aside swap in `swap-over.ts` (shared with SFTP).

## Manual check

`scripts/net-tools/smb-live-check.ts` runs the worker against a throwaway Samba container; it
is not part of CI.
