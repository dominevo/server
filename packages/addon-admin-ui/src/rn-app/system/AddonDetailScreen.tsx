/**
 * AddonDetailScreen — one addon: its version and runner, the nodes that carry it, the two actions an
 * operator takes from a phone (update the package, restart the addon) and its cluster-wide settings.
 * A pushed screen: the section selector is hidden and Back returns to System. Removing a package is
 * not offered here at all, so a protected one can never be removed from this app.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  CodeBlock,
  DataListRow,
  EmptyState,
  JobProgress,
  KeyValueCard,
  Section,
  SettingsSchemaForm,
  StatusPill,
  useConfirm,
  useNotice,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import {
  ActionRow,
  Note,
  ReadGate,
  Screen,
  ScreenBody,
  rowTone,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { SPACING } from '../shared/admin-tokens.js'
import { addonAssetPath } from '../shared/addon-icons-model.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useAssetThumbnail } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { runnerStatus } from '../home/health-model.js'
import {
  addonJobAfterCallError,
  addonJobAfterResult,
  isAddonJobRunning,
  startedAddonJob,
  type AddonJob,
} from './addon-job-model.js'
import {
  CLUSTER_SCOPE,
  buildAddonRows,
  settingsCapsOf,
  updateTargetOf,
  type AddonRow,
} from './addons-model.js'
import { errorText, useRestartAddon, useUpdatePackage, type AddonsData } from './system-api.js'
import {
  parseAddonActionResult,
  type AddonPlacement,
  type InstalledAddon,
} from './system-schemas.js'

export interface AddonDetailScreenProps {
  readonly addonId: string
  readonly data: AddonsData
  readonly onBack: () => void
}

function addonItems(addon: InstalledAddon, t: Translate): readonly KeyValueItem[] {
  const items: KeyValueItem[] = [
    {
      key: 'version',
      label: t('system.addon.version'),
      value: addon.packageVersion,
      mono: true,
    },
    {
      key: 'package',
      label: t('system.addon.package'),
      value: addon.packageName,
      mono: true,
    },
    { key: 'id', label: t('system.addon.id'), value: addon.id, mono: true },
  ]
  if (addon.process !== null) {
    items.push(
      {
        key: 'runner',
        label: t('system.addon.runner'),
        value: addon.process.mode,
      },
      {
        key: 'state',
        label: t('system.addon.runnerState'),
        value: addon.process.state,
      },
    )
    if (addon.process.pid !== null) {
      items.push({
        key: 'pid',
        label: t('system.addon.pid'),
        value: addon.process.pid,
        mono: true,
      })
    }
    if (addon.process.reason !== null) {
      items.push({
        key: 'reason',
        label: t('system.addon.reason'),
        value: addon.process.reason,
      })
    }
  }
  return items
}

/** The hub's copy, then every other node that carries the addon. */
function Placement({ placement }: { readonly placement: AddonPlacement }): React.JSX.Element {
  const t = useAdminT()
  return (
    <>
      <Section title={t('system.addon.nodes')}>
        <DataListRow
          title={t('system.addon.hub')}
          thumbnail={{ glyph: GLYPH.hub }}
          values={[placement.hubVersion]}
        />
        {placement.nodes.map((node) => {
          const status = runnerStatus(node.status)
          return (
            <DataListRow
              key={node.nodeId}
              title={node.nodeName}
              thumbnail={{ glyph: GLYPH.node }}
              values={[node.version]}
              badges={
                node.synced ? undefined : [{ label: t('system.addon.outOfSync'), tone: 'warning' }]
              }
              status={rowTone(status)}
              statusLabel={status === 'unknown' ? node.status : t(`home.status.${status}`)}
            />
          )
        })}
      </Section>
      {placement.nodes.length === 0 ? <Note>{t('system.addon.hubOnly')}</Note> : null}
    </>
  )
}

interface AddonActionsProps {
  readonly row: AddonRow
  readonly job: AddonJob | null
  readonly onJob: (job: AddonJob | null) => void
  /** Called after an action was answered, to read the addons again. */
  readonly onDone: () => void
}

/** Update the package, or restart the addon: each a one-shot action behind a confirmation that names it. */
function AddonActions({ row, job, onJob, onDone }: AddonActionsProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const update = useUpdatePackage()
  const restart = useRestartAddon()
  const { addon } = row
  const target = updateTargetOf(row)
  const busy = isAddonJobRunning(job) || restart.isPending

  const runUpdate = (version: string): void => {
    const started = startedAddonJob(addon.packageName, version)
    onJob(started)
    update.mutateAsync({ name: addon.packageName, version }).then(
      (raw) => {
        onJob(addonJobAfterResult(started, parseAddonActionResult(raw)))
        onDone()
      },
      (err: unknown) => {
        onJob(addonJobAfterCallError(started, errorText(err)))
        onDone()
      },
    )
  }
  const onUpdate = async (version: string): Promise<void> => {
    const ok = await confirm({
      title: t('system.addon.updateTitle', { name: addon.name, version }),
      message: t('system.addon.updateMessage'),
      confirmLabel: t('system.addon.update'),
    })
    if (ok) runUpdate(version)
  }
  const onRestart = async (): Promise<void> => {
    const ok = await confirm({
      title: t('system.addon.restartTitle', { name: addon.name }),
      message: t('system.addon.restartMessage'),
      confirmLabel: t('system.addon.restart'),
      destructive: true,
    })
    if (!ok) return
    try {
      const result = parseAddonActionResult(await restart.mutateAsync({ addonId: addon.id }))
      if (!result.success) {
        notice({
          title: t('system.addon.restartRefused', { name: addon.name }),
          message: result.error ?? undefined,
        })
      }
    } catch (err) {
      notice({
        title: t('system.addon.restartFailed', { name: addon.name }),
        message: errorText(err),
      })
    }
    onDone()
  }

  return (
    <>
      {job === null ? null : (
        <JobProgress
          title={t('system.addon.updateJob', {
            name: addon.name,
            version: job.version,
          })}
          state={job.state}
          onRetry={() => runUpdate(job.version)}
        />
      )}
      {row.update !== null && row.update.blocked ? (
        <Note tone="warning">
          {t('system.addon.updateHeldNote', {
            version: row.update.latestVersion,
          })}
        </Note>
      ) : null}
      <Section title={t('system.addon.actions')}>
        {target === null ? null : (
          <ActionRow
            label={t('system.addon.updateTo', { version: target })}
            glyph={GLYPH.update}
            disabled={busy}
            onPress={() => void onUpdate(target)}
          />
        )}
        <ActionRow
          label={t('system.addon.restart')}
          glyph={GLYPH.restart}
          destructive
          disabled={busy}
          onPress={() => void onRestart()}
        />
      </Section>
    </>
  )
}

/** The addon's cluster-wide settings: one form per capability that declares some. */
function AddonSettings({
  addonId,
  caps,
}: {
  readonly addonId: string
  readonly caps: readonly string[]
}): React.JSX.Element {
  const t = useAdminT()
  if (caps.length === 0) return <Note>{t('system.addon.noSettings')}</Note>
  return (
    <>
      {caps.map((cap) => (
        <View key={cap} style={styles.form}>
          {caps.length > 1 ? <Note>{t('system.addon.settingsOf', { cap })}</Note> : null}
          <SettingsSchemaForm addonId={addonId} cap={cap} scope={CLUSTER_SCOPE} />
        </View>
      ))}
    </>
  )
}

export function AddonDetailScreen({
  addonId,
  data,
  onBack,
}: AddonDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  usePushedScreen(onBack)
  const [job, setJob] = useState<AddonJob | null>(null)
  const refresh = useRefreshAction(data.reloadAll)
  const thumbnail = useAssetThumbnail()

  if (data.addons.state.status !== 'ready') {
    return (
      <Screen title={t('system.addon.title')} onBack={onBack} actions={[refresh]}>
        <ScreenBody>
          <ReadGate read={data.addons} label={t('system.tabs.addons')} skeletons={3}>
            {() => null}
          </ReadGate>
        </ScreenBody>
      </Screen>
    )
  }
  const row =
    buildAddonRows(data.addons.state.data, known(data.updates.state)).find(
      (r) => r.addon.id === addonId,
    ) ?? null
  if (row === null) {
    return (
      <Screen title={t('system.addon.title')} onBack={onBack}>
        <ScreenBody>
          <EmptyState
            icon={BAR_GLYPH.addons}
            title={t('system.addon.goneTitle')}
            body={t('system.addon.goneBody')}
            action={{ label: t('system.addon.backToAddons'), onPress: onBack }}
          />
        </ScreenBody>
      </Screen>
    )
  }

  const { addon } = row
  return (
    <Screen
      title={addon.name}
      subtitle={addon.description ?? undefined}
      onBack={onBack}
      actions={[refresh]}
    >
      <ScreenBody>
        <Section>
          <DataListRow
            title={addon.name}
            subtitle={`${addon.packageName} ${addon.packageVersion}`}
            thumbnail={thumbnail(
              addon.iconAsset === null ? null : addonAssetPath(addon.id, addon.iconAsset),
              GLYPH.addon,
            )}
            trailing={<StatusPill status={isAddonJobRunning(job) ? 'updating' : row.status} />}
          />
        </Section>
        <KeyValueCard title={t('system.addon.details')} items={addonItems(addon, t)} />
        {addon.lastError === null ? null : (
          <Section title={t('system.addon.lastError')} bare>
            <CodeBlock code={addon.lastError} />
          </Section>
        )}
        <AddonActions row={row} job={job} onJob={setJob} onDone={data.reloadAll} />
        <ReadGate read={data.placement} label={t('system.addon.nodes')} compact>
          {(placement) => {
            const found = placement[addonId]
            // An addon the cluster walk does not list runs on the hub only.
            return found === undefined ? (
              <Note>{t('system.addon.hubOnly')}</Note>
            ) : (
              <Placement placement={found} />
            )
          }}
        </ReadGate>
        <ReadGate read={data.settingsIndex} label={t('system.addon.settings')} compact>
          {(index) => <AddonSettings addonId={addonId} caps={settingsCapsOf(index, addonId)} />}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}

const styles = StyleSheet.create({
  form: { gap: SPACING.md },
})
