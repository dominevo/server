---
id: D1285
title: The forecast has one hub singleton that holds the chosen source, and the choice is a stored source id, not a provider
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/system/src/builtins/weather-forecast/**
  - packages/types/src/capabilities/weather-forecast.cap.ts
  - packages/types/src/capabilities/weather-forecast-admin.cap.ts
  - packages/types/src/capabilities/weather-forecast-source.cap.ts
---

## Context

The hub needs a weather forecast for screens, widgets and later automations, from a built-in free
service or from an account of the operator's own. The ready answer for "several addons, one in use" is
one singleton capability with several providers and `setActiveSingleton`. It fails here in three ways:

- One addon can offer several sources: an integration with two accounts is one provider. Choosing the
  provider does not say which account.
- The cache, the limits, the places and the "last refresh failed" answer would live in every provider,
  and each new service would write them again and differently. A free allowance is spent by the hub as
  a whole, so nothing below the hub can hold it.
- Changing the provider would throw the kept forecast away, or let the new one serve rows it never
  fetched.

A second design, one source per person or per place, multiplies the calls and lets two screens of one
home tell two stories.

## Decision

`weather-forecast-source` is a collection: a source translates one service and holds no state.
`weather-forecast` is a hub-only singleton that owns the places, the cache, the interval, the back-off
and the daily request limit. The source in use is ONE for the hub and is stored as a source id
(`<addonId>:<sourceId>`; none stored = the built-in source). It is chosen on `weather-forecast-admin`,
with the places of the house, in a capability of its own because a capability scope reaches every method of its capability, and the
person's one is handed to widgets.

- A kept forecast belongs to its source and is never served in the name of another. A chosen source
  that is gone or blocked stays chosen: the answer says why there is no refresh, and nothing takes its
  place unasked.
- A source states `requestsPerDay`, well under its service's allowance. The hub derives the interval
  from it: `max(30 min, places read today x 24 h / requestsPerDay)`, never earlier than the expiry the
  service named, and stops at the limit.
- Coordinates are rounded to 2 decimals when they are stored, in the key and in the request.

## Consequences

- A new service is one small provider. It must not cache, retry or limit by itself.
- The operator picks a source in the weather settings, not among the providers of a capability.
- Request counts are in memory. A restart starts them again, and the kept forecasts keep it from
  asking again at once.
- With many places the forecast is refreshed less often than every 30 minutes. The admin list shows
  the interval in force.
- The place search uses the chosen source when it can search and the built-in one otherwise. A name is
  not a forecast, so this mixes nothing; its credit names who answered.

## Enforcement

`packages/system/src/builtins/weather-forecast/__tests__/forecast-cache.spec.ts` (one source, single
flight, back-off, limits) and `weather-forecast-provider.spec.ts` beside it (places per person, no
position in a log line). That a source holds no cache of its own is review only.
