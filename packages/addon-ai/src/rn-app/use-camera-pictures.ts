/**
 * use-camera-pictures — the pictures of the cameras in an answer (planning#1691). The answer only names the cameras:
 * the app asks the hub for a signed link to each picture on the person's own session, so the hub decides again who may
 * see it. A link lasts two minutes. It is held here while the chat is open, and is never asked for twice by itself.
 */
import { useCapClient, useHubUrl } from '@dominevo/viewer-kit'
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react'
import { readPictureLink, type PictureLink } from './camera-link.js'
import type { CameraPicture } from './home-looks.js'

/** The widest one the hub makes; the card is as wide as the conversation. */
const WIDTH = 960
/** The hub may wait for a new picture. */
const DEADLINE_MS = 10_000

export type PictureState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly link: PictureLink }
  /** Not loaded, or no longer: when it was taken is still known if a link once came. */
  | { readonly kind: 'gone'; readonly capturedAt: number | null }

export interface CameraPictures {
  readonly of: (camera: CameraPicture) => PictureState | undefined
  readonly load: (camera: CameraPicture) => void
  readonly drop: (camera: CameraPicture) => void
}

/** Without a hub nothing is loaded. */
export const CameraPicturesContext = createContext<CameraPictures>({
  of: () => undefined,
  load: () => undefined,
  drop: () => undefined,
})

const takenBefore = (state: PictureState | undefined): number | null => {
  if (state?.kind === 'ready') return state.link.capturedAt
  return state?.kind === 'gone' ? state.capturedAt : null
}

export function CameraPicturesProvider({
  children,
}: {
  readonly children?: ReactNode
}): ReactElement {
  const hub = useCapClient()
  const hubUrl = useHubUrl()
  /** By the camera of one answer: the same camera in another answer is another picture. */
  const [states, setStates] = useState<ReadonlyMap<CameraPicture, PictureState>>(new Map())

  const put = useCallback(
    (camera: CameraPicture, next: (now: PictureState | undefined) => PictureState): void =>
      setStates((now) => new Map([...now, [camera, next(now.get(camera))]])),
    [],
  )
  const drop = useCallback(
    (camera: CameraPicture): void =>
      put(camera, (now) => ({ kind: 'gone', capturedAt: takenBefore(now) })),
    [put],
  )
  const load = useCallback(
    async (camera: CameraPicture): Promise<void> => {
      put(camera, () => ({ kind: 'loading' }))
      const { deviceId } = camera
      try {
        // One camera a call: the hub refuses a whole call for one it may not show.
        const said = await hub.query(
          'snapshot',
          'getSnapshotLinks',
          { targets: [{ deviceId, width: WIDTH }] },
          { deadlineMs: DEADLINE_MS },
        )
        const link = readPictureLink(said, deviceId, hubUrl)
        put(camera, () =>
          link === null ? { kind: 'gone', capturedAt: null } : { kind: 'ready', link },
        )
      } catch {
        put(camera, () => ({ kind: 'gone', capturedAt: null }))
      }
    },
    [hub, hubUrl, put],
  )
  const value = useMemo<CameraPictures>(
    () => ({ of: (camera) => states.get(camera), load: (camera) => void load(camera), drop }),
    [states, load, drop],
  )
  return createElement(CameraPicturesContext, { value }, children)
}
