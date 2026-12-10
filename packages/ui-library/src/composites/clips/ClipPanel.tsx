/**
 * The selected clip — what it is, how it plays, and how it is saved.
 *
 * **No second player, no second transport.** A clip plays on the hero player's
 * WebRTC session exactly like the viewer does: `playClip` over the
 * `dominevo-control` channel (recorder and vendor clips alike), and the broker
 * stops at the clip's last frame. A stopped player is started and the command
 * is held until the channel opens (`useRecordedCommand`); a session that
 * cannot open says why, here, in words.
 *
 * **`provider` travels.** It is the `addonId` of the source row the clip was
 * listed from — nobody downstream can work it out (D549). A clip whose source
 * named no provider is refused here by name, never guessed.
 *
 * **`getClipPlayback` is the DOWNLOAD and the `served` notice, not playback.**
 * A clip that holds only one twin answers with the one it has, and the
 * surface SAYS so — a missing main twin must never be served silently as if it
 * were the asked-for quality (D549 decision 15). Both ids are already on the
 * row, so changing quality re-asks the hub and never re-searches the camera.
 *
 * **Nothing is appended to the URL.** The route is `access:'viewer'`
 * and the session cookie authenticates it (D549 decision 22); the same URL is
 * the download.
 */

import type { CamProfile, Clip } from '@dominevo/types'
import { Download } from 'lucide-react'
import { type JSX, useEffect, useRef } from 'react'
import { UiTrans, useUiText } from '../../contexts/ui-text.js'
import { useVideoclipsGetClipPlayback } from '../../generated/system-hooks.js'
import { useRecordedCommand } from '../../hooks/use-recorded-command'
import { formatLocaleDateTime } from '../../lib/format-locale'
import { hubPath } from '../../lib/hub-mount.js'
import { Button } from '../../primitives/button.js'
import { Card } from '../../primitives/card.js'
import { Skeleton } from '../../primitives/skeleton.js'
import { ErrorBox } from '../error-box.js'

const PROFILES: readonly CamProfile[] = ['low', 'mid', 'high']

export interface ClipPanelProps {
  readonly deviceId: number
  readonly clip: Clip
  readonly profile: CamProfile
  /** The `addonId` of the source row this clip was listed from. */
  readonly provider: string | undefined
  readonly onProfileChange: (profile: CamProfile) => void
}

export function ClipPanel({
  deviceId,
  clip,
  profile,
  provider,
  onProfileChange,
}: ClipPanelProps): JSX.Element {
  const t = useUiText()
  const recordedCommand = useRecordedCommand(deviceId)
  const submitRef = useRef(recordedCommand.submit)
  submitRef.current = recordedCommand.submit
  const playback = useVideoclipsGetClipPlayback({ deviceId, clipId: clip.id, profile })
  const data = playback.data
  const label = `${formatLocaleDateTime(clip.timeRange.startMs)} · ${clip.source}`

  // Selecting a clip (or another quality twin) plays it on the session. Keyed
  // on the clip, never on the submit handle, so a re-render cannot restart it.
  useEffect(() => {
    if (provider === undefined) {
      console.warn('[recorded-playback] clip not played: its source named no provider', {
        tags: { deviceId },
        meta: { clipId: clip.id },
      })
      return
    }
    submitRef.current([
      {
        t: 'playClip',
        deviceId,
        clipId: clip.id,
        provider,
        offsetMs: 0,
        profile,
      },
    ])
  }, [deviceId, clip.id, provider, profile])

  return (
    <Card className="space-y-2 text-sm">
      <div className="font-medium text-foreground">{label}</div>
      <div className="flex items-center gap-1">
        <span className="mr-1 text-caption uppercase tracking-wide text-foreground-subtle">
          {t('uiLibrary.clipPanel.quality', 'Quality')}
        </span>
        {PROFILES.map((option) => (
          <Button
            key={option}
            variant={option === profile ? 'primary' : 'secondary'}
            aria-pressed={option === profile}
            onClick={() => onProfileChange(option)}
          >
            {option}
          </Button>
        ))}
      </div>
      {provider === undefined ? (
        <ErrorBox
          variant="warning"
          message={t(
            'uiLibrary.clipPanel.noProvider',
            "This clip's source did not say which provider holds it, so it cannot be played.",
          )}
        />
      ) : recordedCommand.failure !== null ? (
        <ErrorBox variant="warning" message={recordedCommand.failure} />
      ) : recordedCommand.playbackError !== null ? (
        <ErrorBox variant="warning" message={recordedCommand.playbackError} />
      ) : null}
      {playback.status === 'pending' ? (
        <div className="space-y-1">
          <div role="status" className="text-xs text-foreground-subtle">
            {t(
              'uiLibrary.clipPanel.preparing',
              'Preparing the clip — the file is fetched and muxed once…',
            )}
          </div>
          <Skeleton className="h-4 w-48" />
        </div>
      ) : playback.status === 'error' ? (
        <ErrorBox
          title={t('uiLibrary.clipPanel.prepareFailed', 'This clip could not be prepared')}
          message={
            playback.error?.message ?? t('uiLibrary.clipPanel.noReasonGiven', 'no reason given')
          }
        />
      ) : data === undefined ? null : (
        <div className="space-y-2">
          {data.served === undefined || data.served === profile ? null : (
            <ErrorBox
              variant="warning"
              message={
                <UiTrans
                  uiKey="uiLibrary.clipPanel.servedFallback"
                  fallback="Served the <0>{{served}}</0> stream — this clip has no {{profile}} twin."
                  components={[<strong key="served" />]}
                  values={{ served: data.served, profile }}
                />
              }
            />
          )}
          <a
            href={hubPath(data.playbackUrl)}
            download
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-text hover:underline"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {t('uiLibrary.clipPanel.download', 'Download this clip')}
          </a>
        </div>
      )}
    </Card>
  )
}
