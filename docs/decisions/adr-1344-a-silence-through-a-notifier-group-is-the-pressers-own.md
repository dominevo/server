---
id: D1344
title: A silence through a notifier group is the presser's own
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/snooze-at-send.ts
  - packages/addon-post-analysis/src/notification-center/granted-actions.ts
  - packages/addon-post-analysis/src/notification-center/push-actions.ts
---

## Context

A snooze is personal (D46): it silences the person who set it. A notifier group is one target
with one owner, and the send gate judged the whole group on that owner. So the owner's silence
stopped every member's phone, another member's silence stopped nobody's, that member's tap on the
typed button was refused, and a button run by its code opened the owner's window whoever pressed.
The operator's rule: a silence pressed in a group counts only for the person who presses.

Three designs were weighed.

- **Buttons minted per member.** Each phone would carry a grant frozen for its own person, as a
  single target's does. It needs a list of actions per member on the notification contract and in
  every notifier, and a grant minted before a membership change would still name the old person.
- **A new skip reason and metadata key for "silenced".** Honest in the group's own outcome, but the
  group already has the exact behaviour under `stopped`: the member is settled, no fallback is sent
  in its place and no retry is owed. A second key would have to copy those three rules and keep
  them equal.
- **When the press proves nobody, silence the group's owner.** It keeps every link working, and it
  is the old defect for every member who is not the owner.

## Decision

Through a group, the send gate asks once per member with the owner of that member's phone and
leaves out only the phones whose person holds a covering window (`snoozeAtSend`); the group as a
whole is silenced only by a window set for everybody. A member left out travels as a stopped
member, its row entry carrying the window's id. Whose window a pressed button opens is decided at
the press, from the group as it is then (`snoozePersonOf`): the person the phone's own credential
proved, when the group reaches them; without one, the only person behind the group's phones; and
when there are several, the press is refused with its reason, on the page and in the log.

## Consequences

- A personal window stored earlier now silences its person's own phones, inside a group or not.
  A window set for everybody is unchanged.
- The grouped close no longer drops a group for its owner's own window: the row is queued and the
  send gate leaves out the owner's phones.
- A signed link sent through a group of several people cannot silence: those people silence from
  the app. A group of one person's phones keeps its links.
- The group's outcome names a silenced member `stopped`; the dispatcher's own line
  (`group member left out: its person silenced this`) and `snoozeId` on the row tell the two apart.
- A group nobody owns still carries no silence buttons: the mint offers them to an owned target.

## Enforcement

`group-snooze-facts.spec.ts` (every case above through the real mint, group and push builder) and
`group-snooze-at-close.spec.ts`. No guard.
