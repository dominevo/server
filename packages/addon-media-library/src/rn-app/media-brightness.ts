/**
 * media-brightness — the screen brightness while a player is on screen, pure. A drag starts from the
 * level read when it begins; the level the person set is written again when the app comes back to the
 * front, and the screen is put back when the last player goes. The device is injected.
 */
import { clampLevel } from './media-player-gestures.js'

export interface BrightnessPort {
  /** 0..1, or `null` when it cannot be read. */
  readonly read: () => Promise<number | null>
  readonly write: (level: number) => void
  readonly restore: () => void
}

export interface BrightnessDrag {
  /** How far the finger went since it landed, as a share of the full range (right is positive). */
  readonly move: (share: number) => void
}

export interface BrightnessControl {
  readonly begin: (onLevel: (level: number) => void) => BrightnessDrag
  /** Writes the person's level again, when they had set one. */
  readonly reapply: () => void
  /** Puts the screen back and forgets the level: the player is gone, or plays elsewhere. */
  readonly release: () => void
}

export function createBrightnessControl(port: BrightnessPort): BrightnessControl {
  let chosen: number | null = null
  // A later drag or a release makes an earlier read answer to nobody.
  let generation = 0
  return {
    begin: (onLevel) => {
      generation += 1
      const own = generation
      let base: number | null = null
      let share: number | null = null
      const apply = (): void => {
        if (own !== generation || base === null || share === null) return
        chosen = clampLevel(base + share)
        port.write(chosen)
        onLevel(chosen)
      }
      void port.read().then((level) => {
        base = level
        apply()
      })
      return {
        move: (next) => {
          share = next
          apply()
        },
      }
    },
    reapply: () => {
      if (chosen !== null) port.write(chosen)
    },
    release: () => {
      generation += 1
      if (chosen === null) return
      chosen = null
      port.restore()
    },
  }
}

export interface SharedHold {
  /** Takes a hold; the answer lets it go. */
  readonly take: () => () => void
}

/**
 * Several players, one screen: the next episode's player takes its hold in the same moment the last
 * one lets go. `onFree` runs only if nobody holds once `later` has run.
 */
export function createSharedHold(onFree: () => void, later: (run: () => void) => void): SharedHold {
  let holders = 0
  return {
    take: () => {
      holders += 1
      let held = true
      return () => {
        if (!held) return
        held = false
        holders -= 1
        later(() => {
          if (holders === 0) onFree()
        })
      }
    },
  }
}
