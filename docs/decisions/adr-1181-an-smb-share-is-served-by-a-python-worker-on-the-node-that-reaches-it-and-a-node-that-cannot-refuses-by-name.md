---
id: D1181
title: An SMB share is served by a Python worker on the node that reaches it, and a node that cannot refuses by name
status: accepted
date: 2026-12-14
supersedes:
applies-to:
  - packages/addon-net-tools/src/reach/**
  - packages/addon-net-tools/python/**
  - packages/addon-net-tools/src/hub/files-provider.ts
  - packages/types/src/capabilities/net-reach.cap.ts
---

## Context

net-tools shares are routed by protocol (the neutral `share*` methods). Only SFTP had a
backend. SMB is what most NAS and Windows machines serve. No maintained pure-JS SMB2/3 client
supports signing, encryption and the dialects a current server demands; the maintained
implementations are native or Python (`smbprotocol`). A native Node module would have to be built for every node's ABI (Node and Electron), and an
SMB session inside the addon process would be long-lived next to the shell and SFTP paths.

## Decision

The SMB client is `smbprotocol` run by a Python worker that net-tools ships (`python/`). One
short-lived child process serves one operation; the sign-in travels on the first stdin line
and never on argv or the environment, and the child's stderr is scrubbed of the password before
it is logged or returned. Bytes cross the process boundary as raw stdout (read) or stdin (write).
A write is always staged in `<name>.part`: `create` commits by a rename that never replaces;
`replace` commits with an atomic replace and, only when the server answers ACCESS_DENIED or
SHARING_VIOLATION, falls back to the shared aside swap (`swap-over.ts`), so a failed write
leaves the original.

The node prepares the worker off the init path (never awaited): embedded Python, the pinned
requirements, an import self-check. The backend is registered only when that succeeded, and
the node advertises `shareBackends` (`ready | preparing | unavailable` with the cause). A node
without Python (Windows ARM64, musl) is `unavailable` by name; nothing is rerouted
automatically. The hub judges a share by the node that reaches it, asked once per node; a node
that does not answer is unknown, never "not installed" (D315). An SMB route has no host key to
pin; SFTP keeps its pin. SMB signing defaults to required, encryption to if-offered, minimum
dialect SMB2; SMB1 and guest sign-in are never offered.

## Consequences

`encryption: off` cannot switch off encryption a server requires. A concurrent create of the same name can collide on the `.part` (the loser
is refused `exists` or `failed`). An older node answers `node-outdated` for an SMB route; it is
never sent as SFTP. The first SMB use on a node costs a pip install; offline nodes stay
`unavailable` until the operator retries (`retryShareBackend`).

## Enforcement

`smb-backend`, `smb-replace`, `smb-streams`, `smb-routing`, `share-backends-advert` specs and
the Python worker unit tests (`python/test_smb_worker.py`); the secret guards
(`check-secret-fields-declared`, `check-secret-files-owner-only`) keep the password off disk.
