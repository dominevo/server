/**
 * inbox-marks — keeps a mark from being undone by a read that crossed it (planning#1600). The hub may answer a list
 * asked while a mark was on its way with what it knew before, whichever of the two answers comes first. So a read
 * collects the writes that were under way at any moment of it: a page is corrected with them (a mark's value is put
 * back, a deleted entry is left out), a count is not used at all (nobody can tell which marks it already holds) and is asked again once
 * nothing is under way. No React, no host module.
 */
import { removeEntries, setRead } from './inbox-model.js'
import type { InboxEntry } from './inbox-schemas.js'

export type InboxWrite =
  | { readonly kind: 'mark'; readonly ids: readonly string[]; readonly read: boolean }
  | { readonly kind: 'delete'; readonly ids: readonly string[] }

interface UnderWay {
  readonly write: InboxWrite
  refused: boolean
  /** A page went out without an entry this delete had not removed yet. */
  leftOut: boolean
}

function corrected(entries: readonly InboxEntry[], crossing: UnderWay): readonly InboxEntry[] {
  const { write, refused } = crossing
  if (refused) return entries
  if (write.kind === 'mark') return setRead(entries, write.ids, write.read).entries
  const { entries: kept, removed } = removeEntries(entries, write.ids)
  if (removed.length > 0) crossing.leftOut = true
  return kept
}

export interface CrossedRead {
  /** The hub answered (or failed): the page as the person left it, and whether a write crossed the read. */
  readonly answered: () => {
    readonly crossed: boolean
    readonly correct: (entries: readonly InboxEntry[]) => readonly InboxEntry[]
  }
}

export interface InboxMarks {
  /**
   * A write leaves for the hub; call the answer with whether the hub took it. It says whether a page is now short of
   * an entry the hub kept (a refused delete): that list has to be read again.
   */
  readonly begin: (write: InboxWrite) => (accepted: boolean) => { readonly short: boolean }
  /** A read leaves for the hub. */
  readonly reading: () => CrossedRead
  /** Runs `work` once no write is under way (now, when none is). */
  readonly whenIdle: (work: () => void) => void
}

export function createInboxMarks(): InboxMarks {
  const underWay = new Set<UnderWay>()
  const reads = new Set<Set<UnderWay>>()
  const waiting: (() => void)[] = []
  return {
    begin: (write) => {
      const started: UnderWay = { write, refused: false, leftOut: false }
      underWay.add(started)
      for (const read of reads) read.add(started)
      return (accepted) => {
        started.refused = !accepted
        underWay.delete(started)
        if (underWay.size === 0) for (const work of waiting.splice(0)) work()
        return { short: !accepted && started.leftOut }
      }
    },
    reading: () => {
      const crossing = new Set(underWay)
      reads.add(crossing)
      return {
        answered: () => {
          reads.delete(crossing)
          return {
            crossed: crossing.size > 0,
            correct: (entries) => [...crossing].reduce(corrected, entries),
          }
        },
      }
    },
    whenIdle: (work) => {
      if (underWay.size === 0) work()
      else waiting.push(work)
    },
  }
}
