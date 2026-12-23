/**
 * What a backup archive can carry, decided in ONE place.
 *
 * A unix socket, a FIFO or a device node has no bytes to archive, and the
 * `tar` package in stream mode never finishes one: its write entry ends inside
 * its own constructor, before the pack has attached the `end` listener, so the
 * wrong job leaves the queue and the whole archive stalls. The tar filter and
 * the manifest walk both ask here, so a skipped entry is neither archived nor
 * listed in the manifest (restore and verify would otherwise look for it).
 */

import type { Stats } from 'node:fs'

/** The kind of a filesystem node a backup refuses to carry. */
export type SpecialEntryKind = 'socket' | 'fifo' | 'block-device' | 'char-device' | 'unknown'

/** The kind of a node, as the stat reports it (a followed symlink reports its target). */
export type EntryKindName = 'file' | 'dir' | 'symlink' | SpecialEntryKind

export function entryKindName(stat: Stats): EntryKindName {
  if (stat.isFile()) return 'file'
  if (stat.isDirectory()) return 'dir'
  if (stat.isSymbolicLink()) return 'symlink'
  if (stat.isSocket()) return 'socket'
  if (stat.isFIFO()) return 'fifo'
  if (stat.isBlockDevice()) return 'block-device'
  if (stat.isCharacterDevice()) return 'char-device'
  return 'unknown'
}

/** True for files, directories and symlinks — the only nodes an archive carries. */
export function isArchivable(kind: EntryKindName): boolean {
  return kind === 'file' || kind === 'dir' || kind === 'symlink'
}
