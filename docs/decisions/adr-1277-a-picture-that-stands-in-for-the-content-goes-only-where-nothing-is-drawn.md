---
id: D1277
title: A picture that stands in for the content goes only where nothing is drawn
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/push/closed-notification.ts
---

## Context

The energy summary was sent as text with a white picture of its figures. Since planning#1629 the
app draws the report itself, so an opened notification would show it twice, the second time in a
picture that ignores dark mode. The two are not equal: the picture also holds the peaks of import,
export, heat pump, charge and discharge and a few shares, which the drawing leaves out on purpose. A chat or an older app still draws nothing, and there the picture is
the only drawing. The producer cannot choose: one row goes to a group, whose members differ, and only
the push knows the version of each phone's app.

## Decision

An attachment that stands in for `content` where nothing is drawn (the same report, as a picture) is
marked `undrawn: true` by its producer. The
personal-device push leaves it out for an app that draws the whole content, and sends it to any other
app. Every other notifier treats it as an ordinary attachment.

## Consequences

The flag must survive every copy of an attachment between the row and the push: `dispatcher.ts` and
`app-delivery.ts`, then `wire-attachment.ts`, `degrade-engine.ts` (`prepareNotification`) and
`app-notification-output.ts`. The last three rebuild it field by field and each dropped the flag once.
Who opens the notification in the app does not see the figures that only the picture holds. An app that draws the content but cannot fetch it shows the text without a
picture. A photo or a video is never marked: it shows what no block can. Where both name the same
figure they use the same words ("House peak, without the heat pump"): the reader may get either.

## Enforcement

`scripts/__tests__/notification-undrawn-picture.spec.ts` goes from the row to the push, direct and in
a group. Also `closed-notification.spec.ts`, `app-delivery.spec.ts` and
`device-report-delivery.spec.ts`. Nothing finds a producer that forgets the mark: review only.
