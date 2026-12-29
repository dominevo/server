---
title: Weather forecast
last-verified: 2026-12-27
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
integration such as `packages/addon-pirate-weather` adds one source per account. The people see it in the
Calendar app ([Native apps](native-apps.md)).

## Places

| Place | Owner in the answer | Who sees it | Who changes it |
| --- | --- | --- | --- |
| the home (`home`) | `house` | everybody with `weather.view` | the site location in the system settings |
| a place of the house | `house` | everybody with `weather.view` | administrators |
| a person's place | `mine` | through this capability that person only | that person |

An id is opaque, unique over both lists and never reused. People save 10 each and 100 together; the
house has 20 of its own, counted apart. A removal is never refused. The list keeps the ids of its last
200 removed places, so a reader that still names one gets `place-removed` ("choose another") and not a
failure. A place of somebody else answers `place-not-found`, exactly as one that never existed.

A removed place takes its kept forecasts with it, from memory and from disk, unless the home, the house or
another person has a place at the same rounded position. Deleting a person removes their whole row the
same way (`weather-forecast-admin.removeUser`, called by `local-auth`, which repeats it until it ends).

`listPlaces` answers also when the position of the home cannot be read: the home then has
`hasPosition: null` and `timeZone: null`, which is not `false` ("nobody set it").

## One read

`getForecast({ placeId })` finds the position (the home's from `system.getSiteLocation`, a saved
place from the caller's row or the one of the house), rounds it to 2 decimals (about 1 km), and asks `ForecastCache`:

1. The kept row is younger than the interval, or the service said it still holds (believed for 6 hours
   at most): serve it.
2. Otherwise one request goes to the chosen source; readers of the same place wait for that one.
3. A failure keeps the row and adds `refreshFailure` (reason and time). The source is asked again after
   5 minutes, doubling at each failure in a row up to an hour, or after the time it asked for when that
   is later. Requests that were out at the same time and fail together are one failure. A source whose
   addon does not answer is paused the same way. An answer that is no forecast pauses only that place.

A forecast that is 6 hours old or older is `expired`, whatever the cause: a screen still shows it with its
age, and whoever decides something on a value (an automation) takes it as unknown. The answer says why it
is old: `refreshFailure`, or `waitsForTurnUntilMs` when nothing failed and the place waits for its turn in
the requests of the day.

One forecast is kept per position, whoever reads it. Through a place, its age and the time of a failure
are never older than the place itself (`forecast-for-place.ts`); a forecast that was already `expired`
when the place was added counts as none. The places of one position share the forecast.

After another source is chosen the forecasts of the one before leave memory at once and are never served.

Nothing runs on a timer: a place nobody reads costs nothing.

The same rows answer the `weather` [service](services.md) (`weather-service-source.ts`), which is how a
widget, an automation or a notification rule reads a value. It has no cache of its own. It waits
2 seconds for a refresh that is due, then serves the row it holds; when the new forecast lands,
`service.changed` names the home and the places of the house at that position, or every item (`item: null`)
when a person has a place there. Past 6 hours the answer is `null` with `expired`.

## Who may spend the requests

`requestsPerDay` is shared by the interval (`request-share.ts`): two parts, each with its own,
`max(30 min, places x 24 h / its requests)`:

| Part | Requests | Places |
| --- | --- | --- |
| the house | enough for every half hour, up to 101 a day (5/8 of a small allowance), or all that 100 places of people leave | the home and every place of the house |
| people | the rest, less 10 kept for the home | the places of people served in the last day |

A place counts for people only once a forecast was served for it, and stops when it is removed or not read
for a day. 
The limit is the total: nobody passes `requestsPerDay`, and the last 10 are for the home alone, which asks
every 5 hours once it is down to them. When places are added or removed the parts change, so the next
requests come slower or faster; nobody is refused for what was spent before. Only a place nobody read
before must also leave the house what the house has not spent yet.

The home and the places of the house therefore stay under 6 hours on a hub with every place it
may hold; the places of people may not on a small allowance, and then say so. One person reads at most 20
places a day the hub holds no forecast for; past that the answer is `request-limit` for that person only.

| Source | Requests a day | The home alone | Home + 20 | 100 places of people |
| --- | --- | --- | --- | --- |
| built-in (its service bills one of ours as about 5 of a free 10,000) | 600 | 30 min | 4.2 h | 5.1 h |
| a Pirate Weather account (half of the 322 a day that 10,000 a month gives) | 160 | 30 min | 5 h | 48 h |

**The search** has 500 requests a day, of which one person takes at most 60 an hour and 100 a day. The same
search asked again while it runs is one request, and its answer is kept for a day. A phone widget or a watch
reads the weather and does not search: `searchPlaces` needs `create`.

## What the numbers mean

- Quantity bases: °C, m/s, hPa, mm, %, metres (`snowfall` and `visibility` too).
- `null` is "the source does not say", never `0`. An empty `alerts` is "none now", `null` is "not
  offered".
- An hour is told **from its start**: water, chance, gust and UV are those of the hour that begins at
  `startMs`. A service that states them for the hour before is shifted by its source; the last hour then
  has none and says `null`. Condition codes of rain and snow move with their water, those of the sky do
  not.
- The strongest wind and gust of a day are the highest of its hours, `null` when hours are missing.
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
source id, a reason and counts: no position, no place name, no search text, no key. The hub's HTTP server
writes no access log. The kept rows are
named by a digest.

## Adding a source

Implement `weather-forecast-source` in the addon of the service: `listSources` (no network),
`getForecast` through `fetchBoundedJson` + `weatherFailureOfHttp`, and a Zod-parsed answer. Do not
cache, retry or limit. State `requestsPerDay` well under the allowance, a `credit` with a full and a
short text, and a `blocked` reason read from the record at the time of the call. A key is a `password`
field of an `integration-instances` record.
