/**
 * use-text-file — the text of one file on the screen: read when it opens, and read again for what it gained while the
 * person follows it. Nothing is asked while the app is in the background or not the one on the screen.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import {
  appendLogText,
  plainLogLines,
  prependLogText,
  useAuthHeaders,
  useHubUrl,
  useKitFrameActive,
} from '@dominevo/viewer-kit'
import { readRange } from './byte-read.js'
import { FOLLOW_EVERY_MS, FOLLOW_RETRY_MS } from './file-limits.js'
import { problemOf } from './net-problem.js'
import { useProblem } from './NetProblem.js'
import type { OpenFile } from './open-file.js'
import { createTextReader, type LineOps, type TextReader, type TextState } from './text-reader.js'

/** The kit's exports are the same for the whole life of the bundle; the file pages open only when they are there. */
const LINES: LineOps = {
  whole: (text) => plainLogLines?.(text) ?? [],
  append: (lines, text) => appendLogText?.(lines, text) ?? lines,
  prepend: (lines, text) => prependLogText?.(lines, text) ?? lines,
}

/** Whether the app itself is in front. */
function useAppAwake(): boolean {
  const [awake, setAwake] = useState(true)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAwake(state !== 'background'))
    return () => sub.remove()
  }, [])
  return awake
}

/** Asks again after every answer, never while one is awaited. */
function useFollow(reader: TextReader, on: boolean): void {
  useEffect(() => {
    if (!on) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const ask = async (): Promise<void> => {
      const answered = await reader.poll()
      if (live) timer = setTimeout(() => void ask(), answered ? FOLLOW_EVERY_MS : FOLLOW_RETRY_MS)
    }
    void ask()
    return () => {
      live = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [reader, on])
}

export interface TextFile {
  readonly text: TextState
  readonly following: boolean
  readonly setFollowing: (on: boolean) => void
  readonly loadEarlier: () => void
  readonly retry: () => void
}

export interface TextFileOptions {
  readonly file: OpenFile
  readonly probe: boolean
  readonly grows: boolean
  readonly follow: boolean
}

export function useTextFile({ file, probe, grows, follow }: TextFileOptions): TextFile {
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const problem = useProblem()
  const live = useRef({ hubUrl, headers, problem })
  live.current = { hubUrl, headers, problem }
  const { address } = file
  const reader = useMemo((): TextReader => {
    const made: TextReader = createTextReader({
      read: (range, signal, timeoutMs) =>
        readRange(live.current, address, range, signal, timeoutMs),
      lines: LINES,
      probe,
      grows,
      onEarlierFailed: (reason, detail) =>
        live.current.problem({
          ...problemOf('openFile', reason, detail),
          onRetry: () => void made.loadEarlier(),
        }),
    })
    return made
  }, [address, probe, grows])
  useEffect(() => {
    void reader.load()
    return reader.stop
  }, [reader])
  const text = useSyncExternalStore(reader.subscribe, reader.get, reader.get)
  const [following, setFollowing] = useState(follow)
  const awake = useAppAwake()
  const onScreen = useKitFrameActive()
  useFollow(reader, following && awake && onScreen && text.phase === 'ready')
  return {
    text,
    following,
    setFollowing,
    loadEarlier: () => void reader.loadEarlier(),
    retry: () => void reader.load(),
  }
}
