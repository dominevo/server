---
id: D1340
title: The live protocol is always offered, and the hub says which one to take when none is chosen
status: accepted
date: 2026-12-31
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/turn/**
  - packages/addon-pipeline/src/stream-broker/media-socket/**
  - packages/types/src/media-protocol/live-protocol-default.ts
---

## Context

The hub had a setting (`liveWsEnabled`, off by default) and the app had its own choice of
protocol. Two switches for one thing: a person who chose the protocol in the app got WebRTC
without a word, because the hub's switch was off, and nothing on the screen said so.

## Decision

The hub has no switch. The socket and the data channel are always offered, and the choice lives in
the app. For a person who chose none the hub says one word, `liveProtocolDefault`: `webrtc` when a
switched-on TURN provider answers a `turn:` or `turns:` address, `hub` when none does. A STUN
address is no relay. The word is kept in memory and read again off every request path: at start,
on the events after which a provider may answer differently, and on the broker's reconcile timer.
A read that failed or took too long, and a provider that is installed but not up yet, say nothing:
the word known last stays, and before any was known it is `webrtc`.

It is said in four places: `GET /addon/stream-broker/live-ws?default=1` (signed in), `welcome`,
`stream-broker.getLiveProtocolDefault`, and the doorbell ring push. The plain `GET` stays 204 with
no body. A phone's `liveProtocol: 'auto'` is stored as given and resolved when a live view is
opened from a notification.

A stored `liveWsEnabled` is deleted by a migration of the addon. The four limits of the plane stay.

## Consequences

- An operator cannot turn the plane off. It admits nobody without a person's ticket and reach
  (D1292), and its limits hold.
- Installing, switching off or removing a TURN provider changes the word without a restart.
  Open connections are left alone.
- A provider that answers an empty list counts as having no relay, whatever its reason is for it.

## Enforcement

`live-protocol-word.spec.ts`, `live-protocol-wiring.spec.ts`, `media-socket.spec.ts` (the two
`GET`s, `welcome`, and that a changed word ends nothing).
