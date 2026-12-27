/** Two things that have one name are told apart by their rooms (D1294). Pure. */
import { normalizeSearchText } from '@dominevo/types'

export interface NamedInRoom {
  readonly name: string
  readonly room: string | null
}

/** The names, in their order: "Applique (Cucina)" for one that is not alone. */
export function toldApart(things: readonly NamedInRoom[]): readonly string[] {
  const names = things.map(({ name }) => normalizeSearchText(name))
  return things.map(({ name, room }, at) => {
    const alone = names.filter((one) => one === names[at]).length === 1
    return alone || room === null ? name : `${name} (${room})`
  })
}
