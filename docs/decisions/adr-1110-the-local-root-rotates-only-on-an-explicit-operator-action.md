---
id: D1110
title: The local root rotates only for a root reason or on an explicit operator action
status: accepted
date: 2026-11-30
supersedes:
applies-to:
  - packages/system/src/tls/**
---

## Context

D227 says the hub never reissues its local root on its own: SAN drift renews the
leaf alone, and the root changes only for root-level reasons (absent, expiring,
unconstrained, not the issuer). That left an operator with no way to move a hub
off a root that is healthy but wrong: a hub minted before the product rename
still serves a leaf issued by a root whose subject carries the old name, while a
new root is named `Dominevo Local CA — <hub name>`. The only lever was deleting
files under `tls/` by hand, which loses the old root and its key.

## Decision

The local root rotates for exactly two kinds of reason: the root-level faults of
D227, and **an explicit operator action** (`local-network.rotateLocalCa`, the
"Rotate local CA" button on Identity → Certificates). The action mints a new
root named with `localCaCommonName(hubName)`, reissues the leaf under it and
puts the pair on the HTTPS listener at once. It is refused while an uploaded
certificate is served, exactly like "Regenerate". The previous root and its key
are copied to `dominevo-ca.{crt,key}.pre-rotate-<timestamp>` first and never
deleted. Old and new fingerprints are logged, never key material. The mesh CA is
a separate authority and is never touched.

Nothing else may call it: no boot path, no scheduler, no address change.

## Consequences

- Every browser, OS keychain and app that trusted the old root must trust the new
  one. The card's "CA replaced" notice is raised and "Download CA" serves the new root.
- The desktop viewer pins the issuer fingerprint per hub and refuses a mismatch
  without one-click acceptance: its operator clears the hub entry and re-trusts.
  The `dominevo` CLI trusts only `~/.dominevo/<host>.ca.pem`: the operator drops
  the new PEM there.
- Cluster nodes keep their mesh access (a different CA). An agent's HTTPS leaf
  still chains to the old root, kept aside, until "Renew HTTPS" on that node:
  the hub signs under the new root and tells the agent the root rotated, so it
  re-pins.

## Enforcement

`packages/system/src/tls/__tests__/rotate-local-ca.spec.ts`: the new subject,
a leaf that chains to it, the old root kept aside, and the refusal in uploaded mode.
