---
id: D1235
title: Extra header values of an AI provider live in the keychain, and plain ones move there at start
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-ai/src/header-secrets.ts
  - packages/addon-ai/src/provider-store.ts
  - packages/addon-ai/src/record-kinds.ts
  - packages/addon-ai/src/kinds/http-connection.ts
---

## Context

An AI provider can carry extra request headers. Their values often hold a gateway key, but only
the provider's `apiKey` was a secret (D878): the header values sat in plain text in the row, and the
admin API returned them.

D878 says a raw credential is moved by a method the operator runs, never at boot. Here that leaves the
key readable on every hub whose operator does not know there is something to run.

A cloud consent is bound to a fingerprint of the address and the headers (D1233). A move that changed
the fingerprint would withdraw the consent of every person.

## Decision

The value of every extra header, whatever its name, is a secret of the provider's row, stored by the
records facade like the `apiKey` (D879). The row keeps the names.

Plain values are moved by the `ai` addon at start, on the hub, an exception to D878 for this field.
Per row, the keychain is written first and the row after it, only if the row has not changed since it
was read. A failure leaves the row as it was, is logged without a value, and is retried at the next
start.

Everything that needs the headers, the fingerprint included, uses the resolved values. A value the
keychain cannot serve fails the call as `unavailable`; the request is never sent without the header.
No read returns a value, only that one is set. A renamed header needs its value typed again.

## Consequences

- Every other raw credential still follows D878: no move at boot.
- A hub with a locked keychain keeps the plain values, and keeps working, until a start with the
  keychain open.
- A database copy or a backup made before the move still holds the plain values. Replacing such a key
  at the vendor is the operator's choice.

## Enforcement

`provider-header-secrets.spec.ts` (move, failure, redaction, refusal) and `assist-cloud-consent.spec.ts`
(same fingerprint, same consent after the move). Nothing scans for a new plain field that may hold a
credential: review only.
