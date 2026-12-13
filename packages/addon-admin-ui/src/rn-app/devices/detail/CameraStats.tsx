/**
 * CameraStats — a camera's live figures as stat tiles. The hero stands where the web page has the
 * player: what the pipeline is doing now (phase, frame rate, inference time, audio level). The quick
 * stats are the same read's slower facts (mode, target rate, queue, drops). Both come from the node
 * that runs the camera's pipeline, asked again on an interval; nothing is drawn until it answers.
 */
import React from 'react'
import { Section, StatTile } from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { TileRow, TileSlot } from '../../shared/AdminUi.js'
import { STAT_GLYPH } from '../../shared/glyphs.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { useAudioLevel, useCameraMetrics, usePipelineAssignment } from './detail-api.js'
import type { AudioLevel, CameraMetrics } from './detail-schemas.js'
import { metricsInput, routingNodeId } from './device-stats-model.js'

export interface CameraLive {
  readonly metrics: AdminRead<CameraMetrics>
  readonly audio: AdminRead<AudioLevel>
  readonly reload: () => void
}

/** The camera's live reads; none is sent for a device that is not a camera. */
export function useCameraLive(deviceId: number, isCamera: boolean): CameraLive {
  const assignment = usePipelineAssignment(deviceId, isCamera)
  // The metrics wait for the assignment to settle: they are asked of the node it names.
  const settled = assignment.state.status !== 'pending'
  const nodeId = routingNodeId(known(assignment.state))
  const metrics = useCameraMetrics(metricsInput(deviceId, nodeId), isCamera && settled)
  const audio = useAudioLevel(deviceId, isCamera)
  const reload = (): void => {
    assignment.reload()
    metrics.reload()
    audio.reload()
  }
  return { metrics, audio, reload }
}

export function CameraHero({ live }: { readonly live: CameraLive }): React.JSX.Element | null {
  const t = useAdminT()
  const metrics = known(live.metrics.state)
  const audio = known(live.audio.state)
  if (metrics === null && audio === null) return null
  const phase = metrics?.phase ?? null
  return (
    <TileRow>
      <TileSlot>
        <StatTile
          label={t('devices.stats.phase')}
          icon={STAT_GLYPH.phase}
          value={phase === null ? null : t(`devices.stats.phase.${phase}`, { defaultValue: phase })}
        />
      </TileSlot>
      <TileSlot>
        <StatTile
          label={t('devices.stats.fps')}
          icon={STAT_GLYPH.fps}
          value={metrics?.actualFps}
          unit="fps"
          format={{ decimals: 1 }}
        />
      </TileSlot>
      <TileSlot>
        <StatTile
          label={t('devices.stats.inference')}
          icon={STAT_GLYPH.inference}
          value={metrics?.avgInferenceTimeMs}
          unit="ms"
          format={{ decimals: 0 }}
        />
      </TileSlot>
      <TileSlot>
        <StatTile
          label={t('devices.stats.audio')}
          icon={STAT_GLYPH.audio}
          value={audio?.dbfs}
          unit="dBFS"
          format={{ decimals: 1 }}
        />
      </TileSlot>
    </TileRow>
  )
}

export function CameraQuickStats({
  live,
}: {
  readonly live: CameraLive
}): React.JSX.Element | null {
  const t = useAdminT()
  const metrics = known(live.metrics.state)
  if (metrics === null) return null
  return (
    <Section title={t('devices.stats.title')} bare>
      <TileRow>
        <TileSlot>
          <StatTile
            label={t('devices.stats.mode')}
            value={metrics.detectionMode}
            icon={STAT_GLYPH.mode}
          />
        </TileSlot>
        <TileSlot>
          <StatTile
            label={t('devices.stats.targetFps')}
            value={metrics.configuredFps}
            unit="fps"
            icon={STAT_GLYPH.targetFps}
          />
        </TileSlot>
        <TileSlot>
          <StatTile
            label={t('devices.stats.queue')}
            value={metrics.queueDepth}
            icon={STAT_GLYPH.queue}
          />
        </TileSlot>
        <TileSlot>
          <StatTile
            label={t('devices.stats.dropped')}
            value={metrics.droppedFrames}
            icon={STAT_GLYPH.dropped}
          />
        </TileSlot>
      </TileRow>
    </Section>
  )
}
