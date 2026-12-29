---
id: D1313
title: The hub proves its identity with a key of its own, for the address that was dialled and the way the caller came
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/types/src/auth/hub-proof.ts
  - packages/types/src/auth/hub-origin-parts.ts
  - packages/system/src/auth/hub-identity-key.ts
  - packages/system/src/builtins/local-auth/hub-identity-key-keeper.ts
  - server/backend/src/api/health/hub-proof-judge.ts
  - server/backend/src/api/health/hub-proof.routes.ts
  - server/backend/src/api/health/hub-arrivals.ts
  - server/backend/src/auth/default-gateways.ts
---

## Context

The identity of a hub is a key. An app keeps several addresses for one hub and chooses among them. An
app that has met a hub once should know it again at any of its addresses, before it sends anything,
with one request and with the cryptography a browser, a JavaScript engine and a phone all have.

Alternatives that were rejected:

- **The HTTPS certificate of the hub.** It changes with the addresses and with an upload, and an
  `http://` address has none.
- **The key of the mesh CA or of the device CA.** The key of a CA does not answer requests on line.
- **The session signing key.** It is symmetric, so nobody else could check a signature.
- **A key in a file beside the hub id.** The hub's own secrets are in the keychain (D797).
- **Ed25519.** Android has it in the system only from API 33; P-256 is what the CAs and the device
  certificates already use.

## Decision

The hub has one EC P-256 key that signs hub proofs and nothing else.

1. **The key** is `secret://system/global/hubIdentityKey`. It is made only when the keychain answers
   that there is none and the settings answered too. While the keychain does not answer, nothing is
   proved and no other key is used. The public half is `cluster.hubIdentity`, with the public halves
   of the keys before it.
2. **A proof** is `GET /api/hub-proof?n=<nonce>&o=<origin>`: a signature over the origin the app
   dialled, its nonce, the key id, the time and the way the hub saw the caller arrive. The text, the
   answer, the encoding and what an app checks are in `packages/types/src/auth/hub-proof.ts`, and
   `hub-proof-vectors.json` holds them for every implementation. The nonce makes an answer fresh: a
   random one for each request, used for one answer, dropped a few seconds later by the app's own
   timer. The time is signed and decides nothing; an app logs a large difference.
3. **The hub signs only for an address of its own, and only to a caller who came by the way that
   address stands for.** A home address: who dialled directly from home. A mesh address: who dialled
   directly from the mesh or from home. A public address over https: everybody whose way in is known.
   The way in is the judgement of the network policy (D809, D1276, D1310). A request that comes from
   an address of the hub itself or from its default gateway stands for others and is neither from home
   nor from the mesh. A global IPv6 address is not one of the home, whatever its prefix. When the way
   in is not known, there is no proof.
4. **A name does not say where it leads.** It counts as public over https when the hub's own tunnel
   has it, or when the operator entered it and it is not a local-only name. Every other name counts as
   one of the home, and so does a public IP address that is not over https.
5. **A refusal** has one shape and a reason. Only a caller at home is told that an address is not the
   hub's; to all others an address the hub has and one it has not give the same answer.
6. **Bounds:** requests per client and signatures per second are bounded, counted apart for home or mesh
   and the others. A gateway has a larger count, for all the clients behind it. They are counted by a
   clock that only goes forward; the address book is read for many requests at once, with a timeout and
   a greatest age. The hub proves an address from the book it has at hand, up to that age (60 s), and
   reads the next one behind. It refuses an address only from a book it read in the last 2 s; when it
   cannot read one, the answer is `not-ready`, to every caller and for every address it does not prove.

   The 60 s are the age of the book, not the time since an address changed. An address the operator
   removed can be proved for up to 60 s more. So can the address of a tunnel that stopped, counted from
   when the hub knows of the stop: at once by the event, and by the pull of the tunnel's status when the
   event is lost, which adds up to about 32 s (a pull every 30 s that may take 2 s; some seconds more when
   a read of the addresses asked just before). While the pull keeps failing, the last known address of the
   tunnel stays: a failed read says nothing about the tunnel.

   This is accepted. The address was the hub's own until then, and the proof is for that address and one
   nonce only. In return an app gets its answer without waiting for a read of the addresses.

7. **The public key** is `GET /api/hub-identity`, and `auth.getHubIdentity` for a signed-in caller. It
   has one form: SubjectPublicKeyInfo in DER with the point uncompressed, 91 bytes, in base64url without
   padding. Every other form of a key is refused, a compressed point included, so that all apps keep the
   same bytes and the same fingerprint. The ids of the earlier keys are for callers at home, on the mesh
   or signed in. The link of an enrollment
   code carries the fingerprint of the key (`hk`). `auth.getHubIdentity`, and only it, also says whether
   calls from home were seen to reach the hub through its gateway (`homeThroughGateway`): a fact about
   the hub's network for a choice of its owner, and no proof of anything.

## Consequences

- An app keeps the fingerprint of the key. A hub with a new key is a new hub to it, until the person
  signs in again. That happens after a reset of the keychain, and after a restore without the master
  key. `docs/architecture/authentication.md` has the cases.
- The key belongs to the hub's data and master key.
- An address the hub does not list gets no proof: the operator adds it on the Network page.
- Encryption is the task of HTTPS.

## Enforcement

`hub-proof.spec.ts` (types) runs the vectors on Node's crypto and on WebCrypto.
`hub-identity-key.spec.ts` and `hub-identity-key-keeper.spec.ts` hold when a key is made, and that its
private half is in the keychain only. `hub-proof.routes.spec.ts` holds who gets a proof for what.
`check-viewer-planes-device-gated` fails when the route no longer judges the caller
before it signs, or judges only one of the two books: the one at hand and the one just read.
