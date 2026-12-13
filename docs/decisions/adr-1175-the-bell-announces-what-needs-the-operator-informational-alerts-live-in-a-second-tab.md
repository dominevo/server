---
id: D1175
title: The bell announces what needs the operator; informational alerts live in a second tab
status: accepted
date: 2026-12-13
supersedes:
applies-to:
  - packages/types/src/notification/alert-episode.ts
  - packages/system/src/builtins/alerts/alerts.addon.ts
  - packages/addon-admin-ui/src/components/ui/AlertBell.tsx
---

## Context

The bell listed every alert the alert centre minted and its badge counted every
unread one. About a third of the mapped categories are news, not tasks
("Addon installed", "Node updated", "Backup restored", "Update available"), so
a hub that updated overnight showed a badge the operator could do nothing
about, and the alerts that did need him (a crashed addon, a sign-in to renew)
sat among them. Dropping the informational categories was rejected: the
operator wants the history ("it updated, it restarted"), only quieter.
Splitting the feed into two stores was rejected too: one stateful feed with one
read model is what the notification rules and the critical-on-load panel
already build on.

## Decision

An alert has one of three levels, decided in ONE place: `alertLevel()` in
`packages/types/src/notification/alert-episode.ts`. `running`: in progress with
a progress value (pinned at the top of the bell, never counted, no dismiss).
`important`: severity warning, error or critical, or the alert carries an
action. `informational`: the rest. The bell opens on an Alerts tab holding the
important alerts; a Notifications tab holds the informational ones in a muted
style. The unread count (`alerts.getUnreadCount`, the badge) counts only
important alerts. Nothing else classifies an alert: a consumer that needs the
level calls `alertLevel`.

## Consequences

An informational alert never raises the badge, even unread. A category that
gains an action (or a higher severity) becomes important by that fact alone,
with no list to update. The output shape of the capability is unchanged, so no
client needs a release; an older client simply counts fewer alerts. A later
change of what counts as important (planning#1205, direction C) redefines this
one function.

## Enforcement

`packages/types/src/notification/__tests__/alert-level.spec.ts` pins the
classifier; `packages/system/src/builtins/alerts/__tests__/alert-levels.spec.ts`
fails when a category is added to the alert centre's mappings without a level
decision; `AlertBell.levels.spec.tsx` pins the tabs and the pinned running
section.
