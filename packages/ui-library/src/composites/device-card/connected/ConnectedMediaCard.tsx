import { DeviceFeature } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { MediaPlayerCard } from '../scenes/media/MediaPlayerCard'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import {
  mediaArtworkOf,
  mediaPhaseOf,
  mediaSeekOf,
  mediaSubtitleOf,
  mediaTransportOf,
  mediaVolumeOf,
} from './media-model'
import { sinceText } from './since-text'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { presentCommand, reportedCall, reportedCommand } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

/**
 * The media card of a real `media-player`: every control is drawn only when
 * the device declares it (its `DeviceFeature` flags); the remote overlay is
 * the device's own `remote` keys.
 */
export function ConnectedMediaCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(
    dev?.mediaPlayer === undefined ? undefined : dev.state.mediaPlayer,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.mediaPlayer
  useAgeTick(display?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const report = { fail: card.fail, succeed: card.succeed }
  const send = reportedCommand(runCommand, report)
  const call = reportedCall(report)
  const features = card.features
  const declares = (f: DeviceFeature): boolean => features.includes(f)
  const phase = display === undefined ? 'unknown' : mediaPhaseOf(display)
  const volume = mediaVolumeOf(display, features, {
    absolute: card.implements('media-player', 'setVolume'),
  })
  const command = <I, R>(
    fn: ((input: I) => PromiseLike<R>) | undefined,
    method: string,
  ): ((input: I) => Promise<R>) => presentCommand(fn, 'media-player', method)
  const stepVolume = (up: boolean): void => {
    void call(() =>
      up
        ? command(cap.volumeUp, 'volumeUp')({ steps: 1 })
        : command(cap.volumeDown, 'volumeDown')({ steps: 1 }),
    )
  }
  const shuffleOn =
    display !== undefined && declares(DeviceFeature.MediaPlayerShuffle) ? display.shuffle : null
  const repeatOn =
    display !== undefined && declares(DeviceFeature.MediaPlayerRepeat) ? display.repeat : null
  const media = display?.currentMedia ?? null
  const on = phase !== 'off'
  const sourceName = display?.source ?? ''
  return (
    <MediaPlayerCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        phase,
        since:
          display === undefined
            ? null
            : on
              ? sourceName.length > 0
                ? (sourceName.split(' · ')[0] ?? null)
                : null
              : (sinceText(display.lastChangedAt, Date.now(), t) ?? null),
        artwork: display === undefined ? 'blank' : mediaArtworkOf(display),
        imageUrl: media?.imageUrl ?? null,
        artCaption: sourceName.length > 0 ? (sourceName.split(' · ')[0] ?? null) : null,
        title: media?.title ?? null,
        subtitle: display === undefined ? null : mediaSubtitleOf(display),
        power: declares(DeviceFeature.MediaPlayerPower)
          ? { on: display === undefined ? null : on }
          : null,
        volume,
        source: sourceName.length > 0 ? sourceName : null,
        sources:
          display !== undefined && declares(DeviceFeature.MediaPlayerSelectSource)
            ? display.availableSources
            : [],
        seek: display === undefined ? null : mediaSeekOf(display, features),
        transport: mediaTransportOf(display, features),
        playback:
          shuffleOn === null && repeatOn === null ? null : { shuffle: shuffleOn, repeat: repeatOn },
      }}
      actions={{
        ...card.actions,
        onPower: (next) =>
          send(() =>
            next ? command(cap.turnOn, 'turnOn')({}) : command(cap.turnOff, 'turnOff')({}),
          ),
        onVolumeUp: () => stepVolume(true),
        onVolumeDown: () => stepVolume(false),
        onVolume: (volumeLevel) => send(() => command(cap.setVolume, 'setVolume')({ volumeLevel })),
        onMute: (muted) =>
          volume?.muteReadback === true
            ? send(() => command(cap.setMute, 'setMute')({ muted }))
            : void call(() => command(cap.setMute, 'setMute')({ muted })),
        onSource: (source) => send(() => command(cap.selectSource, 'selectSource')({ source })),
        onSeek: (sec) => {
          const position = Math.round(sec * 1000)
          send(() => command(cap.seek, 'seek')({ position }))
        },
        onPlay: () => send(() => cap.play({})),
        onPause: () => send(() => cap.pause({})),
        onStop: () => void call(() => command(cap.stop, 'stop')({})),
        onNext: () => void call(() => command(cap.next, 'next')({})),
        onPrevious: () => void call(() => command(cap.previous, 'previous')({})),
        onShuffle: (on) => send(() => command(cap.setShuffle, 'setShuffle')({ shuffle: on })),
        onRepeat: (repeat) => send(() => command(cap.setRepeat, 'setRepeat')({ repeat })),
      }}
    />
  )
}
