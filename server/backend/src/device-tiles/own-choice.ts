/**
 * The tile choices a CALLER sends with a read or a run (planning#1543). The app keeps them; the hub
 * applies them to that one answer and stores nothing.
 */
import type { CapCaller, OwnTileChoiceEntry, TileChoice } from '@dominevo/types'

/** One sent choice as a version token carries it: field order fixed, an absent field is `null`. */
export type ChoiceMark = readonly [
  deviceId: number,
  value: string | null,
  control: string | null,
  secondary: readonly string[] | null,
]

/** The choice when it chooses something; an empty one is none. */
export function chosenOf(choice: TileChoice | undefined): TileChoice | undefined {
  if (choice === undefined) return undefined
  const { primaryValue, primaryControl, secondaryControls } = choice
  return primaryValue === undefined &&
    primaryControl === undefined &&
    secondaryControls === undefined
    ? undefined
    : choice
}

/**
 * The choice a caller sent for one device. A share link has none: it shows and presses the tile of the
 * household, so a choice sent with it must not make another action available.
 */
export function ownChoice(
  caller: CapCaller,
  choice: TileChoice | undefined,
): TileChoice | undefined {
  return caller.shareView === true ? undefined : chosenOf(choice)
}

/** The choices of a batch by the id ASKED for; an entry for any other device is ignored. */
export function ownChoicesOf(
  caller: CapCaller,
  entries: readonly OwnTileChoiceEntry[] | undefined,
  asked: readonly number[],
): ReadonlyMap<number, TileChoice> {
  return new Map(
    (entries ?? []).flatMap(({ deviceId, choice }): [number, TileChoice][] => {
      const own = asked.includes(deviceId) ? ownChoice(caller, choice) : undefined
      return own === undefined ? [] : [[deviceId, own]]
    }),
  )
}

/**
 * What a version token says about the choices that were sent, in a stable order. It is judged on what
 * was SENT, never on whether the device is visible, so it tells a caller nothing they did not say.
 */
export function choiceMark(choices: ReadonlyMap<number, TileChoice>): readonly ChoiceMark[] {
  return [...choices]
    .toSorted(([a], [b]) => a - b)
    .map(([deviceId, c]) => [
      deviceId,
      c.primaryValue ?? null,
      c.primaryControl ?? null,
      c.secondaryControls ?? null,
    ])
}
