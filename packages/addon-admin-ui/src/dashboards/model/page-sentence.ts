/**
 * What a page says on top, from the tiles of what it shows: short pieces, each a sentence of its own.
 * Nothing is claimed of a device that did not answer. Pure: the words are the caller's.
 */
import type { DeviceTile } from '@dominevo/types'
import { readingOf, type WriteNumber } from '../widgets/section-facts'
import { isSilent } from './room-tiles'

export type SentenceId =
  | 'readings'
  | 'temperature'
  | 'humidity'
  | 'closed'
  | 'lockOne'
  | 'locks'
  | 'alarm'
  | 'lights'
  | 'openOne'
  | 'open'

export type SentenceTone = 'muted' | 'strong' | 'lights' | 'open' | 'danger'

export interface SentencePiece {
  readonly id: SentenceId
  readonly text: string
  readonly tone: SentenceTone
  /** The parts of `text` that stand out. */
  readonly marks: readonly string[]
}

export interface SentenceAsk {
  /** The devices of what the page shows, each once. */
  readonly devices: readonly DeviceTile[]
  /** Some of them could not be read: nothing can be said of all of them. */
  readonly unread: boolean
  /** The page is of one place, so how warm it is there can be said. */
  readonly readings: boolean
  readonly say: (id: SentenceId, vars?: Readonly<Record<string, string | number>>) => string
  readonly write: WriteNumber
  /** About how many characters have room. */
  readonly budget: number
}

/** A piece that may be said, with the shorter way of saying it. */
interface Candidate extends Omit<SentencePiece, 'text'> {
  /** The lower, the later it is dropped. */
  readonly rank: number
  /** Where it stands. */
  readonly place: number
  readonly words: readonly string[]
}

/** A cover that lets somebody or something in: the others give shade. */
const WAYS_IN: ReadonlySet<string> = new Set(['door', 'gate', 'garage', 'window'])

const isOpening = ({ kind, role }: DeviceTile): boolean =>
  kind === 'lock' ||
  (kind === 'sensor-binary' && role === 'contact') ||
  (kind === 'cover' && WAYS_IN.has(role))

const isShut = ({ kind, state }: DeviceTile): boolean =>
  state === (kind === 'lock' ? 'locked' : 'closed')

const isExposedLock = ({ kind, state }: DeviceTile): boolean =>
  kind === 'lock' && (state === 'unlocked' || state === 'jammed')

const isOpen = (tile: DeviceTile): boolean =>
  tile.kind !== 'lock' && isOpening(tile) && (tile.state === 'open' || tile.state === 'partial')

function closedOrLocks({ devices, unread, say }: SentenceAsk): Candidate | null {
  const openings = devices.filter(isOpening)
  const exposed = openings.filter(isExposedLock)
  const [only, ...others] = exposed
  if (only) {
    const counted = say('locks', { count: exposed.length })
    const named = say('lockOne', { name: only.name, state: only.stateText.text })
    return {
      id: others.length === 0 ? 'lockOne' : 'locks',
      tone: 'open',
      marks: [],
      rank: 1,
      place: 1,
      words: others.length === 0 ? [named, counted] : [counted],
    }
  }
  if (unread || openings.length === 0 || !openings.every(isShut)) return null
  return { id: 'closed', tone: 'strong', marks: [], rank: 1, place: 1, words: [say('closed')] }
}

function opened({ devices, say }: SentenceAsk): Candidate | null {
  const open = devices.filter(isOpen)
  const [only, ...others] = open
  if (!only) return null
  const counted = say('open', { count: open.length })
  return {
    id: others.length === 0 ? 'openOne' : 'open',
    tone: 'open',
    marks: [],
    rank: 2,
    place: 4,
    words: others.length === 0 ? [say('openOne', { name: only.name }), counted] : [counted],
  }
}

/** The one that sounds; else what they all say. Panels that disagree are not summed up. */
function alarmed({ devices, say }: SentenceAsk): Candidate | null {
  const panels = devices.filter((tile) => tile.kind === 'alarm' && !isSilent(tile))
  const sounding = panels.find(({ state }) => state === 'triggered')
  const alike = new Set(panels.map(({ stateText }) => stateText.text)).size === 1
  const panel = sounding ?? (alike ? panels[0] : undefined)
  if (!panel) return null
  return {
    id: 'alarm',
    tone: sounding ? 'danger' : 'muted',
    marks: [],
    rank: sounding ? 0 : 3,
    place: 2,
    words: [say('alarm', { state: panel.stateText.text })],
  }
}

function lit({ devices, say }: SentenceAsk): Candidate | null {
  const count = devices.filter(({ kind, state }) => kind === 'light' && state === 'on').length
  if (count === 0) return null
  const words = [say('lights', { count })]
  return { id: 'lights', tone: 'lights', marks: [], rank: 5, place: 3, words }
}

/** The one value of a kind: of two, neither is the page's. A sensor goes before a thermostat. */
function onlyReading(
  devices: readonly DeviceTile[],
  wanted: 'temperature' | 'humidity',
  write: WriteNumber,
): string | null {
  const known = devices.filter((tile) => !isSilent(tile))
  const textsOf = (tiles: readonly DeviceTile[]): readonly string[] =>
    tiles.flatMap((tile) => {
      const fact = readingOf(tile, write)
      return fact?.kind === wanted ? [fact.text] : []
    })
  const sensors = textsOf(known.filter(({ kind }) => kind === 'sensor-measurement'))
  const texts = sensors.length > 0 ? sensors : textsOf(known)
  return texts.length === 1 ? (texts[0] ?? null) : null
}

function read({ devices, readings, say, write }: SentenceAsk): Candidate | null {
  if (!readings) return null
  const temperature = onlyReading(devices, 'temperature', write)
  const humidity = onlyReading(devices, 'humidity', write)
  const piece = (id: SentenceId, words: string, marks: readonly string[]): Candidate => ({
    id,
    tone: 'muted',
    marks,
    rank: 4,
    place: 0,
    words: [words],
  })
  if (temperature !== null && humidity !== null) {
    const words = say('readings', { temperature, humidity })
    return piece('readings', words, [temperature, humidity])
  }
  if (temperature !== null) {
    return piece('temperature', say('temperature', { value: temperature }), [temperature])
  }
  if (humidity === null) return null
  return piece('humidity', say('humidity', { value: humidity }), [humidity])
}

/** About three lines of the drawing. */
const LINES = 3
/** Of the size of the type, as wide as a letter is on average. */
const LETTER = 0.55
/** What breaking between words leaves unused. */
const RAGGED = 8
const LEAST = 30

export function sentenceBudget(width: number, fontSize: number, fontScale: number): number {
  const line = Math.floor(width / (fontSize * fontScale * LETTER))
  return Math.max(LEAST, line * LINES - RAGGED)
}

/**
 * The pieces that have room, the important ones first chosen, in the order they are read. A text is
 * never cut: the shorter way is taken, or the piece is left out. The most important one is always said.
 */
function fitted(candidates: readonly Candidate[], budget: number): readonly SentencePiece[] {
  const line = Math.floor((budget + RAGGED) / LINES)
  const whole = (words: string): boolean => words.split(' ').every((word) => word.length <= line)
  const kept: (SentencePiece & { readonly place: number })[] = []
  let used = 0
  for (const { words, rank: _, ...piece } of [...candidates].sort((a, b) => a.rank - b.rank)) {
    const gap = kept.length === 0 ? 0 : 1
    const room = words.find((one) => used + gap + one.length <= budget && whole(one))
    const text = room ?? (kept.length === 0 ? words.at(-1) : undefined)
    if (text === undefined) continue
    used += gap + text.length
    kept.push({ ...piece, text })
  }
  return kept.sort((a, b) => a.place - b.place).map(({ place: _, ...piece }) => piece)
}

export function pageSentence(ask: SentenceAsk): readonly SentencePiece[] {
  const candidates = [read, closedOrLocks, alarmed, lit, opened]
    .map((of) => of(ask))
    .filter((one) => one !== null)
  return fitted(candidates, ask.budget)
}
