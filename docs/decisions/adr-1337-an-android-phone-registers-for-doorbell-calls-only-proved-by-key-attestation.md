---
id: D1337
title: An Android phone registers for doorbell calls only, proved by key attestation
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/**
  - packages/types/src/capabilities/personal-device-app.cap.ts
---

## Context

A doorbell call reached iPhones only: the push relay registers a phone by an
attestation that exists only there, so an Android phone had no push at all
(D1160 left the platform as a seam). The app for Android is installed from a
published package, not from a store, so a store-based integrity verdict would
not recognise it. Every other push the hub sends (alerts, widgets, walkie,
watch) is built for the iPhone app, and ordinary notifications on Android are
a piece of work of their own.

## Decision

An Android phone registers with `platform: 'android'` and is a phone for CALLS
ONLY: it is rung and its ring is withdrawn through the same relay send as an
iPhone, and the hub tries no other push for it, never counts it as a phone that
gets notifications, and says `callsOnly` where a page reads it. The relay
proves the device with hardware key attestation instead of an integrity
service, which needs no store and no account. The hub never takes the push
token: `callPush` says the relay holds one.

## Consequences

A registration without a `platform` is an iPhone's, and every row written
before this is one. A new kind of push has to refuse a calls-only registration
by name before it calls the relay (`isCallsOnly`). Ordinary notifications on
Android are a new decision, not a flag to remove. An emulator, or a phone
whose key is held in software only, cannot register.

This replaces the part of D1160 that left `android` without a transport.

## Enforcement

`android-calls.spec.ts`: one case per refused kind of push, the registration
shapes, the order of a ring and its cancel, the relay's answers. Nothing checks
that a new push kind asks `isCallsOnly`: review only.
