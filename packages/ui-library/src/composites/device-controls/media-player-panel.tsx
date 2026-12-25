import { CommandSlider } from '../command-slider'
import { Select } from '../../primitives/select'
import { useUiText, type UiTextFn } from '../../contexts/ui-text'
import type { ReactNode } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { Button } from '../../primitives/button'
import { unknownStateLabel } from '../device-card/shell/unknown-state'
import { useControlState, useKeyedCommand } from './use-unknown-state'
import { useDeviceCapability } from '../../hooks/use-device-capability.js'
import { useDeviceCommand } from '../../hooks/use-device-command.js'
import { DeviceFeature, deriveMediaPlayerView } from '@dominevo/types'
import { cn } from '../../lib/cn.js'
import type { ControlPanelProps } from './types.js'
import type { MediaPlayerState, MediaPlayerRepeat } from '@dominevo/types'

/**
 * Exhaustive colour map — one entry per MediaPlayerState.
 * Build fails if a state is added and not reflected here.
 */
export const STATE_COLOR: Record<MediaPlayerState, string> = {
  playing: 'border-success/50 bg-success/10',
  paused: 'border-warning/50 bg-warning/10',
  buffering: 'border-info/50 bg-info/10',
  on: 'border-foreground-subtle/40 bg-surface-hover',
  idle: 'border-foreground-subtle/40 bg-surface-hover',
  off: 'border-border bg-surface',
  standby: 'border-border bg-surface',
} satisfies Record<MediaPlayerState, string>

/** Dot indicator colour (small circle) per state. */
const STATE_DOT_COLOR: Record<MediaPlayerState, string> = {
  playing: 'bg-success',
  paused: 'bg-warning',
  buffering: 'bg-info',
  on: 'bg-foreground-subtle',
  idle: 'bg-foreground-subtle',
  off: 'bg-border',
  standby: 'bg-border',
} satisfies Record<MediaPlayerState, string>

/** Exhaustive tuple of valid repeat values — single source of truth. */
const REPEAT_VALUES = ['off', 'all', 'one'] as const satisfies readonly MediaPlayerRepeat[]

function isRepeat(v: string): v is MediaPlayerRepeat {
  return (REPEAT_VALUES as readonly string[]).includes(v)
}

/** Repeat mode display labels. */
function repeatLabel(t: UiTextFn, repeat: MediaPlayerRepeat): string {
  switch (repeat) {
    case 'off':
      return t('uiLibrary.mediaPlayerPanel.repeatOff', 'Off')
    case 'all':
      return t('uiLibrary.mediaPlayerPanel.repeatAll', 'All')
    case 'one':
      return t('uiLibrary.mediaPlayerPanel.repeatOne', 'One')
  }
}

/** Which states map to play() vs pause() on the toggle button. */
function toggleAction(state: MediaPlayerState): 'play' | 'pause' {
  if (state === 'playing' || state === 'buffering') return 'pause'
  return 'play'
}

export function MediaPlayerPanel({
  trpc,
  deviceId,
  features,
  layout,
}: ControlPanelProps): ReactNode {
  const t = useUiText()
  const { cap, slice, available, online } = useDeviceCapability({
    trpc,
    deviceId,
    cap: (d) => d.mediaPlayer,
    slice: (d) => d.state.mediaPlayer,
  })

  const display = slice
  const runCommand = useDeviceCommand()
  const keyed = useKeyedCommand()

  const stateKind = useControlState(deviceId, cap !== undefined, display !== undefined)
  if (display === undefined) {
    if (stateKind !== 'unknown' || cap === undefined) return null
    // No state read: only absolute commands (Play, Pause, Previous, Next); the toggle,
    // the mute and the volume would each need a value that was never read (planning#1465).
    const off = !online
    // Previous / Next are declared on the device (its features), which needs no state. A device
    // that declares no media feature at all keeps both: the hub refuses a command it cannot
    // run and that refusal reaches the operator as the readable alert.
    const declaresTransport = features?.some((f) => f.startsWith('media-player-')) === true
    const offersPrevious =
      !declaresTransport || features?.includes(DeviceFeature.MediaPlayerPrevious) === true
    const offersNext =
      !declaresTransport || features?.includes(DeviceFeature.MediaPlayerNext) === true
    const send =
      (key: string, fn: (input: Record<string, never>) => Promise<unknown>) =>
      (e: { stopPropagation(): void }) => {
        e.stopPropagation()
        if (!off) keyed.send(key, () => fn({}))
      }
    return (
      <div
        data-testid="media-player-unknown"
        title={unknownStateLabel(t)}
        className={cn(
          'inline-flex items-center gap-1 rounded border border-border px-2 py-1',
          layout === 'full' && 'flex-col items-stretch gap-3',
        )}
      >
        <span data-row-fold="phone" className="hidden text-xs text-foreground-muted sm:inline">
          {unknownStateLabel(t)}
        </span>
        <div className="inline-flex items-center gap-1">
          {offersPrevious && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={off}
              data-testid="media-player-previous"
              aria-label={t('uiLibrary.mediaPlayerPanel.previous', 'Previous')}
              onClick={send('previous', cap.previous)}
            >
              <SkipBack className="h-3 w-3" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={off}
            data-testid="media-player-play"
            aria-label={t('uiLibrary.mediaPlayerPanel.play', 'Play')}
            onClick={send('play', cap.play)}
          >
            <Play className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={off}
            data-testid="media-player-pause"
            aria-label={t('uiLibrary.mediaPlayerPanel.pause', 'Pause')}
            onClick={send('pause', cap.pause)}
          >
            <Pause className="h-3 w-3" />
          </Button>
          {offersNext && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={off}
              data-testid="media-player-next"
              aria-label={t('uiLibrary.mediaPlayerPanel.next', 'Next')}
              onClick={send('next', cap.next)}
            >
              <SkipForward className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    )
  }
  const declared = deriveMediaPlayerView(display, features, {})

  const busy = !available
  const action = toggleAction(display.state)

  return (
    <div
      data-state={display.state}
      className={cn(
        'inline-flex items-center gap-2 rounded border px-2 py-1 transition-colors',
        STATE_COLOR[display.state],
        layout === 'full' && 'flex-col items-stretch gap-3',
      )}
    >
      {/* ── State indicator + primary toggle ──────────────────────────── */}
      <div className="inline-flex items-center gap-2">
        {/* State dot indicator */}
        <span
          role="status"
          aria-label={display.state}
          className={cn(
            'inline-block h-2 w-2 rounded-full flex-shrink-0',
            STATE_DOT_COLOR[display.state],
          )}
        />

        {/* Play/Pause toggle */}
        <button // ui-check-ok: compact inline control; no library size at this density
          type="button"
          aria-label={
            action === 'play'
              ? t('uiLibrary.mediaPlayerPanel.play', 'Play')
              : t('uiLibrary.mediaPlayerPanel.pause', 'Pause')
          }
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            if (busy) return
            if (action === 'play') {
              runCommand(() => cap?.play({}))
            } else {
              runCommand(() => cap?.pause({}))
            }
          }}
          className={cn(
            'inline-flex h-5 w-5 items-center justify-center rounded text-foreground-subtle hover:text-foreground hover:bg-surface-hover transition-colors text-xs',
            busy && 'opacity-40 cursor-not-allowed',
          )}
        >
          {action === 'play' ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
        </button>
      </div>

      {/* ── Full-layout extras ──────────────────────────────────────────── */}
      {layout === 'full' && (
        <>
          {/* Transport controls: previous / next */}
          <div className="inline-flex items-center gap-1">
            <button // ui-check-ok: compact inline control; no library size at this density
              type="button"
              aria-label={t('uiLibrary.mediaPlayerPanel.previous', 'Previous')}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                if (!busy) void cap?.previous({})
              }}
              className={cn(
                'inline-flex h-5 w-5 items-center justify-center rounded text-foreground-subtle hover:text-foreground hover:bg-surface-hover transition-colors text-xs',
                busy && 'opacity-40 cursor-not-allowed',
              )}
            >
              ⏮
            </button>
            <button // ui-check-ok: compact inline control; no library size at this density
              type="button"
              aria-label={t('uiLibrary.mediaPlayerPanel.next', 'Next')}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                if (!busy) void cap?.next({})
              }}
              className={cn(
                'inline-flex h-5 w-5 items-center justify-center rounded text-foreground-subtle hover:text-foreground hover:bg-surface-hover transition-colors text-xs',
                busy && 'opacity-40 cursor-not-allowed',
              )}
            >
              ⏭
            </button>
          </div>

          {/* Volume slider */}
          {(declared.volume === 'slider' || display.volumeLevel !== null) && (
            <label className="flex items-center gap-2 text-xs text-foreground-subtle">
              <span>{t('uiLibrary.mediaPlayerPanel.vol', 'Vol')}</span>
              <CommandSlider
                aria-label={t('uiLibrary.mediaPlayerPanel.volume', 'Volume')}
                min={0}
                max={100}
                step={1}
                value={display.volumeLevel ?? 0}
                disabled={busy}
                onCommit={(volumeLevel) => {
                  if (!busy) runCommand(() => cap?.setVolume({ volumeLevel }))
                }}
                valueLabel={(shown) => (
                  <span className="tabular-nums w-8 text-right">
                    {display.volumeLevel === null && shown === 0 ? '—' : `${shown}%`}
                  </span>
                )}
              />
            </label>
          )}

          {/* Mute toggle */}
          {(declared.mute || display.isMuted !== null) && (
            <button // ui-check-ok: compact inline control; no library size at this density
              type="button"
              aria-label={
                display.isMuted
                  ? t('uiLibrary.mediaPlayerPanel.unmute', 'Unmute')
                  : t('uiLibrary.mediaPlayerPanel.mute', 'Mute')
              }
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                if (!busy) {
                  const muted = display.isMuted === null ? true : !display.isMuted
                  runCommand(() => cap?.setMute({ muted }))
                }
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors',
                display.isMuted
                  ? 'bg-warning-fill text-warning-on'
                  : 'text-foreground-subtle hover:text-foreground hover:bg-surface-hover',
                busy && 'opacity-40 cursor-not-allowed',
              )}
            >
              {display.isMuted ? '🔇' : '🔊'}
            </button>
          )}

          {/* Source select */}
          {display.availableSources.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-foreground-subtle">
              <span>{t('uiLibrary.mediaPlayerPanel.source', 'Source')}</span>
              <Select // ui-check-ok: compact inline control; no library size at this density
                aria-label={t('uiLibrary.mediaPlayerPanel.source', 'Source')}
                value={display.source}
                disabled={busy}
                onChange={(e) => {
                  const source = e.target.value
                  if (!busy && source) {
                    runCommand(() => cap?.selectSource({ source }))
                  }
                }}
                className="rounded border border-border bg-surface px-1 py-0.5"
              >
                <option value="" disabled>
                  —
                </option>
                {display.availableSources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </label>
          )}

          {/* Shuffle toggle */}
          {display.shuffle !== null && (
            <button // ui-check-ok: compact inline control; no library size at this density
              type="button"
              aria-label={t('uiLibrary.mediaPlayerPanel.shuffle', 'Shuffle')}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                if (!busy && display.shuffle !== null) {
                  const shuffle = !display.shuffle
                  runCommand(() => cap?.setShuffle({ shuffle }))
                }
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors',
                display.shuffle
                  ? 'bg-success-fill text-success-on'
                  : 'text-foreground-subtle hover:text-foreground hover:bg-surface-hover',
                busy && 'opacity-40 cursor-not-allowed',
              )}
            >
              ⇌ {t('uiLibrary.mediaPlayerPanel.shuffle', 'Shuffle')}
            </button>
          )}

          {/* Repeat mode selector */}
          {display.repeat !== null && (
            <label className="flex items-center gap-2 text-xs text-foreground-subtle">
              <span>{t('uiLibrary.mediaPlayerPanel.repeat', 'Repeat')}</span>
              <Select // ui-check-ok: compact inline control; no library size at this density
                aria-label={t('uiLibrary.mediaPlayerPanel.repeat', 'Repeat')}
                value={display.repeat}
                disabled={busy}
                onChange={(e) => {
                  const v = e.target.value
                  if (!busy && isRepeat(v)) {
                    runCommand(() => cap?.setRepeat({ repeat: v }))
                  }
                }}
                className="rounded border border-border bg-surface px-1 py-0.5"
              >
                {REPEAT_VALUES.map((r) => (
                  <option key={r} value={r}>
                    {repeatLabel(t, r)}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </>
      )}
    </div>
  )
}
