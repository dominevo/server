/**
 * CreateIntegration — the create form of one provider, as a sheet over the provider's own screen. The
 * hub tests the values before it makes anything, so a refused create leaves the sheet open with what
 * was typed and says why. A form that needs a choice the sheet cannot draw is not half-drawn: the
 * screen names what is missing instead.
 */
import React, { useMemo, useState } from 'react'
import { DataListRow, EmptyState, Section, useKitIsAdmin, useNotice } from '@dominevo/viewer-kit'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import type { FormValues } from '../forms/form-schema.js'
import { SettingsFormSheet } from '../forms/SettingsFormSheet.js'
import { leftOutOf } from '../forms/sheet-model.js'
import { ActionRow, Note, ReadGate, Screen, ScreenBody } from '../shared/AdminUi.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { useAddonLogos } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { instanceStart, splitInstanceName, withInstanceName } from './instance-form.js'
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

const NO_VALUES: FormValues = {}

interface CreateFormProps {
  readonly providerName: string
  readonly form: ConfigUISchemaWithValues
  /** The name the sheet starts with. */
  readonly name: string
  readonly busy: boolean
  readonly open: boolean
  readonly onOpen: (open: boolean) => void
  /** Draws the screen of a form this app cannot complete, with why. */
  readonly onBlocked: (body: string) => React.JSX.Element
  readonly onSubmit: (shown: FormValues) => void
}

function CreateForm({
  providerName,
  form,
  name,
  busy,
  open,
  onOpen,
  onBlocked,
  onSubmit,
}: CreateFormProps): React.JSX.Element {
  const t = useAdminT()
  const isAdmin = useKitIsAdmin()
  const nameLabel = t('integrations.settings.name')
  const schema = useMemo(() => withInstanceName(form, nameLabel), [form, nameLabel])
  const start = useMemo(() => instanceStart(form, NO_VALUES, name), [form, name])
  const missing = useMemo(() => leftOutOf(schema, start, { isAdmin }), [schema, start, isAdmin])
  const blocking = missing.filter((field) => field.blocking)
  if (blocking.length > 0) {
    return onBlocked(
      t('integrations.create.blockedBody', {
        labels: blocking.map((field) => field.label).join(', '),
      }),
    )
  }
  const leftOutText =
    missing.length === 0
      ? undefined
      : t('integrations.settings.leftOut', {
          count: missing.length,
          labels: missing.map((field) => field.label).join(', '),
        })
  return (
    <>
      <Section>
        <ActionRow
          label={t('integrations.create.reopen')}
          glyph={GLYPH.edit}
          disabled={busy}
          onPress={() => onOpen(true)}
        />
      </Section>
      {leftOutText === undefined ? null : <Note>{leftOutText}</Note>}
      {open ? (
        <SettingsFormSheet
          title={t('integrations.create.title', { provider: providerName })}
          schema={schema}
          start={start}
          note={leftOutText}
          submitLabel={t('integrations.create.submit')}
          save={{ kind: 'create', busy, onSubmit }}
          onClose={() => onOpen(false)}
        />
      ) : null}
    </>
  )
}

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

  const submit = async (kind: string | undefined, shown: FormValues): Promise<void> => {
    const result = splitInstanceName(shown)
    try {
      const raw = await create.mutateAsync({
        addonId: type.addonId,
        name: result.name,
        ...(kind === undefined ? {} : { kind }),
        values: result.values,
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

  const ready = (
    described: InstanceDescription,
    schema: ConfigUISchemaWithValues,
  ): React.JSX.Element => {
    const kind = createKind(described)
    if (kind === null) return blocked(t('integrations.create.noKindBody'))
    return (
      <CreateForm
        providerName={type.name}
        form={schema}
        name={name}
        busy={create.isPending}
        open={open}
        onOpen={setOpen}
        onBlocked={blocked}
        onSubmit={(shown) => void submit(kind.kind, shown)}
      />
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
