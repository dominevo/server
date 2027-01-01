/** A text of a catalogue by its key, whichever library looks it up. */
export type Say = (key: string, vars?: Record<string, string | number>) => string
