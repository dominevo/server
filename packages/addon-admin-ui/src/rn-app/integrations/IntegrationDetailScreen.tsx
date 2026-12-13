/**
 * IntegrationDetailScreen — one integration: its status with the reason by name, what it is, its
 * settings, its actions and the devices it brought in. A pushed screen: the section selector is hidden
 * and Back returns to the list. The devices are a list that opens nothing; the Devices section owns
 * a device's own screen.
 */
import React from 'react'
import {
  DataListRow,
  EmptyState,
  KeyValueCard,
  Section,
  StatusPill,
  useKitLanguage,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import {
  Note,
  ReadGate,
  Screen,
  ScreenBody,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { BAR_GLYPH, FIELD_GLYPH, GLYPH, deviceKindGlyph } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useToolbarLogo } from '../shared/ToolbarLogo.js'
import { useAddonLogos } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { InstanceSettings } from './InstanceSettings.js'
import { IntegrationActions } from './IntegrationActions.js'
import { useDescription, useInstance, type IntegrationsData } from './integrations-api.js'
import {
  canTestInstance,
  detailStatus,
  devicesByIntegration,
  providerNames,
  type StatusVerdict,
} from './integrations-model.js'
import type { DeviceRow, InstanceRecord, IntegrationRow } from './integrations-schemas.js'

export interface IntegrationDetailScreenProps {
  readonly integrationId: string
  readonly data: IntegrationsData
  readonly onBack: () => void
}

const RUNNING = 'running'

function aboutItems(
  row: IntegrationRow,
  providerName: string,
  instance: InstanceRecord | null,
  deviceCount: number | null,
  t: Translate,
  language: string,
): readonly KeyValueItem[] {
  const items: KeyValueItem[] = [
    {
      key: 'provider',
      label: t('integrations.detail.provider'),
      value: providerName,
      icon: FIELD_GLYPH.provider,
    },
    {
      key: 'addon',
      label: t('integrations.detail.addon'),
      value: row.addonId,
      mono: true,
      icon: FIELD_GLYPH.addon,
    },
    {
      key: 'devices',
      label: t('integrations.detail.deviceCount'),
      value: deviceCount,
      icon: FIELD_GLYPH.devices,
    },
  ]
  if (instance !== null && instance.lastCheckedAt !== null) {
    items.push({
      key: 'checked',
      label: t('integrations.detail.lastChecked'),
      value: new Date(instance.lastCheckedAt).toLocaleString(language),
      icon: FIELD_GLYPH.checked,
    })
  }
  return items
}

/** The verdict in words: nothing to add when the integration simply runs and the provider said nothing. */
function StatusReasonRow({
  verdict,
  providerName,
}: {
  readonly verdict: StatusVerdict
  readonly providerName: string
}): React.JSX.Element | null {
  const t = useAdminT()
  if (verdict.reason === 'running' && verdict.detail === null) return null
  const problem = verdict.status === 'failed' || verdict.status === 'degraded'
  return (
    <Section title={t(problem ? 'integrations.detail.problem' : 'integrations.detail.status')}>
      <DataListRow
        title={t(`integrations.reason.${verdict.reason}`, {
          provider: providerName,
        })}
        subtitle={verdict.detail ?? undefined}
        titleLines={2}
        thumbnail={{ glyph: problem ? GLYPH.problem : GLYPH.status }}
        status={
          verdict.status === 'failed'
            ? 'danger'
            : verdict.status === 'degraded'
              ? 'warning'
              : 'neutral'
        }
        statusLabel={t(`integrations.status.${verdict.status}`)}
      />
    </Section>
  )
}

function deviceStatusKey(device: DeviceRow): string {
  if (device.disabled) return 'integrations.devices.disabled'
  return device.online ? 'integrations.devices.online' : 'integrations.devices.offline'
}

function DeviceRows({ devices }: { readonly devices: readonly DeviceRow[] }): React.JSX.Element {
  const t = useAdminT()
  if (devices.length === 0) {
    return (
      <EmptyState
        icon={BAR_GLYPH.devices}
        title={t('integrations.devices.emptyTitle')}
        body={t('integrations.devices.emptyBody')}
      />
    )
  }
  return (
    <Section title={t('integrations.devices.title')}>
      {[...devices]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((device) => (
          <DataListRow
            key={device.id}
            title={device.name}
            subtitle={device.type}
            thumbnail={{ glyph: deviceKindGlyph(device.type) }}
            status={device.online && !device.disabled ? 'success' : 'neutral'}
            statusLabel={t(deviceStatusKey(device))}
            values={[t(deviceStatusKey(device))]}
            dimmed={device.disabled}
          />
        ))}
    </Section>
  )
}

export function IntegrationDetailScreen({
  integrationId,
  data,
  onBack,
}: IntegrationDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  const { resolved: language } = useKitLanguage()
  usePushedScreen(onBack)
  const logoFor = useAddonLogos()

  const rows = known(data.integrations.state)
  const row = rows?.find((r) => r.id === integrationId) ?? null
  const logo = useToolbarLogo(row?.addonId)
  // The provider answers for its instances only while its addon runs.
  const providerUp = row !== null && row.processState === RUNNING
  const instance = useInstance(row?.addonId ?? '', integrationId, providerUp)
  const description = useDescription(row?.addonId ?? '', providerUp)
  const refresh = useRefreshAction(() => {
    data.reloadAll()
    instance.reload()
  })

  if (row === null) {
    const answered = data.integrations.state.status === 'ready' && !data.integrations.fetching
    return (
      <Screen title={t('integrations.detail.title')} onBack={onBack} actions={[refresh]}>
        <ScreenBody>
          {answered ? (
            <EmptyState
              icon={BAR_GLYPH.integrations}
              title={t('integrations.detail.goneTitle')}
              body={t('integrations.detail.goneBody')}
              action={{
                label: t('integrations.detail.backToList'),
                onPress: onBack,
              }}
            />
          ) : (
            <ReadGate read={data.integrations} label={t('integrations.list.title')} skeletons={3}>
              {() => null}
            </ReadGate>
          )}
        </ScreenBody>
      </Screen>
    )
  }

  const types = known(data.types.state)
  const providerName =
    (types === null ? null : providerNames(types).get(row.addonId)) ?? row.addonId
  const record = known(instance.state)
  const verdict = detailStatus(row, record)
  const fleet = known(data.devices.state)
  const owned =
    fleet === null || rows === null ? null : devicesByIntegration(rows, fleet).get(row.id)
  const deviceCount = fleet === null ? null : (owned?.length ?? 0)
  const describing = known(description.state)
  const canTest =
    providerUp && record !== null && describing !== null && canTestInstance(describing, record.kind)
  const afterAction = (): void => {
    data.reloadAll()
    instance.reload()
  }

  return (
    <Screen
      title={row.name}
      subtitle={row.fixed ? t('integrations.detail.builtin') : providerName}
      onBack={onBack}
      actions={[refresh]}
      logo={logo}
    >
      <ScreenBody>
        <Section>
          <DataListRow
            title={row.name}
            subtitle={providerName}
            thumbnail={logoFor(row.addonId, GLYPH.integration)}
            trailing={
              <StatusPill
                status={verdict.status}
                label={t(`integrations.status.${verdict.status}`)}
              />
            }
            dimmed={!row.enabled}
          />
        </Section>
        <StatusReasonRow verdict={verdict} providerName={providerName} />
        <KeyValueCard
          title={t('integrations.detail.about')}
          items={aboutItems(row, providerName, record, deviceCount, t, language)}
        />
        {providerUp ? (
          <ReadGate read={instance} label={t('integrations.settings.title')} compact>
            {(found) => <InstanceSettings row={row} instance={found} onSaved={afterAction} />}
          </ReadGate>
        ) : (
          <Note>{t('integrations.detail.providerDown')}</Note>
        )}
        <IntegrationActions
          row={row}
          providerName={providerName}
          deviceCount={deviceCount}
          canTest={canTest}
          onDone={afterAction}
        />
        <ReadGate read={data.devices} label={t('integrations.devices.title')} compact skeletons={2}>
          {() => <DeviceRows devices={owned ?? []} />}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}
