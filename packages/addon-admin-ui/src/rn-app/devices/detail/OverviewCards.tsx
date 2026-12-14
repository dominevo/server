/**
 * OverviewCards — the two one-row cards of the overview: "Resync" for a device its provider can
 * re-align with the source, and the link to the device's own web interface.
 */
import React from 'react'
import { Linking } from 'react-native'
import { DataListRow, Section, useNotice } from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { useResyncDevice } from './detail-api.js'
import { parseResyncAnswer, type AdminLink } from './detail-schemas.js'

export interface ResyncCardProps {
  readonly deviceId: number
  readonly deviceName: string
  /** Called after the hub answered: children may have been rebuilt. */
  readonly onChanged: () => void
}

/** A one-shot action: the hub re-reads the device at its source and rebuilds what changed. */
export function ResyncCard({
  deviceId,
  deviceName,
  onChanged,
}: ResyncCardProps): React.JSX.Element {
  const t = useAdminT()
  const notice = useNotice()
  const resync = useResyncDevice()

  const onPress = async (): Promise<void> => {
    try {
      const answer = parseResyncAnswer(await resync.mutateAsync({ camDeviceId: deviceId }))
      notice({
        title:
          answer !== null && answer.changed
            ? t('devices.resync.changed', { count: answer.rebuiltChildren })
            : t('devices.resync.unchanged'),
      })
    } catch (err) {
      notice({
        title: t('devices.resync.failed', { device: deviceName }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
    onChanged()
  }

  return (
    <Section>
      <DataListRow
        title={t('devices.resync.action')}
        subtitle={t('devices.resync.help')}
        thumbnail={{ glyph: 'refresh-cw' }}
        onPress={resync.isPending ? undefined : () => void onPress()}
      />
    </Section>
  )
}

export interface WebInterfaceCardProps {
  readonly link: AdminRead<AdminLink>
  readonly deviceOnline: boolean
}

/**
 * Drawn only for a link the hub answered. A link to the device itself is not offered while the
 * device is offline: it would open a page that cannot load.
 */
export function WebInterfaceCard({
  link,
  deviceOnline,
}: WebInterfaceCardProps): React.JSX.Element | null {
  const t = useAdminT()
  const notice = useNotice()
  const target = known(link.state)
  if (target === null) return null
  if (target.target === 'device' && !deviceOnline) return null

  const open = async (): Promise<void> => {
    try {
      await Linking.openURL(target.url)
    } catch (err) {
      notice({
        title: t('devices.web.failed'),
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return (
    <Section title={t('devices.web.title')}>
      <DataListRow
        title={target.label}
        subtitle={target.host ?? undefined}
        thumbnail={{ glyph: 'external-link' }}
        onPress={() => void open()}
      />
    </Section>
  )
}
