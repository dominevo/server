/**
 * DevicesTab — every device of the CCU with its health; search and a health filter; a tap opens the
 * device sheet (identity, live values, button events, links, faults, rename, delete).
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { z } from 'zod'
import type { CcuDevicesResultSchema } from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { textOrDash } from '../ui/format.js'
import { deviceIssue } from '../ui/ccu-health.js'
import type { DeviceIssue } from '../ui/ccu-health.js'
import { filterDevices, issueCounts } from './ccu-model.js'
import {
  Block,
  BlockSkeleton,
  CardRow,
  Chip,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SearchField,
  type Tone,
} from './CcuUi.js'
import { DeviceSheet, type ProgramsRead } from './DeviceSheet.js'
import { CcuDeviceTable, HAS_DATA_LIST, ISSUE_LABEL } from './DeviceTable.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

export interface DevicesTabProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly devices: {
    readonly data: z.infer<typeof CcuDevicesResultSchema> | undefined
    readonly error: string | null
    readonly reload: () => void
  }
  readonly programs: ProgramsRead
  /** The device sheet that is open (an address), lifted so the Overview can open one. */
  readonly openAddress: string | null
  readonly onOpen: (address: string | null) => void
}

const ISSUE_TONE: Readonly<Record<keyof typeof ISSUE_LABEL, Tone>> = {
  unreach: 'danger',
  sabotage: 'danger',
  lowBattery: 'warning',
  configPending: 'info',
  ok: 'success',
}

export function DevicesTab({
  trpc,
  integrationId,
  devices,
  programs,
  openAddress,
  onOpen,
}: DevicesTabProps): React.JSX.Element {
  const t = useCcuT()
  const [search, setSearch] = useState('')
  const [issue, setIssue] = useState<DeviceIssue | null>(null)
  const rows = devices.data?.devices
  const shown = useMemo(
    () => (rows === undefined ? [] : filterDevices(rows, { search, issue })),
    [rows, search, issue],
  )
  const counts = useMemo(() => (rows === undefined ? null : issueCounts(rows)), [rows])
  const open = rows?.find((row) => row.address === openAddress)

  const sheet =
    open === undefined ? null : (
      <DeviceSheet
        trpc={trpc}
        integrationId={integrationId}
        device={open}
        programs={programs}
        onClose={() => onOpen(null)}
        onChanged={devices.reload}
      />
    )
  if (devices.error !== null) {
    return (
      <ReadWarning
        title={t('devices.loadFailed')}
        message={devices.error}
        onRetry={devices.reload}
      />
    )
  }
  if (rows === undefined) return <BlockSkeleton />
  // The viewer's DataList scrolls on its own and owns search, filters and sort; the root gives it the page.
  if (HAS_DATA_LIST) {
    return (
      <View style={styles.list}>
        <CcuDeviceTable rows={rows} onOpen={onOpen} />
        {sheet}
      </View>
    )
  }
  return (
    <View style={styles.stack}>
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t('devices.searchPlaceholder')}
      />
      <View style={styles.chips}>
        <Chip label={t('app.all')} selected={issue === null} onPress={() => setIssue(null)} />
        {(counts ?? []).map((entry) => (
          <Chip
            key={entry.issue}
            label={`${t(ISSUE_LABEL[entry.issue])} ${entry.count}`}
            selected={issue === entry.issue}
            onPress={() => setIssue(issue === entry.issue ? null : entry.issue)}
          />
        ))}
      </View>
      <Block title={t('app.devicesCount', { count: shown.length })}>
        {shown.length === 0 ? (
          <CardRow first>
            <Muted text={rows.length === 0 ? t('devices.none') : t('devices.noMatch')} />
          </CardRow>
        ) : (
          shown.map((device, index) => {
            const kind = deviceIssue(device)
            return (
              <CardRow
                key={device.address}
                first={index === 0}
                onPress={() => onOpen(device.address)}
                accessibilityLabel={device.name ?? device.address}
              >
                <Primary text={device.name ?? device.address} />
                <Muted text={`${device.type} · ${textOrDash(device.rooms.join(', '))}`} />
                <Pill label={t(ISSUE_LABEL[kind])} tone={ISSUE_TONE[kind]} />
                {device.inbox === true ? (
                  <Pill label={t('pairing.inboxBadge')} tone="info" />
                ) : null}
              </CardRow>
            )
          })
        )}
      </Block>
      {sheet}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  list: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
