/**
 * IntegrationActions — what an operator does to one integration from a phone: test its connection and
 * restart its provider addon. The restart is behind a confirmation that names the integration and says
 * what disconnects; the test changes nothing and answers in a notice. An action with nothing behind it
 * is not drawn: no test row for a provider that declares no test.
 */
import React from 'react'
import { Section, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { ActionRow } from '../shared/AdminUi.js'
import { GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { useRestartAddon, useTestInstance } from './integrations-api.js'
import { parseTestResult, type IntegrationRow } from './integrations-schemas.js'

export interface IntegrationActionsProps {
  readonly row: IntegrationRow
  readonly providerName: string
  /** `null`: the device list has not answered, so the confirmation claims no count. */
  readonly deviceCount: number | null
  /** The provider runs and declares a test for this instance. */
  readonly canTest: boolean
  /** Called after an action was answered, to read the integration again. */
  readonly onDone: () => void
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function IntegrationActions({
  row,
  providerName,
  deviceCount,
  canTest,
  onDone,
}: IntegrationActionsProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const restart = useRestartAddon()
  const test = useTestInstance()
  const busy = restart.isPending || test.isPending

  const onRestart = async (): Promise<void> => {
    const ok = await confirm({
      title: t('integrations.actions.restartTitle', { name: row.name }),
      message:
        deviceCount === null
          ? undefined
          : t('integrations.actions.restartMessage', {
              provider: providerName,
              count: deviceCount,
            }),
      confirmLabel: t('integrations.actions.restart'),
      destructive: true,
    })
    if (!ok) return
    try {
      await restart.mutateAsync({ addonId: row.addonId })
    } catch (err) {
      notice({
        title: t('integrations.actions.restartFailed', { name: row.name }),
        message: messageOf(err),
      })
    }
    onDone()
  }

  const onTest = async (): Promise<void> => {
    try {
      const raw = await test.mutateAsync({
        addonId: row.addonId,
        id: row.id,
        values: {},
      })
      const result = parseTestResult(raw)
      notice({
        title: t(`integrations.test.${result?.status ?? 'inconclusive'}`, {
          name: row.name,
        }),
        message: result?.message ?? undefined,
      })
    } catch (err) {
      // The call failing is not a verdict on the connection.
      notice({
        title: t('integrations.actions.testFailed', { name: row.name }),
        message: messageOf(err),
      })
    }
    onDone()
  }

  return (
    <Section title={t('integrations.actions.title')}>
      {canTest ? (
        <ActionRow
          label={t('integrations.actions.test')}
          glyph={GLYPH.test}
          disabled={busy}
          onPress={() => void onTest()}
        />
      ) : null}
      <ActionRow
        label={t('integrations.actions.restart')}
        glyph={GLYPH.restart}
        destructive
        disabled={busy}
        onPress={() => void onRestart()}
      />
    </Section>
  )
}
