/**
 * use-subtitle-cues — the cues of the subtitles being shown, from what the hub already serves: a file
 * beside the film (or a downloaded one) as one WebVTT, or a rendition of the hub's stream, read piece
 * by piece as the picture gets there. `failed` says the app cannot draw them, so the player's own
 * captions are left on.
 */
import { useEffect, useRef, useState } from 'react'
import { logger } from '@dominevo/viewer-kit'
import {
  piecesBetween,
  renditionPlaylistUrl,
  subtitlePieces,
  type SubtitlePiece,
} from './media-hls-subtitles.js'
import { parseVtt, type VttCue } from './media-vtt.js'

export type CueSource =
  /** One WebVTT of the whole film. */
  | {
      readonly kind: 'file'
      readonly url: string
      readonly headers?: Readonly<Record<string, string>> | undefined
    }
  /** A rendition of the stream at `url`, by the name the player reports. */
  | { readonly kind: 'rendition'; readonly url: string; readonly name: string }

export interface SubtitleCues {
  readonly cues: readonly VttCue[]
  readonly failed: boolean
}

/** How far ahead of the picture pieces are read, and how often what is due is looked at. */
const AHEAD_MS = 30_000
const STEP_MS = 5_000
/** A read that failed is tried again after this long, then after twice as long each time. */
export const CUE_RETRY_MS = 3_000
/** A read that has not answered by now has failed. */
export const CUE_TIMEOUT_MS = 15_000
/** How many times one read is tried before the player's own captions are left to it. */
const TRIES = 4

const NO_CUES: readonly VttCue[] = []

const retryMs = (tries: number): number => CUE_RETRY_MS * 2 ** (tries - 1)

async function textOf(url: string, headers?: Readonly<Record<string, string>>): Promise<string> {
  const abort = new AbortController()
  const limit = setTimeout(() => abort.abort(), CUE_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      signal: abort.signal,
      ...(headers === undefined ? {} : { headers }),
    })
    if (!response.ok) throw new Error(`status ${String(response.status)}`)
    return await response.text()
  } finally {
    clearTimeout(limit)
  }
}

interface Read {
  readonly key: string
  readonly cues: readonly VttCue[]
  readonly failed: boolean
}

const NOTHING_READ: Read = { key: '', cues: NO_CUES, failed: false }

interface Rendition {
  readonly key: string
  readonly pieces: readonly SubtitlePiece[]
}

/** What is held of one rendition's pieces, by address: read, being read, or waiting to be retried. */
interface Held {
  readonly key: string
  readonly pieces: Map<string, readonly VttCue[] | null>
  readonly tries: Map<string, number>
  /** A piece was given up: these cues are not drawn until the track is chosen again. */
  lost: boolean
  warned: boolean
}

const heldFor = (key: string): Held => ({
  key,
  pieces: new Map(),
  tries: new Map(),
  lost: false,
  warned: false,
})

const cuesOf = (held: Held): readonly VttCue[] =>
  [...held.pieces.values()].flatMap((piece) => piece ?? [])

export function useSubtitleCues(source: CueSource | null, positionMs: number): SubtitleCues {
  const key = source === null ? '' : JSON.stringify(source)
  const [read, setRead] = useState<Read>(NOTHING_READ)
  const [rendition, setRendition] = useState<Rendition | null>(null)
  const held = useRef<Held>(heldFor(''))
  const now = useRef(source)
  now.current = source
  const current = useRef(key)
  current.current = key
  const listed = useRef(rendition)
  listed.current = rendition
  const retries = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => () => retries.current.forEach(clearTimeout), [])

  // The file, or the rendition's list of pieces.
  useEffect(() => {
    const wanted = now.current
    if (wanted === null) return
    // chosen again: what was given up is asked afresh
    if (held.current.lost) held.current = heldFor('')
    setRead((last) => (last.key === key && last.failed ? NOTHING_READ : last))
    // a list already held is not asked for twice
    if (wanted.kind === 'rendition' && listed.current?.key === key) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let tries = 0
    const load = async (): Promise<void> => {
      if (wanted.kind === 'file') {
        const cues = parseVtt(await textOf(wanted.url, wanted.headers))
        if (alive) setRead({ key, cues, failed: false })
        return
      }
      const list = renditionPlaylistUrl(await textOf(wanted.url), wanted.name, wanted.url)
      if (list === null) throw new Error('no such rendition')
      const pieces = subtitlePieces(await textOf(list), list)
      if (alive) setRendition({ key, pieces })
    }
    const attempt = (): void => {
      load().catch((error: unknown) => {
        if (!alive) return
        tries += 1
        if (tries === 1)
          logger.warn('media', 'subtitles not read', { kind: wanted.kind, error: String(error) })
        setRead({ key, cues: NO_CUES, failed: true })
        if (tries < TRIES) timer = setTimeout(attempt, retryMs(tries))
      })
    }
    attempt()
    return () => {
      alive = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [key])

  const step = Math.floor(positionMs / STEP_MS)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (rendition === null || rendition.key !== key) return
    if (held.current.key !== key) held.current = heldFor(key)
    const kept = held.current
    if (kept.lost) return
    // back on a track already read: its cues, at once
    const known = cuesOf(kept)
    if (known.length > 0)
      setRead((last) =>
        last.key === key && !last.failed ? last : { key, cues: known, failed: false },
      )
    const from = step * STEP_MS
    for (const { url } of piecesBetween(rendition.pieces, from, from + AHEAD_MS)) {
      if (kept.pieces.has(url)) continue
      kept.pieces.set(url, null)
      textOf(url).then(
        (body) => {
          kept.pieces.set(url, parseVtt(body))
          if (current.current !== key || kept.lost) return
          setRead({ key, cues: cuesOf(kept), failed: false })
        },
        (error: unknown) => {
          const tries = (kept.tries.get(url) ?? 0) + 1
          kept.tries.set(url, tries)
          if (!kept.warned) {
            kept.warned = true
            logger.warn('media', 'subtitle piece not read', { error: String(error) })
          }
          if (tries >= TRIES) {
            kept.lost = true
            if (current.current === key) setRead({ key, cues: NO_CUES, failed: true })
            return
          }
          const timer = setTimeout(() => {
            retries.current.delete(timer)
            kept.pieces.delete(url)
            setAgain((n) => n + 1)
          }, retryMs(tries))
          retries.current.add(timer)
        },
      )
    }
  }, [key, rendition, step, again])

  return read.key === key && key !== ''
    ? { cues: read.cues, failed: read.failed }
    : { cues: NO_CUES, failed: false }
}
