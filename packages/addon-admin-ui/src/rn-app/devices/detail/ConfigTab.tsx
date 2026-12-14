/**
 * ConfigTab — a device's settings, as the web device page's Config tab has them: every provider's
 * contribution in one form, a row per section, each opened as a sheet with a local draft, one Save
 * and Cancel. A Save sends every edit of the sheet in one batch; a provider that refuses its part
 * is named, and the sheet stays open with what was typed. Settings a sheet cannot draw are counted
 * under the rows, never silently dropped.
 */
import React, { useMemo, useState } from 'react'
import { EmptyState, Section, useKitIsAdmin } from '@dominevo/viewer-kit'
import { deviceWriter } from '@dominevo/ui-library/headless'
import { startValues } from '../../forms/form-schema.js'
import { SettingsFormSheet } from '../../forms/SettingsFormSheet.js'
import type { AdminRead } from '../../shared/admin-read.js'
import { ActionRow, Note, ReadGate, ScreenBody } from '../../shared/AdminUi.js'
import { BAR_GLYPH, GLYPH } from '../../shared/glyphs.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import {
  configLayout,
  configSchema,
  configVisibility,
  type ConfigRow,
  type DeviceAggregate,
} from './device-config-model.js'

const NO_STORED = {}

interface ConfigFormProps {
  readonly deviceId: number
  readonly deviceName: string
  readonly aggregate: DeviceAggregate
  /** Called after a Save the hub accepted, to read the device's settings again. */
  readonly onSaved: () => void
}

function ConfigForm({
  deviceId,
  deviceName,
  aggregate,
  onSaved,
}: ConfigFormProps): React.JSX.Element {
  const t = useAdminT()
  const isAdmin = useKitIsAdmin()
  const [open, setOpen] = useState<ConfigRow | null>(null)
  const schema = useMemo(() => configSchema(aggregate, isAdmin), [aggregate, isAdmin])
  const visibilityContext = useMemo(() => configVisibility(aggregate), [aggregate])
  const start = useMemo(
    () => (schema === null ? NO_STORED : startValues(schema, NO_STORED)),
    [schema],
  )
  const writer = useMemo(() => deviceWriter(schema, deviceId), [schema, deviceId])
  const layout = useMemo(
    () => (schema === null ? null : configLayout(schema, start, { isAdmin, visibilityContext })),
    [schema, start, isAdmin, visibilityContext],
  )
  const sectionIds = useMemo(() => (open === null ? [] : [open.sectionId]), [open])

  if (
    schema === null ||
    layout === null ||
    (layout.groups.length === 0 && layout.leftOut.length === 0)
  ) {
    return (
      <EmptyState
        icon={BAR_GLYPH.settings}
        title={t('devices.config.emptyTitle')}
        body={t('devices.config.emptyBody')}
      />
    )
  }
  return (
    <>
      {layout.groups.map((group) => (
        <Section key={group.id} title={layout.groups.length > 1 ? group.label : undefined}>
          {group.rows.map((row) => (
            <ActionRow
              key={row.sectionId}
              label={row.title}
              glyph={GLYPH.edit}
              onPress={() => setOpen(row)}
            />
          ))}
        </Section>
      ))}
      {layout.leftOut.length === 0 ? null : (
        <Note>
          {t('devices.config.leftOut', {
            count: layout.leftOut.length,
            labels: layout.leftOut.map((field) => field.label).join(', '),
          })}
        </Note>
      )}
      {open === null ? null : (
        <SettingsFormSheet
          key={open.sectionId}
          title={t('devices.config.sheetTitle', { section: open.title })}
          schema={schema}
          start={start}
          sectionIds={sectionIds}
          visibilityContext={visibilityContext}
          submitLabel={t('devices.config.save')}
          save={{
            kind: 'edit',
            writer,
            failedTitle: t('devices.config.saveFailed', { name: deviceName }),
            onSaved,
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

export interface DeviceConfigTabProps {
  readonly deviceId: number
  readonly deviceName: string
  readonly aggregate: AdminRead<DeviceAggregate>
}

export function DeviceConfigTab({
  deviceId,
  deviceName,
  aggregate,
}: DeviceConfigTabProps): React.JSX.Element {
  const t = useAdminT()
  return (
    <ScreenBody>
      <ReadGate read={aggregate} label={t('devices.tabs.config')} skeletons={3}>
        {(data) => (
          <ConfigForm
            deviceId={deviceId}
            deviceName={deviceName}
            aggregate={data}
            onSaved={aggregate.reload}
          />
        )}
      </ReadGate>
    </ScreenBody>
  )
}
