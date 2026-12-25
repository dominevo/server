/**
 * use-player-progress — where the picture is, and what is written of it.
 *
 * Nothing is written of a source until its picture ran (`arrived`): before that the position is only
 * where it was asked to be. A player may also ignore the start and play from elsewhere, mostly the top.
 * The film then plays, but the place the person left it at is `held`: nothing is written over it until
 * playback reaches it again, the person goes somewhere themselves, or the film ends.
 *
 * A place the person chose is theirs before the picture gets there: leaving writes it. A file with few
 * places to start from may land the jump a little off it: that is the jump taken, and it lets go of what
 * was held. If the player does not take the jump, and plays on from where it was, what was held is held
 * again.
 */
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { createProgressReporter } from './media-progress-reporter.js'
import { LANDS_WITHIN_MS, PLAYS_ELSEWHERE_MS, type PictureAt } from './media-player-wait.js'
import type { useMediaProgressWriter } from './use-media.js'

export interface PicturePlace {
  readonly positionMs: number
  readonly durationMs: number
  /** The picture of the present source ran. */
  readonly arrived: boolean
  /** Where the present source was asked to start. */
  readonly startMs: number
  /** The place left behind by a start the player ignored; nothing before it is written. */
  readonly heldMs: number | null
  /** `positionMs` is a place the person chose and the picture did not reach yet. */
  readonly chosen: boolean
  /** The last place the picture of the present source really was. */
  readonly seenMs: number
}

const NOWHERE: PicturePlace = {
  positionMs: 0,
  durationMs: 0,
  arrived: false,
  startMs: 0,
  heldMs: null,
  chosen: false,
  seenMs: 0,
}

/**
 * Whether a picture found playing at `ms`, away from the place the person chose, took that jump all the
 * same. It is near the chosen place, and it began nearer to it than to where the picture was before: a
 * short jump that was not taken is near the chosen place too.
 */
function landedNear(place: PicturePlace, ms: number): boolean {
  const beganMs = ms - PLAYS_ELSEWHERE_MS
  const offMs = Math.abs(beganMs - place.positionMs)
  return offMs <= LANDS_WITHIN_MS && offMs < Math.abs(beganMs - place.seenMs)
}

export interface PlayerProgress {
  readonly positionMs: number
  /** 0 until the file said its length. */
  readonly durationMs: number
  /**
   * Where a TV that takes the title goes on from. It may resume what this player could not, and it
   * writes its own position: it gets the place still held, not the one this picture plays at.
   */
  readonly handOverMs: number
  /** The place as it is now, for a callback that must not wait for a render. */
  readonly latest: Readonly<RefObject<PicturePlace>>
  readonly loaded: (durationMs: number) => void
  /** The loaded file was asked to start here. */
  readonly startsAt: (ms: number) => void
  /** The picture was sent here, by the person or by the player's own rules (the intro). */
  readonly sentTo: (ms: number, byPerson: boolean) => void
  /**
   * The picture is here; `playing` is false for a paused player (a seek). True when this title did not
   * resume: it was to start further on and plays from before that.
   */
  readonly reached: (ms: number, playing: boolean, at: PictureAt) => boolean
  /** Another source comes: the place this one got to is written before the next one starts from it. */
  readonly newSource: (startMs: number) => void
  /** The person starts the title over: nothing of it is held. */
  readonly startOver: () => void
  /** Writes where the picture is, and that it stopped. */
  readonly flush: () => void
  /** Writes that the title was seen to its end. */
  readonly finished: () => void
}

export function usePlayerProgress(
  itemId: string,
  writer: ReturnType<typeof useMediaProgressWriter>,
): PlayerProgress {
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState(0)
  const latest = useRef<PicturePlace>(NOWHERE)
  const reporter = useMemo(
    () =>
      createProgressReporter({
        itemId,
        now: Date.now,
        write: (sample) => {
          void writer.write(sample)
        },
      }),
    [itemId, writer],
  )
  const loaded = useCallback((length: number): void => {
    latest.current = { ...latest.current, durationMs: length }
    setDurationMs(length)
  }, [])
  const startsAt = useCallback((ms: number): void => {
    latest.current = { ...latest.current, positionMs: ms, startMs: ms, chosen: false }
    setPositionMs(ms)
  }, [])
  const sentTo = useCallback((ms: number, byPerson: boolean): void => {
    const now = latest.current
    latest.current = { ...now, positionMs: ms, chosen: byPerson || now.chosen }
    setPositionMs(ms)
  }, [])
  const reached = useCallback(
    (ms: number, playing: boolean, at: PictureAt): boolean => {
      const { arrived, startMs, heldMs, chosen, durationMs: length } = latest.current
      const landed = chosen && (at === 'here' || landedNear(latest.current, ms))
      const ignored = at === 'elsewhere' && !arrived && heldMs === null && !landed
      const left = ignored ? startMs : heldMs
      const free = left === null || ms >= left || landed
      latest.current = {
        ...latest.current,
        positionMs: ms,
        arrived: true,
        heldMs: free ? null : left,
        chosen: false,
        seenMs: ms,
      }
      setPositionMs(ms)
      if (free) reporter.tick(ms, length, playing)
      return ignored && startMs - ms > LANDS_WITHIN_MS
    },
    [reporter],
  )
  const flush = useCallback((): void => {
    const { positionMs: at, durationMs: length, arrived, heldMs, chosen } = latest.current
    if (!chosen && (!arrived || heldMs !== null)) return
    reporter.flush(at, length)
    // The chosen place is the saved one now: that is what a jump not taken must leave alone.
    if (chosen && heldMs !== null) latest.current = { ...latest.current, heldMs: at }
  }, [reporter])
  const newSource = useCallback(
    (startMs: number): void => {
      flush()
      latest.current = { ...latest.current, arrived: false, chosen: false, startMs, seenMs: 0 }
    },
    [flush],
  )
  const startOver = useCallback((): void => {
    latest.current = { ...NOWHERE, durationMs: latest.current.durationMs }
    setPositionMs(0)
  }, [])
  const finished = useCallback((): void => {
    reporter.flush(latest.current.durationMs, latest.current.durationMs)
    void writer.markWatched(itemId, true)
  }, [itemId, reporter, writer])
  const { heldMs, chosen } = latest.current
  return {
    positionMs,
    durationMs,
    handOverMs: chosen ? positionMs : (heldMs ?? positionMs),
    latest,
    loaded,
    startsAt,
    sentTo,
    reached,
    newSource,
    startOver,
    flush,
    finished,
  }
}
