/**
 * StreamNetworkStats — how each of a camera's streams is arriving: the bitrate observed now (with the
 * short history this screen has seen), the nominal and peak bitrate, and the packet loss. The read is
 * asked again on an interval; a camera with no measured stream draws nothing.
 */
import React, { useEffect, useState } from 'react'
import { Section, Sparkline, StatTile } from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { Note, TileRow, TileSlot } from '../../shared/AdminUi.js'
import { STAT_GLYPH } from '../../shared/glyphs.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import type { StreamStats } from './detail-schemas.js'
import {
  appendSamples,
  bitrateQuantity,
  packetLossIsWarning,
  type SampleHistory,
} from './device-stats-model.js'

const NO_HISTORY: SampleHistory = {}

function BitrateTile({
  label,
  kbps,
  icon,
  children,
}: {
  readonly label: string
  readonly kbps: number | null
  readonly icon: string
  readonly children?: React.ReactNode
}): React.JSX.Element {
  const quantity = bitrateQuantity(kbps)
  return (
    <TileSlot>
      <StatTile label={label} value={quantity?.value} unit={quantity?.unit} icon={icon}>
        {children}
      </StatTile>
    </TileSlot>
  )
}

export interface StreamNetworkStatsProps {
  readonly stats: AdminRead<readonly StreamStats[]>
}

export function StreamNetworkStats({ stats }: StreamNetworkStatsProps): React.JSX.Element | null {
  const t = useAdminT()
  const streams = known(stats.state)
  const [history, setHistory] = useState<SampleHistory>(NO_HISTORY)
  useEffect(() => {
    if (streams !== null) setHistory((previous) => appendSamples(previous, streams))
  }, [streams])

  if (streams === null || streams.length === 0) return null
  return (
    <>
      {streams.map((stream) => (
        <Section
          key={stream.streamId}
          title={t('devices.network.title', { stream: stream.streamId })}
          bare
        >
          <TileRow>
            <BitrateTile
              label={t('devices.network.observed')}
              kbps={stream.observedBitrateKbps}
              icon={STAT_GLYPH.bitrate}
            >
              <Sparkline
                samples={history[stream.streamId] ?? []}
                label={t('devices.network.trend', { stream: stream.streamId })}
              />
            </BitrateTile>
            <BitrateTile
              label={t('devices.network.nominal')}
              kbps={stream.nominalBitrateKbps}
              icon={STAT_GLYPH.nominalBitrate}
            />
            <BitrateTile
              label={t('devices.network.peak')}
              kbps={stream.peakBitrateKbps}
              icon={STAT_GLYPH.peakBitrate}
            />
            <TileSlot>
              <StatTile
                label={t('devices.network.packetLoss')}
                icon={STAT_GLYPH.packetLoss}
                value={stream.packetLossPercent}
                unit="%"
                format={{ decimals: 1 }}
              />
            </TileSlot>
          </TileRow>
          {packetLossIsWarning(stream.packetLossPercent) ? (
            <Note tone="warning">{t('devices.network.packetLossHigh')}</Note>
          ) : null}
        </Section>
      ))}
    </>
  )
}
