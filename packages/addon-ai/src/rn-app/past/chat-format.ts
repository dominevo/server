/**
 * chat-format — one chat as it is kept on the phone, written and read field by field (planning#1665). Pure.
 *
 * Never written: the token of a proposed change, a consent, the bytes or the link of a picture. A camera is kept by its
 * id and the time of its picture, a photo of the person by its id and size: the photo itself is the viewer's to keep. A file of another version, or one that cannot be read, is refused whole and never
 * repaired: whoever reads it leaves it where it is.
 */
import type { AiFailure, AiHomeLeftOut, AiReach, AiUnavailableReason } from '@dominevo/viewer-kit'
import { type Who, whoOf } from '../chat-answerer.js'
import type { ReachedLimit } from '../chat-limit.js'
import type { ChatModel } from '../chat-pick.js'
import type {
  AnswerEnd,
  AnswerPart,
  CardState,
  ChatPhoto,
  Exchange,
  KeptEnd,
  PastExchange,
  UnreadPhoto,
} from '../chat-model.js'
import {
  type CameraPicture,
  type ChangeEnding,
  field,
  type HomeLook,
  type HomeProposal,
  type HomeResult,
  listOf,
  numberOf,
  readChange,
  readChangeResult,
  readLook,
  textOf,
  readPassedOver,
} from '../home-looks.js'

export const CHAT_VERSION = 1
const TITLE_CHARS = 80

export interface PastChat {
  readonly title: string
  /** Epoch ms, as `updatedAt`: when it was last written to. */
  readonly createdAt: number
  readonly updatedAt: number
  /** The model it was given; `null` = Automatic. */
  readonly model: ChatModel | null
  /** What the kit and the hub know it by; `null` = it was never said to them. */
  readonly conversation: string | null
  readonly exchanges: readonly PastExchange[]
}

/** Who wrote the last answer. */
export interface ChatWho {
  readonly who: Who
  /** The name of the service online; `null` = none, or none to show. */
  readonly service: string | null
}

export type Unreadable = 'damaged' | 'other-version'
export type ReadChat =
  | { readonly ok: true; readonly chat: PastChat }
  | { readonly ok: false; readonly why: Unreadable }

/** One line of at most 80 characters: the first message, or the name the person gave. */
export function titleOf(words: string): string {
  return Array.from(words.replace(/\s+/g, ' ').trim()).slice(0, TITLE_CHARS).join('').trim()
}

export function whoAnswered(exchanges: readonly Pick<Exchange, 'answer'>[]): ChatWho | null {
  const ends = exchanges.flatMap(({ answer }) =>
    answer.phase === 'ended' && answer.end.kind === 'done' ? [answer.end] : [],
  )
  const last = ends.at(-1)
  return last === undefined ? null : { who: whoOf(last.reach), service: last.service }
}

// what is on the screen, as it is kept -----------------------------------------------------------------------------

/** How a card stood. A yes that was not heard may have been carried out: that is not "nothing changed". */
function endingOf(card: CardState | undefined): ChangeEnding | null {
  if (card === undefined) return null
  if (card.kind === 'ended') return { result: card.result, maybe: card.maybe }
  const said =
    card.kind === 'answering' ? card.confirm || endingOf(card.before) !== null : card.unheard
  return said ? { result: { end: 'gone', atMs: null, failed: [] }, maybe: true } : null
}

function pastProposal(
  proposal: HomeProposal | null,
  cards: Exchange['cards'],
): HomeProposal | null {
  if (proposal?.kind === 'unknown') return null
  if (proposal?.kind !== 'change') return proposal
  return { kind: 'past', change: proposal.change, ending: endingOf(cards[proposal.token]) }
}

const two = (value: number): string => String(value).padStart(2, '0')

/** The hub writes the time alone for today, which another day would read as its own. */
function pastCamera(camera: CameraPicture, askedAt: number): CameraPicture {
  const { takenAt } = camera
  if (takenAt === null || !/^\d\d:\d\d$/.test(takenAt)) return camera
  const day = new Date(askedAt)
  const date = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
  return { ...camera, takenAt: `${date} ${takenAt}` }
}

function pastBlock(block: HomeResult | null, askedAt: number): HomeResult | null {
  // A switch of then would show then as if it were now.
  if (block?.type === 'devices')
    return { ...block, rows: block.rows.map((row) => ({ ...row, control: false })) }
  if (block?.type !== 'pictures') return block
  return {
    type: 'past-pictures',
    cameras: block.cameras.map((camera) => pastCamera(camera, askedAt)),
  }
}

/** An exchange as it is when its chat is opened again. */
export function pastExchange({
  question,
  photos,
  askedAt,
  answer,
  looks,
  cards,
}: Pick<Exchange, 'question' | 'photos' | 'askedAt' | 'answer' | 'looks' | 'cards'>): PastExchange {
  return {
    question,
    photos,
    askedAt,
    answer:
      answer.phase === 'ended'
        ? answer
        : {
            phase: 'ended',
            parts: answer.phase === 'waiting' ? [] : answer.parts,
            end: { kind: 'stopped' },
          },
    looks: looks
      .filter(({ state }) => state !== 'looking')
      .map((look, index) => ({
        ...look,
        // A number of its own: whatever the hub made the id of, nothing it could answer to is written.
        id: String(index),
        block: pastBlock(look.block, askedAt),
        proposal: pastProposal(look.proposal, cards),
      })),
  }
}

// writing ------------------------------------------------------------------------------------------------------------

/** In the shape the hub gives, which `readLook` reads; a change of the past has a field of its own. */
function lookToKeep({ proposal, ...look }: HomeLook): object {
  if (proposal?.kind === 'past')
    return { ...look, proposal: null, past: { change: proposal.change, ending: proposal.ending } }
  if (proposal?.kind !== 'none') return { ...look, proposal: null }
  const { reason, about } = proposal
  return { ...look, proposal: { status: 'not_proposed', reason, about } }
}

export function writeChat(chat: PastChat): string {
  const { title, createdAt, updatedAt, model, conversation, exchanges } = chat
  return JSON.stringify({
    v: CHAT_VERSION,
    title,
    createdAt,
    updatedAt,
    model,
    conversation,
    exchanges: exchanges.map(({ question, photos, askedAt, answer, looks }) => ({
      question,
      // Left out when there is none: an app from before photos reads the chat as it is.
      ...(photos.length === 0
        ? {}
        : { photos: photos.map(({ id, width, height }) => ({ id, width, height })) }),
      askedAt,
      parts: answer.parts,
      end: answer.end,
      looks: looks.map(lookToKeep),
    })),
  })
}

// reading ------------------------------------------------------------------------------------------------------------

const REACHES: ReadonlySet<unknown> = new Set<AiReach>(['device', 'hub-local', 'hub-cloud'])
const isReach = (value: unknown): value is AiReach => REACHES.has(value)
const REASONS: ReadonlySet<unknown> = new Set<AiUnavailableReason>([
  'not-supported',
  'device-not-eligible',
  'system-setting-off',
  'language-not-supported',
  'language-missing',
  'hub-not-configured',
  'hub-not-permitted',
  'hub-unreachable',
  'hub-session-renewing',
  'excluded-by-choice',
  'model-not-available',
  'model-preparing',
  'images-not-supported',
  'switched-off',
  'images-not-supported',
])
const isReason = (value: unknown): value is AiUnavailableReason => REASONS.has(value)

/** What the engine said, as far as the words under the answer need it. */
function readFailure(value: unknown): AiFailure {
  const status = field(value, 'status')
  const reason = field(value, 'reason')
  if (status === 'busy') return { status }
  if (status === 'refused') return { status, by: 'model' }
  if (status === 'limit-reached')
    return { status, retryAfterMs: numberOf(field(value, 'retryAfterMs')) }
  if (status === 'unavailable' && isReason(reason)) return { status, reason }
  if (status === 'too-long') {
    const limits = field(value, 'limits')
    return {
      status,
      limits: {
        contextTokens: numberOf(field(limits, 'contextTokens')),
        maxInputChars: numberOf(field(limits, 'maxInputChars')) ?? 0,
        maxOutputChars: numberOf(field(limits, 'maxOutputChars')) ?? 0,
        maxBatch: numberOf(field(limits, 'maxBatch')) ?? 1,
      },
    }
  }
  return { status: 'error' }
}

function readLimit(value: unknown): ReachedLimit | null {
  const kind = field(value, 'kind')
  const passesAt = numberOf(field(value, 'passesAt'))
  const startsAgainAt = numberOf(field(value, 'startsAgainAt'))
  if (kind === 'minute' && passesAt !== null) return { kind, passesAt }
  if (kind === 'day' && passesAt !== null && startsAgainAt !== null)
    return { kind, passesAt, startsAgainAt }
  return kind === 'unknown' ? { kind } : null
}

function readUnreadPhoto(value: unknown): UnreadPhoto | null {
  const n = numberOf(field(value, 'n'))
  const count = numberOf(field(value, 'count'))
  return n === null || count === null ? null : { n, count, last: field(value, 'last') === true }
}

function readKeptEnd(value: unknown): KeptEnd | null {
  const kind = field(value, 'kind')
  if (kind === 'stopped') return { kind }
  if (kind !== 'failed') return null
  const photo = readUnreadPhoto(field(value, 'photo'))
  return {
    kind,
    ...(photo === null ? {} : { photo }),
    failure: readFailure(field(value, 'failure')),
    limit: readLimit(field(value, 'limit')),
  }
}

const LEFT_OUT: ReadonlySet<unknown> = new Set<AiHomeLeftOut>(['declined', 'nobody-asked', 'other'])
const isLeftOut = (value: unknown): value is AiHomeLeftOut => LEFT_OUT.has(value)

function readEnd(value: unknown): AnswerEnd | null {
  if (field(value, 'kind') !== 'done') return readKeptEnd(value)
  const reach = field(value, 'reach')
  const homeLeftOut = field(value, 'homeLeftOut')
  const passedOver = readPassedOver(field(value, 'passedOver'))
  if (!isReach(reach)) return null
  return {
    kind: 'done',
    reach,
    durationMs: numberOf(field(value, 'durationMs')) ?? 0,
    truncated: field(value, 'truncated') === true,
    droppedTurns: numberOf(field(value, 'droppedTurns')) ?? 0,
    service: textOf(field(value, 'service')),
    model: textOf(field(value, 'model')),
    homeLeftOut: isLeftOut(homeLeftOut) ? homeLeftOut : null,
    ...(passedOver.length === 0 ? {} : { passedOver }),
  }
}

function readPart(value: unknown): AnswerPart | null {
  const text = textOf(field(value, 'text'))
  return field(value, 'kind') === 'markup' && text !== null ? { kind: 'markup', text } : null
}

function readEnding(value: unknown): ChangeEnding | null {
  const result = readChangeResult(field(value, 'result'))
  return result === null ? null : { result, maybe: field(value, 'maybe') === true }
}

/** A result that cannot be read is left out: the words of the answer are worth more than losing the chat. */
function readKeptLook(value: unknown, askedAt: number): readonly HomeLook[] {
  const look = readLook(value)
  if (look === null) return []
  const past = field(value, 'past')
  const change = readChange(field(past, 'change'))
  const proposal: HomeProposal | null =
    change === null
      ? pastProposal(look.proposal, {})
      : { kind: 'past', change, ending: readEnding(field(past, 'ending')) }
  return [{ ...look, block: pastBlock(look.block, askedAt), proposal }]
}

function readPhoto(value: unknown): ChatPhoto | null {
  const id = textOf(field(value, 'id'))
  const width = numberOf(field(value, 'width'))
  const height = numberOf(field(value, 'height'))
  if (id === null || width === null || height === null || width <= 0 || height <= 0) return null
  return { id, width, height }
}

/** Every photo a chat file names, also of one that cannot be read: they are deleted with it. */
export function photosNamedIn(text: string): readonly string[] {
  // A quote inside a text of the chat is written with a backslash, so no message can look like this.
  return [...text.matchAll(/"photos":(\[[^\]]*\])/g)].flatMap(([, list = '']) => {
    const photos = parseJson(list)
    if (!Array.isArray(photos)) return []
    return photos.flatMap((photo: unknown) => textOf(field(photo, 'id')) ?? [])
  })
}

function readExchange(value: unknown): PastExchange | null {
  const question = textOf(field(value, 'question'))
  const askedAt = numberOf(field(value, 'askedAt'))
  const parts = listOf(field(value, 'parts'), readPart)
  const end = readEnd(field(value, 'end'))
  const looks = field(value, 'looks')
  if (question === null || askedAt === null || parts === null || end === null) return null
  return {
    question,
    photos: listOf(field(value, 'photos'), readPhoto) ?? [],
    askedAt,
    answer: { phase: 'ended', parts, end },
    looks: Array.isArray(looks) ? looks.flatMap((look) => readKeptLook(look, askedAt)) : [],
  }
}

export function readModel(value: unknown): ChatModel | null {
  const id = textOf(field(value, 'id'))
  const label = textOf(field(value, 'label'))
  const own = textOf(field(value, 'own'))
  if (id === null || label === null) return null
  return { id, label, ...(own === null ? {} : { own }) }
}

/** `undefined`: not JSON. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function readChat(text: string): ReadChat {
  const value = parseJson(text)
  const version = numberOf(field(value, 'v'))
  if (version !== null && version !== CHAT_VERSION) return { ok: false, why: 'other-version' }
  const title = textOf(field(value, 'title'))
  const createdAt = numberOf(field(value, 'createdAt'))
  const updatedAt = numberOf(field(value, 'updatedAt'))
  const exchanges = listOf(field(value, 'exchanges'), readExchange)
  if (version === null || title === null || createdAt === null) return { ok: false, why: 'damaged' }
  if (updatedAt === null || exchanges === null || exchanges.length === 0)
    return { ok: false, why: 'damaged' }
  const model = readModel(field(value, 'model'))
  const conversation = textOf(field(value, 'conversation'))
  return { ok: true, chat: { title, createdAt, updatedAt, model, conversation, exchanges } }
}
