/**
 * useCastSheet — "Play on" for a page: whether to offer it, `open` for one title, and the sheet to
 * mount. Once a TV takes the title the remote opens (in the player's place when the player asked).
 * `useContinueHere` is the way back: stop the TV and play on this device from the same second.
 */
import React, { useCallback, useState } from 'react'
import { MediaCastSheet, type CastRequest } from './MediaCastSheet.js'
import { castOffered, castTargetsView, type CastSession } from './media-cast.js'
import { castPath, playPath } from './media-routes.js'
import { useCastActions, useCastTargets } from './use-media-cast.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

export interface CastSheetOptions {
  /** The remote takes this screen's place (the player), so Back does not return to it. */
  readonly replace?: boolean
  /** Runs when a TV took the title, before the remote opens (the player stops its own picture). */
  readonly onStarted?: () => void
}

export interface CastSheet {
  /** False only when the hub ANSWERED that it has no such service; an unanswered ask still offers. */
  readonly offered: boolean
  readonly open: (request: CastRequest) => void
  readonly isOpen: boolean
  readonly sheet: React.JSX.Element
}

export function useCastSheet(options: CastSheetOptions = {}): CastSheet {
  const { replace = false, onStarted } = options
  const nav = useMediaNav()
  const targets = useCastTargets(false)
  const [request, setRequest] = useState<CastRequest | null>(null)
  const offered = castOffered(castTargetsView(targets))
  const close = useCallback((): void => setRequest(null), [])
  const toRemote = (sessionId: string): void => {
    setRequest(null)
    if (replace) nav.replace(castPath(sessionId))
    else nav.open(castPath(sessionId))
  }
  const sheet = (
    <MediaCastSheet
      request={request}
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

/** Stops the TV and opens the title on this device where the TV was. */
export function useContinueHere(): (session: CastSession) => void {
  const nav = useMediaNav()
  const actions = useCastActions()
  const notice = useMediaNotice()
  const t = useMediaT()
  return (session) => {
    const from = session.positionMs ?? 0
    void (session.state === 'ended' ? Promise.resolve(null) : actions.stop(session.sessionId))
      .then((stoppedAt) => nav.replace(playPath(session.itemId, stoppedAt ?? from)))
      .catch(() => notice({ title: t('media.cast.controlFailed') }))
  }
}

/** The name of a TV by its device, once the list answered. */
export function useCastTargetName(deviceId: number | null): string | null {
  const targets = useCastTargets(false)
  if (deviceId === null) return null
  return targets.data?.find((target) => target.deviceId === deviceId)?.name ?? null
}
