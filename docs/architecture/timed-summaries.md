---
title: How an addon adds a timed summary
last-verified: 2026-12-27
applies-to:
  - packages/types/src/notification/timed-summary/timed-summary-engine.ts
  - packages/types/src/notification/timed-summary/summary-types.ts
  - packages/types/src/notification/timed-summary/summary-raise.ts
covers:
  - packages/types/src/notification/timed-summary/**
---

# How an addon adds a timed summary

A timed summary is one message about a window of time, sent when the window closes: "tomorrow, at
19:00", "the week, on Monday". `TimedSummaryEngine` (`@dominevo/types`) does everything that is the
same for all of them
([D1291](../decisions/adr-1291-one-engine-sends-every-timed-summary-once-per-window-and-target.md)).
The addon says what is in it. The calendar digest is the example to copy:
`packages/system/src/builtins/calendars/digest/digest-producer.ts`; one with a schedule
per person and nothing to configure but the phones is
`packages/addon-media-library/src/notifications/releases/release-producer.ts`.

| The addon | The engine |
| --- | --- |
| stores the rules and offers them ([addon-rules.md](addon-rules.md)) | finds the window that closed, over a clock change too |
| says who may receive it | checks the owner and each target at the moment of sending |
| builds the content of one window for one person | sends it once to each target |
| calls `tick()` once a minute | tries again, gives up, and logs why |

## Steps

1. **Store the rule** with the ledger beside the settings: `generatedAt`, `progress`, `lastSentAt`,
   all optional. `rev` grows with every change a person makes, and only with those. Never write the
   ledger from an edit.
2. **Give the engine a store.** `list` and `get` throw when they cannot read. `note` changes the
   ledger of the row as it is stored now, under the same lock as an edit, and nothing else of it.
3. **Say what the rule asks for** in `plan`: the schedule, the targets, the checked settings. A rule
   with no target sends nothing. A send time is a window of one minute that ENDS then.
4. **Say who may receive it** in `accessOf`. A kind only for administrators answers `refused` for
   everybody else, so a person who stops being one stops getting it. What cannot be read is
   `unknown`.
5. **Build the content** in `build`. It gets the rule, the window and the owner.
   - `message`: what to send, and `facts` for the log line.
   - `nothing`: everything was read, and there is nothing to say. The window is closed.
   - `unread`: something could not be read. The window stays owed. `firstTriedMs` says how long it
     already waits, for a source that sends without the missing part after a while.
6. **Send** with `raiseTimedSummary` and `ctx.api.notificationSend.raise`. The door must know the
   key: a send that did not answer in time may have gone out, and it is asked again with the same
   `occurrenceKey`. A door that does not drop the second one for the same target sends it twice.
7. **Drive it** from the addon: a timer that calls `tick()` once a minute, cleared at shutdown.
   `tick` never throws and never overlaps itself.
8. **Give `site`** when the schedule may name a season or a holiday. Without a reading such a rule is
   never due, and the log says so.

```ts
const engine = new TimedSummaryEngine({
  name: 'release summary', // how the log calls it
  keyPrefix: 'rel:v1', // never change it: what is owed would leave twice
  lookbackMs: 36 * 3_600_000,
  floorMs: (rule) => rule.createdAt, // a new rule waits for its next window
  store, plan, people, accessOf, build,
  targets: () => listNotificationTargets(ctx.api),
  send: (delivery) =>
    raiseTimedSummary((input) => ctx.api.notificationSend.raise.mutate(input), delivery, onNoDrawing),
  logger: ctx.logger,
  now: () => Date.now(),
})
```

## What the engine promises

- **Once.** A target that took a window does not get it again: not after a restart, an edit of the
  rule, or the hour the clock repeats. A send time in the hour the clock skips leaves at the jump.
- **Bounded.** A window is owed until every target answered for good, a newer window closes, or
  `lookbackMs` has passed. Then the log names who missed it and why. The lookback counts from when
  the window closed: a window may be longer than it.
- **Never held up.** Each call of the store, `people`, `build`, `targets` and `send` has
  `callLimitMs` (60 s). One over it leaves its window owed, with the name of the call in the log, and
  the other rules go on. It is not started again while it still runs. Content that needs longer than
  the limit never leaves: give a limit above the worst case of `build`, as the digest does.
  `people`, `targets` and `store.list` serve every rule, so while one of them hangs nothing is sent.
  They change nothing, so after ten limits a hung one is forgotten and started again; the others,
  `store.note` and `send` first, never are.
- **Said.** Owed, changed, given up, nothing to say, a rule that cannot be looked at: each has its
  line, once. A window nobody tried is named too, when the engine starts and no newer one is due; the
  line does not say whether the hub or the rule was off, because that is not stored. A rule about a
  device gives `deviceIdOf`, and every line carries it.
- **To nobody else.** No target chosen, or none usable, is no message.

## Specs

Test the content, the access and the store of the addon. The engine has its own specs, and its world
(`packages/types/src/notification/timed-summary/__tests__/support/summary-world.ts`) shows how to move
the clock. A second engine over the same rows is the hub after a restart.
