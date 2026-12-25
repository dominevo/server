/**
 * useCastSheet — "Play on" for a page: whether to offer it, `open` for one title, and the sheet to
 * mount. Once a TV takes the title the remote opens (in the player's place when the player asked).
 * `useContinueHere` is the way back: stop the TV and play on this device from the same second.
 */
import React, { useCallback, useRef, useState } from 'react'
import { MediaCastSheet } from './MediaCastSheet.js'
import { castOffered, castTargetsView, remoteView, type CastSession } from './media-cast.js'
import { castPath, playPath } from './media-routes.js'
import { useCastActions, useCastTargets } from './use-media-cast.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

/** Where one title is: a page may move on to another title while the sheet is open. */
export interface CastPosition {
  readonly itemId: string
  readonly positionMs: number
}

export interface CastSheetOptions {
  /** The remote takes this screen's place (the player), so Back does not return to it. */
  readonly replace?: boolean
  /** Runs when a TV took the title, before the remote opens (the player stops its own picture). */
  readonly onStarted?: () => void
  /**
   * Where the title is NOW, followed while the sheet is open. `null` = not known yet. The position
   * of a title other than the one asked for is not known either: it is never sent in its place.
   */
  readonly position: CastPosition | null
}

/** What a page asks to play on a TV. */
export interface CastAsk {
  readonly itemId: string
  readonly title: string
}

export interface CastSheet {
  /** False only when the hub ANSWERED that it has no such service; an unanswered ask still offers. */
  readonly offered: boolean
  readonly open: (ask: CastAsk) => void
  readonly isOpen: boolean
  readonly sheet: React.JSX.Element
}

export function useCastSheet(options: CastSheetOptions): CastSheet {
  const { replace = false, onStarted, position } = options
  const nav = useMediaNav()
  const targets = useCastTargets(false)
  const [request, setRequest] = useState<CastAsk | null>(null)
  const offered = castOffered(castTargetsView(targets))
  const close = useCallback((): void => setRequest(null), [])
  const toRemote = (sessionId: string): void => {
    setRequest(null)
    if (replace) nav.replace(castPath(sessionId))
    else nav.open(castPath(sessionId))
  }
  const sheet = (
    <MediaCastSheet
      request={
        request === null
          ? null
          : {
              itemId: request.itemId,
              title: request.title,
              positionMs: position?.itemId === request.itemId ? position.positionMs : null,
            }
      }
      onClose={close}
      onStarted={(session) => {
        onStarted?.()
        toRemote(session.sessionId)
      }}
      onOpenRemote={toRemote}
    />
  )
  return { offered, open: setRequest, isOpen: request !== null, sheet }
}

export interface ContinueHereOptions {
  /** The title takes this screen's place (the remote), so Back does not return to a dead remote. */
  readonly replace?: boolean
}

export interface ContinueHere {
  readonly run: (session: CastSession) => void
  /** The TV is being stopped: a second tap would stop and open twice. */
  readonly pending: boolean
}

/**
 * Stops the TV and opens the title on this device where the TV was. A position nobody knows is
 * not sent: the player then resumes from the saved one instead of starting over.
 */
export function useContinueHere(options: ContinueHereOptions = {}): ContinueHere {
  const { replace = false } = options
  const nav = useMediaNav()
  const actions = useCastActions()
  const notice = useMediaNotice()
  const t = useMediaT()
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const run = (session: CastSession): void => {
    if (busy.current) return
    busy.current = true
    setPending(true)
    void (session.state === 'ended' ? Promise.resolve(null) : actions.stop(session))
      .then((stoppedAt) => {
        // A title that played to its end has no second to continue at: the player's own rule decides.
        const at = remoteView(session).canContinueHere ? (stoppedAt ?? session.positionMs) : null
        const path = at === null ? playPath(session.itemId) : playPath(session.itemId, at)
        if (replace) nav.replace(path)
        else nav.open(path)
      })
      .catch(() => notice({ title: t('media.cast.controlFailed') }))
      .finally(() => {
        busy.current = false
        setPending(false)
      })
  }
  return { run, pending }
}

/** The name of a TV by its device, once the list answered. */
export function useCastTargetName(deviceId: number | null): string | null {
  const targets = useCastTargets(false)
  if (deviceId === null) return null
  return targets.data?.find((target) => target.deviceId === deviceId)?.name ?? null
}
