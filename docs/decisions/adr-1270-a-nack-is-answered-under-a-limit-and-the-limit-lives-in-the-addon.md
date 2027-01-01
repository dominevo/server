---
id: D1270
title: A NACK is answered under a limit, and the limit lives in the addon, in front of the library's own handler
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/webrtc/nack-resend-governor.ts
  - packages/addon-pipeline/src/stream-broker/webrtc/pli-resend-policy.ts
---

## Context

werift's sender re-sends every packet a generic NACK lists, every time it is listed, as long as it is
in the 4096-packet history. An Echo that starts to lose packets sends ten NACKs a second, each listing
everything it still misses. In one 10 s session it asked for 29,470 packets while 4,503 were sent;
the reported loss went from 1 % to 98 % and never came back, and the picture stayed frozen. Each PLI
added a cached 120 KB keyframe every 500 ms on top.

## Decision

`NackResendGovernor` decides which packets of a NACK go out again, and `governNackResends` puts it in
front of `RTCRtpSender.handleRtcpPacket`: the library gets the shortened list and stays the only code
that re-sends. For every consumer a packet is not sent again within 90 ms, nor more than 4 times. An
Alexa session also has a budget: one re-send per 4 live packets, with 150 available at once; when it is
short, packets from before the newest keyframe are dropped and the newest go first.

Rejected:

- **The same rules inside the werift patch (`patches/werift+0.29.5.patch` today).** That patch reaches a node only with the
  server closure (D478), while the counters and the keyframe positions live in the addon: an addon
  update on an older closure would show a limit that is not there.
- **Our own re-send beside the library's.** The library's has no switch, so both would answer.
- **The budget for every consumer.** A phone back from a one-second outage rightly asks for more than a
  budget sized against a storm, and only the Alexa consumer has shown the storm.

## Consequences

Every other viewer pays a little too: a packet asked for again sooner than 90 ms waits for the next
request, and a fifth copy is never sent, so a viewer that loses the same packet five times recovers
with a keyframe instead.

The limit ships with the addon alone. It depends on werift calling `handleRtcpPacket` as a property of
the sender; if a new version does not expose it, the session warns `NACK re-sends are NOT limited`.
What can still be re-sent is read from the library's own history (`senderHistoryHolds`), which a rebase
empties. Every packet put on the video sender must be reported to the governor (`noteVideoSent`): live
packets are what refills the budget.

## Enforcement

`webrtc/__tests__/session-retransmit-storm.spec.ts` replays the storm and a healthy lossy session on
werift's real `RTCRtpSender`; without the governor it counts 45,000 re-sends in 10 s.
