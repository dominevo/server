/**
 * The still of a camera, asked again while it is looked at. The address never changes, so the hub
 * answers "the same as before" without sending the picture again.
 */
import { useDeviceSnapshotImage } from '@dominevo/ui-library'
import { useEffect, useRef, useState } from 'react'
import type { ElementSize } from './use-element-size'

export const STILL_EVERY_MS = 10_000
/** The widths the hub keeps a still in. */
const WIDTHS = [160, 240, 320, 480, 640, 960] as const
const WIDEST = 960
const FRAME_RATIO = 16 / 9

/** `often`: every ten seconds; `once`: one still; `no`: what is shown stays, nothing is asked. */
export type StillWanted = 'often' | 'once' | 'no'

export interface Still {
  readonly status: 'pending' | 'ok' | 'failed'
  readonly src: string | null
}

interface Picture {
  readonly src: string
  readonly etag: string | null
}

/** Wide enough for the cell on this screen; a tall cell shows a cut of a wider picture. */
export function stillWidth({ width, height }: ElementSize, pixelRatio: number): number {
  const needed = Math.max(width, height * FRAME_RATIO) * pixelRatio
  return WIDTHS.find((one) => one >= needed) ?? WIDEST
}

/** `held` itself when the hub has nothing newer. */
async function readPicture(
  address: string,
  held: Picture | null,
  signal: AbortSignal,
): Promise<Picture> {
  const answer = await fetch(address, { cache: 'no-cache', signal })
  if (!answer.ok) throw new Error(`the still answered ${answer.status}`)
  const etag = answer.headers.get('etag')
  if (held && etag !== null && held.etag === etag) return held
  const picture = await answer.blob()
  // Left meanwhile: an address made now would never be given back.
  signal.throwIfAborted()
  return { src: URL.createObjectURL(picture), etag }
}

const PENDING: Still = { status: 'pending', src: null }

/** `connected`: the hub is there. A still that failed is asked again when it comes back. */
export function useStill(
  deviceId: number,
  size: ElementSize | null,
  wanted: StillWanted,
  connected: boolean,
): Still {
  const width = size ? stillWidth(size, window.devicePixelRatio) : undefined
  const { src } = useDeviceSnapshotImage(deviceId, width === undefined ? {} : { width })
  const address = width === undefined ? null : src
  const [still, setStill] = useState<Still>(PENDING)
  const shown = useRef<Picture | null>(null)
  /** Asks once more; only after a still that failed. */
  const retry = useRef<(() => void) | null>(null)

  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current.src)
      shown.current = null
    },
    [],
  )

  useEffect(() => {
    if (address === null || wanted === 'no') return undefined
    const leaving = new AbortController()
    const take = async (): Promise<void> => {
      if (document.visibilityState === 'hidden') return
      try {
        const next = await readPicture(address, shown.current, leaving.signal)
        retry.current = null
        const before = shown.current
        if (next === before) return setStill({ status: 'ok', src: next.src })
        shown.current = next
        setStill({ status: 'ok', src: next.src })
        if (before) URL.revokeObjectURL(before.src)
      } catch {
        if (leaving.signal.aborted) return
        // The cell says that there is no picture, until the next turn or the return of the hub.
        retry.current = again
        setStill((old) => ({ ...old, status: 'failed' }))
      }
    }
    const again = (): void => void take()
    again()
    const timer = wanted === 'often' ? setInterval(again, STILL_EVERY_MS) : undefined
    document.addEventListener('visibilitychange', again)
    return () => {
      leaving.abort()
      retry.current = null
      clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
    }
  }, [address, wanted])

  useEffect(() => {
    if (connected) retry.current?.()
  }, [connected])
  return still
}
