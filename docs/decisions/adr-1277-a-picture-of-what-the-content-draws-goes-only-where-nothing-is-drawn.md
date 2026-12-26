---
id: D1277
title: A picture of what the content draws goes only where nothing is drawn
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/push/closed-notification.ts
---

## Context

The energy summary was sent as text with a white picture of the same figures. Since planning#1629 the
app draws those figures itself, so an opened notification would show them twice, the second time in a
picture that ignores dark mode. A chat or an older app still draws nothing, and there the picture is
the only drawing. The producer cannot choose: one row goes to a group, whose members differ, and only
the push knows the version of each phone's app.

## Decision

An attachment that pictures what `content` draws is marked `undrawn: true` by its producer. The
personal-device push leaves it out for an app that draws the whole content, and sends it to any other
app. Every other notifier treats it as an ordinary attachment.

## Consequences

The flag must survive every copy of an attachment between the row and the push (`dispatcher.ts`,
`app-delivery.ts`). An app that draws the content but cannot fetch it shows the text without a
picture. A photo or a video is never marked: it shows what no block can.

## Enforcement

`closed-notification.spec.ts` ("a picture of what the content draws"), `app-delivery.spec.ts` and
`device-report-delivery.spec.ts`. Nothing finds a producer that forgets the mark: review only.
