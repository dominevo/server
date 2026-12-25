/**
 * inbox-marks — keeps a mark from being undone by a read that crossed it (planning#1600). The hub may answer a list
 * asked while a mark was on its way with what it knew before, whichever of the two answers comes first. So a read
 * collects the marks that were under way at any moment of it: a page is corrected with them (the ids and the value
 * are known), a count is not used at all (nobody can tell which marks it already holds) and is asked again once
 * nothing is under way. No React, no host module.
 */
import { setRead } from './inbox-model.js'
import type { InboxEntry } from './inbox-schemas.js'

interface Write {
  /** `null`: a write that moves the counts alone (a delete). */
  readonly mark: { readonly ids: readonly string[]; readonly read: boolean } | null
  refused: boolean
}

export interface CrossedRead {
  /** The hub answered (or failed): the page as the person left it, and whether a write crossed the read. */
  readonly answered: () => {
    readonly crossed: boolean
    readonly correct: (entries: readonly InboxEntry[]) => readonly InboxEntry[]
  }
}

export interface InboxMarks {
  /** A write leaves for the hub; call the answer with whether the hub took it. */
  readonly begin: (mark: Write['mark']) => (accepted: boolean) => void
  /** A read leaves for the hub. */
  readonly reading: () => CrossedRead
  /** Runs `work` once no write is under way (now, when none is). */
  readonly whenIdle: (work: () => void) => void
}

export function createInboxMarks(): InboxMarks {
  const underWay = new Set<Write>()
  const reads = new Set<Set<Write>>()
  const waiting: (() => void)[] = []
  return {
    begin: (mark) => {
      const write: Write = { mark, refused: false }
      underWay.add(write)
      for (const read of reads) read.add(write)
      return (accepted) => {
        write.refused = !accepted
        underWay.delete(write)
        if (underWay.size === 0) for (const work of waiting.splice(0)) work()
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
            correct: (entries) =>
              [...crossing].reduce(
                (now, { mark, refused }) =>
                  mark === null || refused ? now : setRead(now, mark.ids, mark.read).entries,
                entries,
              ),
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
