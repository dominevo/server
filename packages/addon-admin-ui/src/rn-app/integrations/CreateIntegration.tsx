/**
 * CreateIntegration — the create form of one provider, as a sheet over the provider's own screen. The
 * hub tests the values before it makes anything, so a refused create leaves the sheet open with what
 * was typed and says why. A form that needs a choice the sheet cannot draw is not half-drawn: the
 * screen names what is missing instead.
 */
import React, { useState } from 'react'
import { DataListRow, EmptyState, Section, useNotice } from '@dominevo/viewer-kit'
import { ActionRow, Note, ReadGate, Screen, ScreenBody } from '../shared/AdminUi.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { useAddonLogos } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { InstanceFormSheet, type InstanceFormResult } from './InstanceFormSheet.js'
import { createValues, leftOut, type InstanceForm } from './instance-form-model.js'
import { useCreateInstance, useDescription, useInstanceForm } from './integrations-api.js'
import { createKind } from './integrations-model.js'
import {
  parseCreateResult,
  type InstanceDescription,
  type ProviderType,
} from './integrations-schemas.js'

export interface CreateIntegrationProps {
  readonly type: ProviderType
  /** The name the sheet starts with. */
  readonly name: string
  readonly onBack: () => void
  readonly onCreated: (integrationId: string) => void
}

const NO_VALUES = {}

export function CreateIntegration({
  type,
  name,
  onBack,
  onCreated,
}: CreateIntegrationProps): React.JSX.Element {
  const t = useAdminT()
  const notice = useNotice()
  const description = useDescription(type.addonId, true)
  const form = useInstanceForm({ addonId: type.addonId, id: null, mode: type.mode }, true)
  const create = useCreateInstance()
  const [open, setOpen] = useState(true)
  const logoFor = useAddonLogos()

  const blocked = (body: string): React.JSX.Element => (
    <EmptyState
      icon={BAR_GLYPH.integrations}
      title={t('integrations.create.blockedTitle', { provider: type.name })}
      body={body}
      action={{
        label: t('integrations.create.backToCatalogue'),
        onPress: onBack,
      }}
    />
  )

  const submit = async (kind: string | undefined, result: InstanceFormResult): Promise<void> => {
    try {
      const raw = await create.mutateAsync({
        addonId: type.addonId,
        name: result.name,
        ...(kind === undefined ? {} : { kind }),
        values: createValues(result.draft),
      })
      const created = parseCreateResult(raw)
      if (created === null) {
        onBack()
        return
      }
      if (created.redirected !== null) {
        notice({
          title: t('integrations.create.redirectedTitle'),
          message: t('integrations.create.redirectedMessage', {
            device: created.redirected.deviceName,
          }),
        })
        onCreated(created.redirected.integrationId)
        return
      }
      onCreated(created.id)
    } catch (err) {
      notice({
        title: t('integrations.create.failed', { provider: type.name }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const ready = (described: InstanceDescription, schema: InstanceForm): React.JSX.Element => {
    const kind = createKind(described)
    if (kind === null) return blocked(t('integrations.create.noKindBody'))
    const missing = leftOut(schema, NO_VALUES, NO_VALUES)
    if (missing.blocking.length > 0) {
      return blocked(
        t('integrations.create.blockedBody', {
          labels: missing.blocking.map((f) => f.label).join(', '),
        }),
      )
    }
    const leftOutText =
      missing.all.length === 0
        ? undefined
        : t('integrations.settings.leftOut', {
            count: missing.all.length,
            labels: missing.all.map((f) => f.label).join(', '),
          })
    return (
      <>
        <Section>
          <ActionRow
            label={t('integrations.create.reopen')}
            glyph={GLYPH.edit}
            disabled={create.isPending}
            onPress={() => setOpen(true)}
          />
        </Section>
        {leftOutText === undefined ? null : <Note>{leftOutText}</Note>}
        {open ? (
          <InstanceFormSheet
            title={t('integrations.create.title', { provider: type.name })}
            form={schema}
            stored={NO_VALUES}
            name={name}
            note={leftOutText}
            submitLabel={t('integrations.create.submit')}
            busy={create.isPending}
            onSubmit={(result) => void submit(kind.kind, result)}
            onCancel={() => setOpen(false)}
          />
        ) : null}
      </>
    )
  }

  return (
    <Screen
      title={t('integrations.create.title', { provider: type.name })}
      subtitle={type.description === '' ? undefined : type.description}
      onBack={onBack}
    >
      <ScreenBody>
        <Section>
          <DataListRow
            title={type.name}
            subtitle={type.addonId}
            thumbnail={logoFor(type.addonId, GLYPH.integration)}
          />
        </Section>
        <ReadGate read={description} label={type.name} skeletons={2}>
          {(described) => (
            <ReadGate read={form} label={type.name} skeletons={2}>
              {(schema) => ready(described, schema)}
            </ReadGate>
          )}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}
