/**
 * An event's clip, played in a modal on a WebRTC session of its own.
 *
 * The clip plays exactly the way the viewer plays one: `playClip` over the
 * `dominevo-control` channel of a hero `StreamPanel`, so the player is the
 * limited-to-the-clip view the broker serves and stops at the clip's last
 * frame. The panel is the same `StreamPanelContent` the device page uses, in
 * its own `RecordedPlaybackProvider` — nothing here opens a new tab or a
 * second kind of player.
 *
 * The session starts when the dialog opens (`useRecordedCommand` holds the
 * command, asks the panel to start, and sends it when the channel opens); a
 * session that cannot open says why inside the dialog.
 */
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DeviceContextProvider,
  ErrorBox,
  PlayerOverlaysProvider,
  RecordedPlaybackProvider,
  useRecordedCommand,
} from '@dominevo/ui-library'
import { type ReactElement, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StreamPanelContent } from '../device/PanelContent'

export interface ClipPlayerDialogProps {
  readonly deviceId: number
  readonly clipId: string
  /** The `addonId` of the source row the clip was listed from. */
  readonly provider: string
  readonly title: string
  readonly onClose: () => void
}

/** Sends `playClip` once the dialog's own player session is up. */
function ClipDriver({
  deviceId,
  clipId,
  provider,
}: Pick<ClipPlayerDialogProps, 'deviceId' | 'clipId' | 'provider'>): ReactElement | null {
  const command = useRecordedCommand(deviceId)
  const submitRef = useRef(command.submit)
  submitRef.current = command.submit
  useEffect(() => {
    submitRef.current([{ t: 'playClip', deviceId, clipId, provider, offsetMs: 0 }])
  }, [deviceId, clipId, provider])
  const reason = command.failure ?? command.playbackError
  return reason === null ? null : <ErrorBox variant="warning" message={reason} />
}

export function ClipPlayerDialog({
  deviceId,
  clipId,
  provider,
  title,
  onClose,
}: ClipPlayerDialogProps): ReactElement {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        width="xl"
        placement="sheet-on-mobile"
        scroll="body"
        aria-label={t('detectionIntelligence.clipPlayer.label', 'Event clip')}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-2">
          <DeviceContextProvider deviceId={deviceId}>
            <RecordedPlaybackProvider>
              <PlayerOverlaysProvider>
                <div className="aspect-video overflow-hidden rounded-lg border border-border bg-background">
                  <StreamPanelContent deviceId={deviceId} />
                </div>
                <ClipDriver deviceId={deviceId} clipId={clipId} provider={provider} />
              </PlayerOverlaysProvider>
            </RecordedPlaybackProvider>
          </DeviceContextProvider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
