/**
 * DetailTabs — the Logs, Events and State tabs of a device. Logs are the device's own lines of the hub
 * log, by the tag every device line carries; Events is the kit's own event list for the device; State
 * is the device's state snapshot, one card per capability.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { CodeBlock, DeviceEvents, EmptyState, KeyValueCard, LogView } from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { BlockSkeleton, ReadError, ReadGate, ScreenBody } from '../../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../../shared/admin-tokens.js'
import { BAR_GLYPH } from '../../shared/glyphs.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { logLinesOf } from '../../system/logs-model.js'
import type { SystemLogLevel } from '../../system/system-schemas.js'
import { useDeviceLogPage } from './detail-api.js'
import type { StateSnapshot } from './detail-schemas.js'
import { deviceLogQueryInput } from './device-logs-model.js'
import { stateSections } from './device-state-model.js'

/** How many recent events the Events tab asks for. */
const EVENTS_LIMIT = 50
const INITIAL_LOG_LEVEL: SystemLogLevel = 'info'

/** Whether this host has the kit's device event list (it was added without a host API bump). */
export function hasDeviceEvents(): boolean {
  return typeof DeviceEvents === 'function'
}

export interface DeviceLogsTabProps {
  readonly deviceId: number
  readonly deviceType: string
}

export function DeviceLogsTab({ deviceId, deviceType }: DeviceLogsTabProps): React.JSX.Element {
  const t = useAdminT()
  const [level, setLevel] = useState<SystemLogLevel>(INITIAL_LOG_LEVEL)
  const read = useDeviceLogPage(deviceLogQueryInput(deviceId, deviceType, level), true)
  const { state } = read
  return (
    // The log view scrolls itself, so this body does not.
    <View style={styles.logs}>
      {state.status === 'pending' ? (
        <BlockSkeleton count={3} />
      ) : state.status === 'error' ? (
        <ReadError state={state} onRetry={read.reload} />
      ) : (
        <LogView
          lines={logLinesOf(state.data)}
          level={level}
          onLevelChange={setLevel}
          empty={
            <EmptyState
              icon={BAR_GLYPH.logs}
              title={t('devices.logs.emptyTitle')}
              body={t('devices.logs.emptyBody')}
            />
          }
        />
      )}
    </View>
  )
}

export function DeviceEventsTab({ deviceId }: { readonly deviceId: number }): React.JSX.Element {
  return (
    <ScreenBody>
      <DeviceEvents deviceId={deviceId} limit={EVENTS_LIMIT} />
    </ScreenBody>
  )
}

export interface DeviceStateTabProps {
  readonly snapshot: AdminRead<StateSnapshot>
}

export function DeviceStateTab({ snapshot }: DeviceStateTabProps): React.JSX.Element {
  const t = useAdminT()
  return (
    <ScreenBody>
      <ReadGate read={snapshot} label={t('devices.tabs.state')} skeletons={3}>
        {(data) => {
          const sections = stateSections(data)
          if (sections.length === 0)
            return (
              <EmptyState
                icon={BAR_GLYPH.state}
                title={t('devices.state.emptyTitle')}
                body={t('devices.state.emptyBody')}
              />
            )
          return sections.map((section) => (
            <View key={section.cap} style={styles.section}>
              <KeyValueCard
                title={section.cap}
                items={section.fields.map((field) => ({
                  key: field.key,
                  label: field.key,
                  value: field.value,
                }))}
              />
              {section.structured === null ? null : <CodeBlock code={section.structured} />}
            </View>
          ))
        }}
      </ReadGate>
    </ScreenBody>
  )
}

const styles = StyleSheet.create({
  logs: {
    flex: 1,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    gap: SPACING.md,
  },
  section: { gap: SPACING.md },
})
