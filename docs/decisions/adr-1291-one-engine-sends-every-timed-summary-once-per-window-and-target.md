---
id: D1291
title: "One engine sends every timed summary, once per window and target"
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/types/src/notification/timed-summary/**
  - packages/types/src/notification/chosen-destinations.ts
  - packages/types/src/notification/closed-window.ts
  - packages/types/src/notification/schedule-transitions.ts
  - packages/system/src/builtins/calendars/digest/digest-producer.ts
---

## Context

"When a window of the schedule has closed, send one message about it, try again when that fails, and
never send it twice" was written four times, each time with other holes. A fifth copy was next.

| | Calendar digest | Device report | Calendar events (centre) | State summary |
| --- | --- | --- | --- | --- |
| Schedule | last closed window, scanned by minute | same | same | last close, computed from the ends of the windows |
| Zone | of the schedule | same | same | same |
| Clock change | repeated hour: sent twice; skipped hour: not sent that day | same | same | one instant for each day: the second pass of a repeated hour; a skipped one is not sent |
| Looks back | 36 h | 36 h | 36 h | 8 days, sends within 3 h |
| Window key | rule and end | rule and end | rule and end | rule and end, and section when split |
| Ledger | on the rule: done through, and which targets are done | on the rule: done through | on the rule: done through | own rows: last end, armed since |
| Retry bound | until a newer window or 36 h, wait set by the cause | ten tries, a tick apart, in memory | ten tries, a tick apart, in memory | ten tries within the 3 h |
| Nothing to say | closed, unless the person wants it | closed | closed, unless wanted | closed |
| Content not read | owed; after 10 min without what is missing | owed, warned once | owed when all is unread, else left out | the section says "unavailable" |
| Restart in the middle | goes on with the targets left | the outbox drops the rows it has | same | same |
| New rule, window already closed | sent | sent | sent | not sent |
| Edited rule | looked at again, targets done stay done | held rows dropped, counter from zero | same | armed again when the schedule changed |
| Rule deleted or switched off | nothing more is sent | held rows dropped | same | same |
| Owner gone or without access | closed, said | not looked at | closed, said | administrators only |
| Hub off for too long | said only if it had been tried | not said | not said | said, and closed |

What differs is mostly not a choice. What is a choice is how far to look back, whether a new rule
sends a window that already closed, what the content is and who may get it.

## Decision

**A message that is due when a window of a schedule closes is sent by `TimedSummaryEngine`
(`@dominevo/types`), and by nothing else.** An addon gives it a source: the stored rules, the plan of
a rule (schedule, targets, settings), who may receive it, a function that builds the content of one
window for one rule and its owner, and a send. The engine decides when a window is due, sends it
once to each target, tries again under one bound, and says why nothing was sent.

- The ledger is stored with the rule: done through which window, which targets are done with the one
  in progress, when something was last taken. The occurrence key names rule and window, so the door
  drops a second one when a hand-over could not be noted.
- The bound of the retries is the lookback, or a newer window. Then who missed it is named. The
  lookback is about when a window closed, not about how long it was open.
- Every call to the source has a limit. One over it leaves its window owed and does not hold up the
  other rules; it is not started again while it still runs, but for the reads that serve every rule,
  which are after ten limits. A send over it may have gone out, so it is
  asked again under the same key, and the door must know that key.
- Content answers `message`, `nothing` or `unread`. There is no way to say "empty" by failing.
- A window in the hour the clock repeats is one window; one in the hour it skips closes at the jump.
- Only a target that was looked at, and that the owner may use, is sent to. None chosen, or none
  usable, is nobody: there is no fallback.
- The engine has no schedule, clock or storage of its own: its addon calls it.

It lives in the root entry of `@dominevo/types`, which an addon bundles, so a forked addon has it
without importing another one. `packages/system` was rejected: its builtins are not importable from
an addon. So was a capability that runs everybody's rules: content would cross processes at every
try, and an addon that is not running would look like an empty window. It is not in
`@dominevo/types/addon`, which every runner loads (D28).

## Consequences

- The digest runs on it. Its rows and its key (`dig:v1:<rule>:<window end>`) are unchanged.
- The digest gains four things. A send time inside the repeated hour leaves once, and one inside the
  skipped hour leaves that day. A window that was open for longer than 36 hours, which was never
  sent, is sent when it closes. A window that closed more than 36 hours ago unsent is named in the log
  when the hub starts and no newer one is due; whether the hub or the rule was off is not stored, so
  the line says both.
- A digest with such a long window sends none of its old ones after the update: only one that closed
  in the last 36 hours, as for every other digest.
- A new digest still sends the window that closed in the 36 hours before it was made, as before. A
  source that must not do that gives `floorMs`.
- A window that is only partly inside the repeated hour closes when it first ends.
- When a window closed is computed, not scanned: `scheduleTransitions`, taken from the state summary,
  which now imports it. `findLastClosedWindow` uses it, so the device reports, the timelapses and the
  camera summaries gain it too, with the same answers. A rule with nothing due cost 24 ms of blocked
  event loop per pass when weekly and 13 ms when daily; it costs under 0.1 ms.
- `scheduleTransitions` is asked what a clock change does to a time of the day. The state summary asks
  for one instant a day (`once`), as before; the window search for every one (`every`).

The other three fit, and move later:

- **Device report.** `store.note` writes the stamp it has; `deviceIdOf` tags the lines; a failed
  history read is `unread`, no value is `nothing`; `send` builds the outbox row of that target, with
  the wording and priority the rule has for it. What is expensive to build (the chart) is kept by
  the source under the window until it is done, as it is today. Its rules gain the owner check
  through `accessOf`.
- **Calendar events.** The same as the digest, with the outbox as its `send`. It is deleted with the
  old rows if that comes first.
- **State summary.** `lookbackMs` is its 3 hours and `floorMs` its `armedAt`; `site` gives the season
  and holiday; an unavailable section stays part of the message. Its stamps move onto a ledger. Over a clock change it then
  follows the engine: the first pass instead of the second, and the jump instead of nothing. A
  split summary is one message for the engine and several rows for its `send`, which answers
  `settled` only when all are stored.

## Enforcement

`packages/types/src/notification/timed-summary/__tests__/` drives the engine over restarts, both
clock changes, long windows, failures, calls that never answer, the bound and edits. `closed-window-computed.spec.ts` compares the computed
search with a walk through every minute, over fixed and drawn schedules in zones with clock changes
both ways and at month and year ends. `calendar-digest-stored-rows.spec.ts` in the calendars
builtin spells out the rows stored before the engine. That a new addon does not write its own is
review only.
