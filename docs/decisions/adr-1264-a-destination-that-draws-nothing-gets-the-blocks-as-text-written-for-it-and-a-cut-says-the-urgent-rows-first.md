---
id: D1264
title: "A destination that draws nothing gets the blocks as text written for it, and a cut says the urgent rows first"
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/types/src/schemas/notification-blocks-text.ts
  - packages/types/src/notification/degrade-engine.ts
  - packages/addon-notifiers/src/adapters/ntfy.ts
---

## Context

D1262 gave a notification blocks of plain data. Every destination that draws nothing got them as one
text, cut at 2 000 characters before anybody knew where it went: too long for one service, needlessly
short for a mail, and with no formatting for those that have it.

Two orders were tried. Urgent rows first in plain text and the sender's order elsewhere let a cut on a
chat hide the only failed row behind sixty harmless ones. Sorting whole sections by their most urgent
row was not enough either: the harmless rows of the first section pushed out the failed row of the next.
Urgent first always was not chosen: it reorders a short list, an agenda for one, that nobody had to cut.

## Decision

The blocks travel with the message, and one renderer writes them once for each destination, in the
style its descriptor names (`listStyle`, honoured only when `format` holds it) and within its own limit.
A list that fits keeps the sender's order. One that does not is cut at a whole row: its failed and
urgent rows come first, in the order they were sent, each under the title of its section, and the last
line says the true number of rows left out. A body the sender wrote wins and is sent unchanged.

## Consequences

An adapter never writes a list; a new destination declares a style and a limit. A limit that also
covers a title, a caption or bytes is said by the adapter (`blocksLimit`). A title may stand twice in a
cut text. Danger and warning are one class: when not even they fit, the first ones sent are shown. The
bound on what a message carries keeps the urgent rows of every block before a harmless row of any.
Messages of the hub that word their own body do not gain the new formats.

## Enforcement

`packages/addon-notifiers/src/__tests__/blocks-text.spec.ts` sends lists through the real provider and
adapters and reads what leaves, per destination: format, escaping, limit, order. `ntfy-upload.spec.ts`
does it over HTTP for a text that travels in headers. The style rule and the bound are held by
`notification-blocks.spec.ts`. That no adapter writes a list of its own is review only.
