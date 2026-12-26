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

## Amendment: closing the review (same day)

- **A deleted user's groups stop posting.** `post` asks the user directory (`listUsers`) whether a personal group's owner still exists; `false` refuses with `not-found` for a token and a magic code alike. The group stays listed for administrators to see and delete. An unreadable directory changes nothing (D49).
- **A group owned by a non-administrator is always personal, whoever writes it.** An administrator creating or handing over a group to a person has its members checked against the NEW owner and the marker stamped; handing it back to an administrator clears the marker. A refused member is `member-not-owned{targetId}`. A demoted administrator's unmarked group is treated as personal at delivery (the directory says the owner is no longer an administrator), so it never keeps unrestricted members; an unreadable directory leaves the marker's answer.
- **The 50-group limit is checked one create at a time per owner** (a per-owner promise chain around the count and the write).
- **History reads through an index.** `group-post-records` declares `by_group (groupId, createdAt)`; a person's history queries each of their groups through it, so other groups' rows are never scanned (EXPLAIN is asserted on the prepared statement, D447). The scan bound is gone.
- **Image import and upload.** `importImageUrl` is throttled per person (burst 5, one per 10 s) after the gate; the upload ticket store keeps at most 10 open tickets per user so one user's mints never evict another's. The URL fetch itself (https only, private/loopback/link-local/mapped targets refused, pinned address, re-judged redirects, size and time caps) and the one-shot upload ticket bound to the user and the group's image record were already safe.
- **MCP.** None of these methods declares `mcp:`, so the tool catalog does not offer them; a tool call is the same tRPC procedure, which injects the session's caller and discards a client-sent one.
- **/api/notify.** A token narrower than the whole scope posts as its own user and reaches only that user's groups; a magic code reaches only its own group.
- **A disabled owner is a deleted owner for posting.** The check is "in the directory and not disabled" (`group-owner-standing.ts`): a token or magic-code post to their group is refused `not-found`, and the group stays listed for administrators. **A post is allowed when the user directory cannot be read** (D49: a failed read never disables a group).
- **Notification rules are not covered by that check.** A notification rule that targets a group of a deleted or disabled owner still delivers; only posts through the group's own post path (token, magic code) stop. This is unchanged and deliberate here.
- **A hand-over counts the NEW owner's slots.** An administrator naming another owner on an update runs the 50-group check for that owner inside that owner's chain, the one creates use, so a hand-over and a create cannot both take the last slot (`limit-reached`).

## Amendment: a person's own methods (2026-12-26)

`integration-instances` became administrators only as a whole, so a person could no longer reach their
own groups through it. Opening it again for one holder was rejected: its input is a free form (`values`
of any key) and its reads span every addon's instances, so each new holder would have to be proved safe
for everybody who can sign in. Instead `notification-groups` has `listOwn`, `createOwn`, `updateOwn` and
`deleteOwn`, at the baseline tier, with a closed input.

- **They act for a person only.** The person is the caller the router stamped. A token, a device
  credential, a share link and a call with nobody behind it are refused, also when the token reaches the
  capability by its own scope. A token of an administrator that holds the whole scope looks like that
  administrator's session to an addon, and passes.
- **An administrator is served as a person.** The call goes on without their administrator standing: a
  group made here is personal, and their own unmarked groups are refused like somebody else's.
- **The member rule is the one above**, unchanged and in the same place (`guardGroupWrites`): only the
  person's own targets. So are the limit of 50 and the owner stamp.
- **A member that follows the alarm is not a person's to add.** Whether it was sent tells the state of a
  panel nobody checked they may see. A stored one stays while its row comes back unchanged.
- **The write goes through the registered door**, asked of the hub's registry, so the registry row, the
  link guard and the events of a create and a delete happen as for an administrator.

Enforced by `own-groups.spec.ts` and `own-notification-groups.router.spec.ts` (the live router).
