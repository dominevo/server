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

A file found in a folder takes its item id from its path. A file that is no longer there keeps a
record (`origins.ts`, table `media-library:moved-files`): the scan gives it the id, the name and the
numbers it had, so marks, resume points, lists, follows and the chosen match, all keyed on the id,
stay. A new file at the old path gets another id while the moved one is there. `repoint.ts` changes
item rows, probe rows, folder pins and these records in one transaction.

**Use a folder that already has the files** (`adopt.ts`) writes nothing on disk. It matches by season
and episode (for a film, its file); the files it stands in for are left on disk and out of the scan
while the new ones are there. Episodes the folder does not have stay where they are.

**Move** (`move-run.ts`), one at a time:

1. Copy (other disk only): each file to a hidden `.<name>.<operation>.part`, flushed, read back and
   compared by size and digest. Free space is asked before the move and before each file; a disk
   that does not say is a refusal. A stop, a failure or a crash here removes those partial copies
   and nothing else; the originals were not touched.
2. Check: every original is still the size and time that were copied, every new name is free.
3. Last step, with scans held: each file takes its name (a link, which never overwrites), the library
   looks there, and the original is unlinked once the new file is confirmed. A file that plays waits
   for its end. A crash here is finished at the next start, never undone. An original that changed at
   the last moment stays, and its copy is removed.

Refused, before anything is written: a file that plays, converts or is still arriving; a scan; a name
taken; a link or a file outside the library; a file reached by two paths; a video the catalogue holds
that is not on disk; a title whose paths come from another library manager.

## Limits

- The copy is a single stream that yields between chunks; there is no I/O priority beyond that.
- A disk without hard links gives the new name by rename, after asking that it is free.
- A move sends no notification; the history and the operation status are the record.
- `play during removal` is known from this process: the file plane, conversions and reported progress.
