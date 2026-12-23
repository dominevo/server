---
id: D1218
title: A person keeps personal notifier groups; one gate lets an administrator or the owner act on a group
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/system/src/builtins/core-notifier/**
  - server/backend/src/api/notify-route.ts
---

## Context

Groups (D1195) were administrator-only: the instance door was not user-scoped and every
`notification-groups` call refused anyone but an administrator. A person who wants one group for
their own phones had to ask an administrator. The first idea, letting a person name any target as a
member, would let one person's group deliver to another's phone.

## Decision

A regular user creates, edits and deletes their own groups through the same instance door; an
administrator sees and edits every group.

- **Owner and marker.** The door stamps `ownerUserId` from the session, never from input, and every
  non-administrator write also stamps `personal: true`. An administrator's input can neither set nor
  clear the marker. A group is personal only when it has an owner AND the marker. A group with no
  owner or no marker (every group saved before this record) reads as an administrator group: only
  administrators see it, its members are unrestricted, delivery does not re-check it. No migration.
- **Members are the owner's own targets.** A write whose member is another user's, a system target
  or an unknown one is refused `member-not-owned`; a member that could not be checked because a
  notifier provider did not answer is refused `member-unverifiable` (never accepted unread, D49).
  An administrator editing a personal group is held to the same owner. At most 50 groups per owner
  (`limit-reached`). Nested groups stay refused.
- **Delivery re-checks.** A target can change hands after the write, so delivery of a personal group
  skips a member that is no longer the owner's, `member-not-owned`, logged with the device tag where
  there is one. The marker, not a directory read, says whether to check, so no fallible read gates a send.
- **One gate.** Post, history of a group, the image calls and reveal / rotate / revoke of the magic
  code all go through `requireGroupAccess` (`group-access.ts`): an administrator, or the group's
  owner. A person gets `not-allowed` for a missing group and a foreign one alike. The history a
  person reads is their own groups'.
- **A token posts as its user.** `POST /api/notify` builds the caller from the credential
  (`isAdmin` from the principal, as the tRPC context does) instead of always administrator, so a token
  that does not hold the whole scope reaches only its user's groups. A magic code stays the system caller.

Notification rules already check targets against `ownerUserId` (`assertTargetsOwned`), and a personal
group carries it, so a person's rule targets only their own groups.

## Consequences

A user who is deleted leaves their groups behind, owned by an id nobody can claim; administrators
still list and delete them. A phone merge (D1217) keeps ownership because the survivor is the same
user. An administrator's token narrower than the whole scope no longer posts to every group.

## Enforcement

`group-personal.spec.ts` (write rules, one gate, delivery re-check, listing), `notify-route.spec.ts`
(token caller). Amends D1195 and D1200.
