---
title: Weather forecast
last-verified: 2026-12-26
applies-to:
  - packages/system/src/builtins/weather-forecast/**
  - packages/types/src/capabilities/weather-forecast.cap.ts
  - packages/types/src/capabilities/weather-forecast-admin.cap.ts
  - packages/types/src/capabilities/weather-forecast-source.cap.ts
  - packages/types/src/helpers/bounded-json.ts
  - packages/types/src/helpers/weather-source-http.ts
  - packages/addon-pirate-weather/src/**
---

# Weather forecast

The hub answers a forecast for the home and for the places people save. It is not the device cap
`weather`, which is the reading of a device. The decision behind the shape is
[D1285](../decisions/adr-1285-the-forecast-has-one-hub-singleton-that-holds-the-chosen-source-and-a-source-is-a-row-not-a-provider.md).

| Capability | Who | What |
| --- | --- | --- |
| `weather-forecast` | a person with `weather.view` (administrators and viewers by default) | the forecast, the places the caller sees, the place search |
| `weather-forecast-admin` | administrators | the sources, the one in use, the places of the house |
| `weather-forecast-source` | the hub itself | a collection: one service translated, no state |

The builtin addon `weather-forecast` provides the first two and one source, which needs no key. An
integration such as `packages/addon-pirate-weather` adds one source per account.

## Places

| Place | Owner in the answer | Who sees it | Who changes it |
| --- | --- | --- | --- |
| the home (`home`) | `house` | everybody with `weather.view` | the site location in the system settings |
| a place of the house | `house` | everybody with `weather.view` | administrators |
| a person's place | `mine` | that person only, administrators excluded | that person |

An id is opaque, unique over both lists and never reused. People save 10 each and 100 together; the
house has 20 of its own, counted apart. A removal is never refused. The list keeps the ids of its last
200 removed places, so a reader that still names one gets `place-removed` ("choose another") and not a
failure. A place of somebody else answers `place-not-found`, exactly as one that never existed.

## One read

`getForecast({ placeId })` finds the position (the home's from `system.getSiteLocation`, a saved
place from the caller's row or the one of the house), rounds it to 2 decimals (about 1 km), and asks `ForecastCache`:

1. The kept row is younger than the interval, or the service said it still holds: serve it.
2. Otherwise one request goes to the chosen source; readers of the same place wait for that one.
3. A failure keeps the row and adds `refreshFailure` (reason and time). The source is asked again after
   5 minutes, doubling up to an hour, or after the time it asked for. An answer that is no forecast
   pauses only that place.

A forecast that could not be refreshed for 6 hours is `expired`: a screen still shows it with its age,
and whoever decides something on a value (an automation) takes it as unknown.

Nothing runs on a timer: a place nobody reads costs nothing.

**The interval** is `max(30 min, places read today x 24 h / requestsPerDay)`. The built-in source
allows itself 600 requests a day: its service bills one of ours as about 5 of a free 10,000. A Pirate
Weather account allows itself 160, half of the 322 a day that 10,000 a month gives: up to three places
refresh every 30 minutes, four every 36.

## What the numbers mean

- Quantity bases: °C, m/s, hPa, mm, %, metres (`snowfall` and `visibility` too).
- `null` is "the source does not say", never `0`. An empty `alerts` is "none now", `null` is "not
  offered".
- An hour is an **instant**. A day is a **date** in the place's time zone and never an instant: a client
  must not turn it into a moment in its own zone. A day the source does not know is absent, so a month
  view asks `from` and `to` and gets the days there are, from today on.
- `condition` is one closed list with a separate `isDay`. A code nobody translated is `unknown` and is
  logged once.
- `nextPrecipitation` is the "rain from 16" fact, worked out here from all the hourly rows whatever the
  client asks to see: the first hour of the next 24 with at least 0.1 mm and a chance of at least 50%
  (or none stated), up to the first dry hour. The client writes the sentence. `unknown` is not `none`.
- The time the service computed its forecast is not known: neither service states it per answer.
  `fetchedAtMs` is when the hub asked.

## Privacy

Only a rounded position and a zone leave the hub, with a generic `User-Agent`, to fixed hosts, without
following a redirect. A person's client never receives coordinates of a saved place. Log lines carry a
source id, a reason and counts: no position, no place name, no search text, no key. The kept rows are
named by a digest.

## Adding a source

Implement `weather-forecast-source` in the addon of the service: `listSources` (no network),
`getForecast` through `fetchBoundedJson` + `weatherFailureOfHttp`, and a Zod-parsed answer. Do not
cache, retry or limit. State `requestsPerDay` well under the allowance, a `credit` with a full and a
short text, and a `blocked` reason read from the record at the time of the call. A key is a `password`
field of an `integration-instances` record.
