---
id: D1342
title: Media and its converter are one package and one runner, and a package whose addons moved into a bundle of its scope is superseded
status: accepted
date: 2027-01-01
supersedes:
amends: D1120
applies-to:
  - packages/addon-media-library/package.json
  - packages/system/src/kernel/superseded-package.ts
  - packages/system/src/kernel/addon-loader.ts
  - server/backend/src/single-copy-cleanup.ts
  - server/backend/src/single-copy-cleanup-runner.ts
  - server/backend/src/agent/addon-scan.ts
  - server/backend/src/child-served-addons.ts
  - packages/addon-media-library/src/converter/media-transcode.addon.ts
---

## Context

[D1120](./adr-1120-the-media-stack-is-our-own-split-into-a-library-and-a-transcode-addon-with-a-viewer-app-surface.md)
made the media stack two addons in two packages and two processes. The two are
one feature to the person who installs it: the library without the converter
refuses every film a phone cannot take as it is, and the converter without the
library serves nobody, because the library is its only caller and the only judge
of who may see a title. Installed, updated and removed separately they could be
held at versions that were never tested together.

The reason for two processes was isolation: a conversion must not take the
catalogue down. The conversion itself is ffmpeg, which is a child process of
the converter already, with its own memory and its own exit. What a second
runner isolated was the converter's own code.

Moving an addon into another package of the same scope leaves a node that
installed both with two packages declaring one addon id. The loader gives an id
to the first package that registers it, and the order of a directory scan is the
file system's choice: on such a node the retired package could keep the id, run
its old code in a runner of its own and make the bundle's entry be refused.

A general dependency between packages (one brings the other) was considered and
is not part of this: it needs an installer that records who brought what, and
nothing here needs it once the two are one package.

## Decision

`@dominevo/addon-media-library` ships two manifest entries, `media-library` and
`media-transcode`, with the same `execution.group` (`media`): one package, one
runner. The converter keeps its own entry, its addon id and its sources in
`src/converter/`. `@dominevo/addon-media-transcode` is retired.
The node's half of this record, below, ships first in a server release; the
package requires that release, so a hub without the rule is never offered it.

A scoped package is **superseded** when another installed package of the same
scope declares every addon id it declares, and more
(`kernel/superseded-package.ts`). The rule is derived from the manifests on
disk; there is no list. A superseded package is:

- not loaded: the hub's directory scan, the agent's scan and the
  installed-manifest runner resolver skip it, each with a line naming both
  packages (`package-superseded`). One exception, in the directory scan: an id
  the superseding package declares and did not load (its entry cannot be
  imported) stays with the package that shipped it, which is loaded after all,
  with a line saying so;
- not installed, not updated and not uploaded to the hub: the refusal names the
  package that took its ids over;
- removed by the single-copy sweep, and only when every moved id is **served**
  from the superseding package. The sweep removes the package folder and its
  row in the installed list. Nothing keyed by the addon id is touched.

An addon that runs in a runner is served when its process said so: the register
frame a runner sends after its addons started names the members that did, and
the statement counts for the connection that made it (`child-served-addons.ts`).
A fork that returned is not that, and a member skipped at the start is not
named. An addon hosted by the node's own process is served once its start was
carried out. The hub's registry and the agent answer the sweep from this, and
the sweep runs at a healthy boot and again each time a runner reports what it
started, for as long as a superseded package is on disk.

An update that changes the addon ids a package declares reconciles the registry
with the disk before anything is restarted: an entry whose own package no longer
declares it, or is superseded, is evicted and its runner stopped; an entry the
package gained is loaded. An entry meant for agents only does not count as a
change on the hub. After the restart, an update that took addons over waits, at
most two minutes, for their process to say they started: only then is the
update's backup cleared and the sweep run. An id that was not loaded from the
new version at all fails the update at once, with the backup kept.

## Consequences

- The two addons share a process, and a runner leaves on any error thrown out
  of a member's start: that is the kernel's rule, bounded by the crash
  supervisor (D6), and it is not changed here. So the converter's start throws
  nothing of its own. What it could not prepare (the ffmpeg binary, its folders,
  the address of its streams) is logged at error with the step it stopped at,
  the provider is registered all the same, a film that needs converting is
  refused as `converter-unavailable` with that reason, and the preparation is
  tried again at the next film. The catalogue is not affected.
- What is still given up: an error before the converter's own start code (the
  base class reading the addon's settings, a module of the converter that the
  runner cannot import) ends the shared runner as for any group, and a fault in
  the converter's code that ends the process later ends the catalogue with it.
  The respawn brings both back, or the supervisor marks the runner failed.
- A bundle whose converter entry cannot be imported by the hub does not take the
  id: while the retired package is on disk it keeps running the converter, the
  update is reported as failed and its backup is kept. Once the retired package
  is gone there is nothing to fall back to but the backup.
- The addon id is the key of everything stored: settings, choices per node,
  capability bindings, the secrets an addon owns and its data folder. None of
  them is keyed by the package or by the runner, so the move migrates nothing.
  A call to another addon is stamped with the runner, which is now `media` for
  both; the addon-keyed capabilities keep the addon id.
- The group is per node. A converter placed on another node would run there in a
  runner of that node that holds the converter alone. What does not allow it
  today is delivery, not the group: a package that mixes a hub-only addon is not
  delivered to an agent.
- "And more" gives the rule its direction. Two packages that declare exactly the
  same ids are not judged by it: the loader's first-owner rule refuses the
  second by name, as before.
- The rule never crosses a scope, so a package of another author cannot retire
  one of ours by declaring its ids.
- A hub on a server version without this rule still runs one converter: the
  first owner keeps the id. Which of the two packages that is depends on the
  scan, and the retired package is not removed there.
- On a node that runs from a baked tree the sweep removes nothing, as for every
  other kind of redundant copy. The retired package stays on disk, unloaded.
- Putting the previous version of the bundle back ends the supersession: the
  retired package, if still on disk, is loaded again by the same reconcile.

## Enforcement

`addon-loader-superseded-package.spec.ts` (the rule, and the scan in both name
orders), `installed-runner-superseded.spec.ts`,
`superseded-package-transition.spec.ts` (the update while the old runner is up,
a restart, an update put back, the removal and its gates, the agent scan, who
serves an addon after a fork, a moved entry that cannot be imported),
`superseded-package-admission.spec.ts` (install, update and upload refused; the
backup and the sweep after an update), `superseded-sweep-wiring.spec.ts` (both
roles' answer and the sweep after a runner's report),
`media-transcode.addon.spec.ts` (a start that could not prepare) and
`bundle-manifest.spec.ts` (two entries, one runner, the retired package judged
superseded by the real manifest). `check-npm-orphan-packages.ts` keeps the
retired name out of the workspace.
