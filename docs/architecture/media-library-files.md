---
title: The files of a film or a series
covers:
  - packages/addon-media-library/src/files/**
---

# The files of a film or a series

`media-library` lets an administrator who signed in manage what a title keeps on disk: a bin with
restore and a history, and another folder for the title. The code is `packages/addon-media-library/src/files/`.

## One writer

`disk.ts` is the only module that writes to the media disks. Just before each write the real path is
resolved again: a regular file, inside a configured library folder, with the size and time the
library knows. A client names things by opaque id (and, for a folder, one checked name); it never
sends a path.

## The bin

A move into the bin is a rename below `.dominevo-bin` at the root of the same library folder. The
record is written before the rename; a pass at start-up reads the disk and brings the record in
agreement. An entry is deleted for good only by emptying or when its days are over.

## Another folder

**Where a title may go** is one answer (`targetRootsOf` in `targets.ts`): a media folder the scan
walks (`folderRoots`), outside every video folder, and a folder of it that is in no video folder and
holds none. An external library manager's path is a target only when it is also a media folder. The
list, both previews, start, use and the last step all ask it; a last step whose destination stopped
being one waits (`outside-library`).

A file found in a folder takes its item id from its path. A file that is no longer there keeps a
record (`origins.ts`, table `media-library:moved-files`): the scan gives it the id, the name and the
numbers it had, so marks, resume points, lists, follows and the chosen match, all keyed on the id,
stay. A new file at the old path gets another id while the moved one is there. `repoint.ts` changes
item rows, probe rows, folder pins and these records in one transaction.

A record lists every file its own stands in for, each with its size and time, and the scan leaves
those out while the record's file is there. Another file put at such a path is catalogued. Every
write of these lists goes through `replaced.ts`, which takes out any path the library uses; only a
file that was written is listed.

**Use a folder that already has the files** (`adopt.ts`) writes nothing on disk. It matches by season
and episode (for a film, its file); the files it stands in for are left on disk and out of the scan
while the new ones are there. Episodes the folder does not have stay where they are. Resume points
and list entries on the entries the folder was catalogued as go to the title's ids, for every person
(`carry.ts`): the later position wins, and watched on either side stays watched. Marks with no title
to go to are counted as `historyLost`.

**Move** (`move-run.ts`), one at a time:

1. Copy (other disk only): each file to a hidden `.<name>.<operation>.part`, flushed, read back and
   compared by size and digest. Free space is asked before the move and before each file; a disk
   that does not say is a refusal. A destination that answers with another device number gets no
   further file. A stop, a failure or a restart here removes those partial copies
   and nothing else; the originals were not touched.
2. Check: every original is still the size and time that were copied, every new name is free.
3. Last step, with scans held: each file takes its name (a link, which never overwrites); the
   library looks there only once the new file is seen with the right size; then the original is
   unlinked. The disk and the original are read again after any wait and any re-reading of a copy.
   A file that plays waits for its end, and meanwhile a scan does not catalogue its second
   copy. An original that cannot be removed stays on disk, out of the catalogue, and the file is
   counted as kept; so is a file that could not be moved, each with its reason. While the library looks
at a new place that cannot be read, the step waits.

The last step is never undone. A restart goes on with it in the background. It does not always
finish: a destination whose disk is not there is waited for, and an administrator can end a step that
is not advancing (`stopMove`). Ending deletes no original: what the library already looks at stays
there when it can be seen; when it cannot, and the original is confirmed unchanged, the library goes
back to the original. A kill leaves the move where its record says, which the next pass reads.

**Partial copies** (`parts.ts`), after any end: one is removed only when the destination answers, its
original is unchanged and its name carries the move's id. Otherwise the file and its record stay, and
a later pass tries again. Those records hide nothing from a scan: only a move in its last step does.

**A destination whose disk is not there** (`destination.ts`): a library folder that shows nothing
while the catalogue has files in it is refused (`library-absent`); hidden files do not count. A move
whose destination answers with another device number goes on only with evidence: every file its
records name is there with its size, at least one, and each copy is then compared by digest with its
original before that goes. With no file to show, only a move whose originals are on the
destination's own disk goes on. Otherwise it is `library-absent`.

A folder that shows nothing and has nothing catalogued cannot be told from a mount point without its
disk: `previewMove` answers `emptyLibrary`, and the screen asks.

Refused, before anything is written: a file that plays, converts or is still arriving; a scan; a name
taken; a link or a file outside the library; a file reached by two paths; a folder of the title that
cannot be read; a video the catalogue holds that is not on disk; a title whose paths come from
another library manager.

## How far, and who is told

`filesDone` counts the copies made while a move copies and checks, and the files moved in the last
step and after. A last step left pending (the disk away, a check that failed) is still `running`, at
`remove`, with the `reason` it waits for and the counts taken from the file records; ending it there
leaves what moved in the new folder and the rest where it was. `startedByYou` says whether the caller is the one who will be told.

When a move ends (done, some files kept, failed, or interrupted by the hub) the administrator who
started it gets one notification on their own phones (`move-notice.ts`,
`notifications/move-ended.ts`). The notice is left out only when who started the move is who stopped
or ended it: another administrator doing so is said to the starter. The move row
says whether the notice is `owed` or `sent`: an owed one is tried again every minute and after a
restart, for 24 hours from the end. With no phone of theirs nothing is sent, and the app does not
promise it. Opening it lands on the Folder page of the title (`folder:<itemId>` in the app's
`acceptsTargets`).

In the app the Folder page is reached from the folder row of the title's files, by administrators
only. It is polled only while the page is on screen and a move runs.

## Limits

- The copy is a single stream that yields between chunks; there is no I/O priority beyond that.
- A disk without hard links gives the new name by rename, after asking that it is free.
- `getMoveStatus` answers the running move, else the last one of the library: the end of a
  title's move is no longer shown on its page once another title was moved.
- `play during removal` is known from this process: the file plane, conversions and reported progress.
- A conversion's state is held in memory. After a restart of the addon, a conversion that was
  running is not known, and does not hold a file back.
- A partial copy whose original changed or is gone stays on disk, under a hidden name.
- A hidden file whose size or time changes is catalogued again, as a second entry.
- A scan asked for while a move holds scans starts when the hold is lifted.
