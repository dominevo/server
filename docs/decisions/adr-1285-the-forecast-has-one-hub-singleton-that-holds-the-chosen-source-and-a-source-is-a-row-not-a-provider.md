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
- A source states `requestsPerDay`, well under its service's allowance. The hub divides it in two: a
  part for the home and the places of the house, large enough to keep all of them under 6 hours, and
  the rest for the places of people. Each part has its own interval,
  `max(30 min, places x 24 h / its requests)`, never earlier than the expiry the service named. The
  limit is the source's total, with a few requests kept for the home alone: a part that shrinks slows
  the next requests and refuses none. One person starts a bounded number of new places a day. One shared pool was the
  alternative: it lets the lists of people decide how old the forecast of the home is.
- A forecast is believed for 6 hours by its AGE alone, whatever made it old, and the answer says why.
- Coordinates are rounded to 2 decimals when they are stored, in the key and in the request.

## Consequences

- A new service is one small provider. It must not cache, retry or limit by itself.
- The operator picks a source in the weather settings, not among the providers of a capability.
- Request counts are in memory. A restart starts them again, and the kept forecasts keep it from
  asking again at once.
- With many places the forecast is refreshed less often than every 30 minutes. The admin list shows
  both intervals in force. On a small allowance the places of people can pass 6 hours; they then say
  they wait for their turn.
- A kept forecast lives as long as a place is there: removing the last place at a position, or
  deleting its person, deletes it.
- The place search uses the chosen source when it can search and the built-in one otherwise. A name is
  not a forecast, so this mixes nothing; its credit names who answered.

## Enforcement

`packages/system/src/builtins/weather-forecast/__tests__/forecast-cache.spec.ts` (one source, single
flight, back-off, limits), `forecast-fairness.spec.ts` (the two parts, the limit of a person, what a
removal deletes) and `weather-forecast-provider.spec.ts` beside it (places per person, no
position in a log line). That a source holds no cache of its own is review only.
