/**
 * InstanceSettings — the settings of one integration, edited in a sheet: a local draft, one Save, and
 * Cancel leaves the hub as it was. The form is the instance's own (`instanceFormSchema`), the stored
 * values come from its record, and a Save sends only what changed, so a setting this app does not draw
 * keeps the value the hub holds. Those settings are named under the row instead of being hidden.
 */
import React, { useMemo, useState } from 'react'
import { Section, useKitIsAdmin } from '@dominevo/viewer-kit'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { SettingsFormSheet } from '../forms/SettingsFormSheet.js'
import { leftOutOf } from '../forms/sheet-model.js'
import { ActionRow, Note, ReadGate } from '../shared/AdminUi.js'
import { GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { instanceStart, namedInstanceWriter, withInstanceName } from './instance-form.js'
import { useInstanceForm } from './integrations-api.js'
import type { InstanceRecord, IntegrationRow } from './integrations-schemas.js'

export interface InstanceSettingsProps {
  readonly row: IntegrationRow
  readonly instance: InstanceRecord
  /** Called after a Save the hub accepted, to read the integration again. */
  readonly onSaved: () => void
}

interface InstanceSheetProps extends InstanceSettingsProps {
  readonly form: ConfigUISchemaWithValues
}

function InstanceSheet({ row, instance, form, onSaved }: InstanceSheetProps): React.JSX.Element {
  const t = useAdminT()
  const isAdmin = useKitIsAdmin()
  const [open, setOpen] = useState(false)
  const nameLabel = t('integrations.settings.name')
  const schema = useMemo(() => withInstanceName(form, nameLabel), [form, nameLabel])
  const start = useMemo(
    () => instanceStart(form, instance.formValues, row.name),
    [form, instance.formValues, row.name],
  )
  const writer = useMemo(
    () =>
      namedInstanceWriter({
        addonId: row.addonId,
        id: row.id,
        name: row.name,
        stored: instance.formValues,
      }),
    [row.addonId, row.id, row.name, instance.formValues],
  )
  const missing = useMemo(() => leftOutOf(schema, start, { isAdmin }), [schema, start, isAdmin])
  const leftOutText =
    missing.length === 0
      ? undefined
      : t('integrations.settings.leftOut', {
          count: missing.length,
          labels: missing.map((field) => field.label).join(', '),
        })
  return (
    <>
      <Section title={t('integrations.settings.title')}>
        <ActionRow
          label={t('integrations.settings.edit')}
          glyph={GLYPH.edit}
          onPress={() => setOpen(true)}
        />
      </Section>
      {leftOutText === undefined ? null : <Note>{leftOutText}</Note>}
      {open ? (
        <SettingsFormSheet
          title={t('integrations.settings.sheetTitle', { name: row.name })}
          schema={schema}
          start={start}
          note={leftOutText}
          submitLabel={t('integrations.settings.save')}
          save={{
            kind: 'edit',
            writer,
            failedTitle: t('integrations.settings.saveFailed', {
              name: row.name,
            }),
            onSaved,
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

export function InstanceSettings(props: InstanceSettingsProps): React.JSX.Element {
  const t = useAdminT()
  const form = useInstanceForm({ addonId: props.row.addonId, id: props.row.id }, true)
  return (
    <ReadGate read={form} label={t('integrations.settings.title')} compact>
      {(schema) => <InstanceSheet {...props} form={schema} />}
    </ReadGate>
  )
}
