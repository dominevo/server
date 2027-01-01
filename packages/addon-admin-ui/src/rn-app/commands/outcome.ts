/** What became of a command, the question before one, and what a tile said when either was taken. */
import type { DeviceTile } from '@dominevo/types'
import type { PageTiles } from '../../dashboards/data/page-tiles'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import type { AlarmOrder } from './send'

/**
 * Told to who asked, once the command has really left: `true` as it leaves and again when it ran,
 * `false` when it ends failed or nobody knows. One that is called off or never leaves tells nothing.
 */
export type OnSent = (sent: boolean) => void

export interface Outcome {
  readonly status: 'running' | 'failed' | 'unsure'
  readonly name: string
  readonly icon: string
  /** A key under `dashboardsApp.command` or a whole one; `null` while it runs. */
  readonly reason: string | null
  readonly ask: TileAsk
  /** What the tile said when the command left. */
  readonly before: string
  /** What the tile of the answer said; `null` while the answer is awaited. */
  readonly answered: string | null
  /** It cannot be sent again from its line: what it needs is not kept. */
  readonly noRetry?: true
  /** Kept so that the same command sent again from its line tells the same one. */
  readonly onSent?: OnSent | undefined
}

export interface Question {
  readonly deviceId: number
  readonly pageId: string
  readonly ask: TileAsk
  readonly confirm: NonNullable<TileAsk['confirm']>
  readonly name: string
  readonly state: string
  /** What the tile said when it was asked. */
  readonly signature: string
  /** A monotonic time: a yes given right after it is not one. */
  readonly openedAt: number
  /** The yes goes to the alarm panel itself, not to the tile. */
  readonly alarm?: AlarmOrder
  readonly onSent?: OnSent | undefined
}

/** The page on screen, which is where a command can be taken from. */
export interface ShownPage {
  readonly pageId: string
  readonly tiles: PageTiles
}

/** Its state, and which device and name it stands for: another of either is another tile. */
export function signatureOf(tile: DeviceTile): string {
  const { state, stateText, primary, secondary, thermal, ref, authority, choiceFrom, name } = tile
  const who = [ref, authority, choiceFrom, name]
  return JSON.stringify([state, stateText.text, primary?.id, secondary, thermal, who])
}
