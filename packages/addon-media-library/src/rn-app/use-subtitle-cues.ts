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
/** A read that failed is tried again after this long. */
export const CUE_RETRY_MS = 3_000

const NO_CUES: readonly VttCue[] = []

async function textOf(url: string, headers?: Readonly<Record<string, string>>): Promise<string> {
  const response = await fetch(url, headers === undefined ? {} : { headers })
  if (!response.ok) throw new Error(`status ${String(response.status)}`)
  return response.text()
}

interface Read {
  readonly key: string
  readonly cues: readonly VttCue[]
  readonly failed: boolean
}

interface Rendition {
  readonly key: string
  readonly pieces: readonly SubtitlePiece[]
}

export function useSubtitleCues(source: CueSource | null, positionMs: number): SubtitleCues {
  const key = source === null ? '' : JSON.stringify(source)
  const [read, setRead] = useState<Read>({ key: '', cues: NO_CUES, failed: false })
  const [rendition, setRendition] = useState<Rendition | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The pieces of the present rendition, by address: read, or being read. */
  const held = useRef<{ key: string; pieces: Map<string, readonly VttCue[] | null> }>({
    key: '',
    pieces: new Map(),
  })
  const now = useRef(source)
  now.current = source
  const current = useRef(key)
  current.current = key

  // The file, or the rendition's list of pieces.
  useEffect(() => {
    const wanted = now.current
    if (wanted === null) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = async (): Promise<void> => {
      if (wanted.kind === 'file') {
        const cues = parseVtt(await textOf(wanted.url, wanted.headers))
        if (current.current === key) setRead({ key, cues, failed: false })
        return
      }
      const list = renditionPlaylistUrl(await textOf(wanted.url), wanted.name, wanted.url)
      if (list === null) throw new Error('no such rendition')
      const pieces = subtitlePieces(await textOf(list), list)
      if (current.current === key) setRendition({ key, pieces })
    }
    load().catch((error: unknown) => {
      if (current.current !== key) return
      logger.warn('media', 'subtitles not read', { kind: wanted.kind, error: String(error) })
      setRead({ key, cues: NO_CUES, failed: true })
      timer = setTimeout(() => setAttempt((n) => n + 1), CUE_RETRY_MS)
    })
    return () => {
      if (timer !== null) clearTimeout(timer)
    }
  }, [key, attempt])

  const step = Math.floor(positionMs / STEP_MS)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (rendition === null || rendition.key !== key) return
    if (held.current.key !== key) held.current = { key, pieces: new Map() }
    const { pieces } = held.current
    const from = step * STEP_MS
    let timer: ReturnType<typeof setTimeout> | null = null
    for (const { url } of piecesBetween(rendition.pieces, from, from + AHEAD_MS)) {
      if (pieces.has(url)) continue
      pieces.set(url, null)
      textOf(url).then(
        (body) => {
          pieces.set(url, parseVtt(body))
          if (current.current !== key) return
          const cues = [...pieces.values()].flatMap((piece) => piece ?? [])
          setRead({ key, cues, failed: false })
        },
        (error: unknown) => {
          pieces.delete(url)
          logger.debug('media', 'subtitle piece not read yet', { error: String(error) })
          timer = setTimeout(() => setAgain((n) => n + 1), CUE_RETRY_MS)
        },
      )
    }
    return () => {
      if (timer !== null) clearTimeout(timer)
    }
  }, [key, rendition, step, again])

  return read.key === key && key !== ''
    ? { cues: read.cues, failed: read.failed }
    : { cues: NO_CUES, failed: false }
}
