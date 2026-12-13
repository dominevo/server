/**
 * InstanceSettings — the settings of one integration, edited in a sheet: a local draft, one Save, and
 * Cancel leaves the hub as it was. The form is the instance's own (`instanceFormSchema`), the stored
 * values come from its record, and a Save sends only what changed, so a setting this app does not draw
 * keeps the value the hub holds. Those settings are named under the row instead of being hidden.
 */
import React, { useState } from 'react'
import { Section, useNotice } from '@dominevo/viewer-kit'
import { ActionRow, Note, ReadGate } from '../shared/AdminUi.js'
import { GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { InstanceFormSheet, type InstanceFormResult } from './InstanceFormSheet.js'
import { editPatch, leftOut } from './instance-form-model.js'
import { useInstanceForm, useUpdateInstance } from './integrations-api.js'
import type { InstanceRecord, IntegrationRow } from './integrations-schemas.js'

export interface InstanceSettingsProps {
  readonly row: IntegrationRow
  readonly instance: InstanceRecord
  /** Called after a Save the hub accepted, to read the integration again. */
  readonly onSaved: () => void
}

export function InstanceSettings({
  row,
  instance,
  onSaved,
}: InstanceSettingsProps): React.JSX.Element {
  const t = useAdminT()
  const notice = useNotice()
  const form = useInstanceForm({ addonId: row.addonId, id: row.id }, true)
  const update = useUpdateInstance()
  const [open, setOpen] = useState(false)

  const onSubmit = async ({ name, draft }: InstanceFormResult): Promise<void> => {
    const values = editPatch(draft)
    const renamed = name !== '' && name !== row.name
    if (!renamed && Object.keys(values).length === 0) {
      setOpen(false)
      return
    }
    try {
      await update.mutateAsync({
        addonId: row.addonId,
        id: row.id,
        ...(renamed ? { name } : {}),
        values,
      })
      setOpen(false)
      onSaved()
    } catch (err) {
      // The sheet stays open with what was typed: a refused Save loses nothing.
      notice({
        title: t('integrations.settings.saveFailed', { name: row.name }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return (
    <ReadGate read={form} label={t('integrations.settings.title')} compact>
      {(schema) => {
        const missing = leftOut(schema, instance.formValues, {}).all
        const leftOutText =
          missing.length === 0
            ? undefined
            : t('integrations.settings.leftOut', {
                count: missing.length,
                labels: missing.map((f) => f.label).join(', '),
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
              <InstanceFormSheet
                title={t('integrations.settings.sheetTitle', {
                  name: row.name,
                })}
                form={schema}
                stored={instance.formValues}
                name={row.name}
                note={leftOutText}
                submitLabel={t('integrations.settings.save')}
                busy={update.isPending}
                onSubmit={(result) => void onSubmit(result)}
                onCancel={() => setOpen(false)}
              />
            ) : null}
          </>
        )
      }}
    </ReadGate>
  )
}
