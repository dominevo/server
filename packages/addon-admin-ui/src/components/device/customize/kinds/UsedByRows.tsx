/**
 * "Used by" seen from the SOURCE device (D1098), as lines of the one Customize
 * table: the stored records of other devices that read this one — a field
 * override, a power source, a door sensor, keyed items, an event, a capability
 * link, a linked trigger. Same component and pattern as the linked cameras
 * (`LinkedCamerasRows`): one read, a removal held in the tab's draft until Save,
 * and the OWNER's record stays the one store — Save re-reads it, plans the
 * removal on that read and writes it with the stamp it carries (D49, D62).
 */
import {} from '../../../remote/remote-editor-config'
import {
  builtinAutomationTemplate,
  CAP_CUSTOMIZE_CATALOG,
  type Composition,
  coreBlockComposition,
  type DeviceInfo,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerActionParams,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import {
  IconButton,
  trpc,
  useCoreBlocksDelete,
  useCoreBlocksList,
  useCoreBlocksListCompositions,
  useCoreBlocksListTemplateInstances,
  useCoreBlocksUpdate,
  useCoreBlocksUpdateComposition,
  useMediaPlayerCommandsSetCommands,
  InfoHint,
} from '@dominevo/ui-library'
import { X } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { buildEditorPath } from '../../../../lib/search-items-build'
import { expandInstance } from '../../../../pages/build/templates/template-values'
import { useCapIndex } from '../assignments/use-cap-index'
import { useCandidateDevices } from '../assignments/use-source-candidates'
import { useDraftSection } from '../customize-draft'
import { useConfirmRemove } from '../use-confirm-remove'
import { TriggerHistory } from '../triggers/TriggerHistory'
import { LinkedNameCell } from './LinkedNameCell'
import { automationEntries, type AutomationRole } from './used-by-automation'
import {
  compositionEntries,
  planCompositionRemoval,
  planTriggerRemoval,
  type StoredComposition,
  triggerEntries,
  type UsedByEntry,
} from './used-by-model'
import { planRemoteRemoval, remoteEntries, type StoredRemote } from './used-by-remote'

export type UsedByTableLine =
  | { readonly kind: 'usedBySection' }
  | { readonly kind: 'usedByPending' }
  | { readonly kind: 'usedByError'; readonly message: string }
  | { readonly kind: 'usedByEntry'; readonly entry: UsedByEntry }

export function isUsedByLine(line: { readonly kind: string }): line is UsedByTableLine {
  return (
    line.kind === 'usedBySection' ||
    line.kind === 'usedByPending' ||
    line.kind === 'usedByError' ||
    line.kind === 'usedByEntry'
  )
}

export interface UsedByState {
  readonly device: DeviceInfo
  /** Nothing while no record reads this device and nothing went wrong. */
  readonly lines: readonly UsedByTableLine[]
  readonly busy: boolean
  /** Drop one usage in the draft: nothing is written until Save. */
  readonly remove: (entry: UsedByEntry) => void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function storedOf(
  views: readonly {
    readonly block: {
      readonly id: string
      readonly name: string
      readonly updatedAt: number
    }
  }[],
  composed: (index: number) => Composition | null,
): readonly StoredComposition[] {
  return views.flatMap((view, index): readonly StoredComposition[] => {
    const composition = composed(index)
    return composition === null
      ? []
      : [
          {
            blockId: view.block.id,
            blockName: view.block.name,
            updatedAt: view.block.updatedAt,
            composition,
          },
        ]
  })
}

/** The block's stored composition, its helper-less shape: null when the block is not one. */
function compositionOf(block: Parameters<typeof coreBlockComposition>[0]): Composition | null {
  return coreBlockComposition(block)
}

export function useUsedBy(device: DeviceInfo): UsedByState {
  const { t } = useTranslation()
  const utils = trpc.useUtils()
  const compositions = useCoreBlocksListCompositions({}, {})
  const instances = useCoreBlocksListTemplateInstances({
    templateId: LINKED_TRIGGER_TEMPLATE_ID,
  })
  const automations = useCoreBlocksList({})
  const fleet = useCandidateDevices(true)
  const updateComposition = useCoreBlocksUpdateComposition()
  const updateBlock = useCoreBlocksUpdate()
  const deleteBlock = useCoreBlocksDelete()
  const setRemoteCommands = useMediaPlayerCommandsSetCommands()
  const remoteIndex = useCapIndex(['remote'], true)
  const remoteIds = remoteIndex.kind === 'known' ? [...remoteIndex.value.keys()] : []
  const remoteQueries = trpc.useQueries((q) =>
    remoteIds.map((id) => q.mediaPlayerCommands.getCommands({ deviceId: id })),
  )
  const [removed, setRemoved] = useState<ReadonlyMap<string, UsedByEntry>>(new Map())
  const [busy, setBusy] = useState(false)
  const ref = { addonId: device.addonId, stableId: device.stableId }

  const nameByRef = new Map<string, string>(
    fleet.kind === 'known' ? fleet.value.map((d) => [`${d.addonId}:${d.stableId}`, d.name]) : [],
  )
  const nameById = new Map<number, string>(
    fleet.kind === 'known' ? fleet.value.map((d) => [d.id, d.name]) : [],
  )
  const ownerNameOf = (composition: Composition, blockName: string): string =>
    composition.target.kind === 'existing'
      ? (nameByRef.get(
          `${composition.target.device.addonId}:${composition.target.device.stableId}`,
        ) ?? blockName)
      : blockName

  const remoteFailed = remoteQueries.find((q) => q.isError)
  const automationUsage = automationEntries(
    { id: device.id, addonId: device.addonId, stableId: device.stableId },
    automations.data?.blocks ?? [],
    (role: AutomationRole) => t(`customize.usedBy.automationRole.${role}`),
  )
  const unreadableAutomations = automationUsage.unreadable.length > 0
  const failed =
    unreadableAutomations ||
    compositions.isError ||
    instances.isError ||
    automations.isError ||
    remoteFailed !== undefined ||
    remoteIndex.kind === 'unknown' ||
    compositions.data?.state === 'not-loaded'
  const reason =
    compositions.error?.message ??
    instances.error?.message ??
    automations.error?.message ??
    remoteFailed?.error?.message ??
    (remoteIndex.kind === 'unknown' ? remoteIndex.reason : undefined) ??
    ((compositions.data?.state === 'not-loaded' ? compositions.data.reason : '') ||
      (unreadableAutomations
        ? t('customize.usedBy.automationsUnreadable', {
            count: automationUsage.unreadable.length,
            names: automationUsage.unreadable.join(', '),
          })
        : ''))
  const answered =
    compositions.data?.state === 'loaded' &&
    instances.data !== undefined &&
    automations.data !== undefined &&
    remoteIndex.kind === 'known' &&
    remoteQueries.every((q) => q.data !== undefined)
  const remotes: readonly StoredRemote[] = remoteIds.flatMap((id, i): readonly StoredRemote[] => {
    const config = remoteQueries[i]?.data
    return config === undefined
      ? []
      : [
          {
            deviceId: id,
            name: nameById.get(id) ?? `#${String(id)}`,
            config,
          },
        ]
  })
  const stored: readonly StoredComposition[] =
    compositions.data?.state === 'loaded'
      ? storedOf(compositions.data.views, (i) => {
          const view =
            compositions.data?.state === 'loaded' ? compositions.data.views[i] : undefined
          return view === undefined ? null : compositionOf(view.block)
        })
      : []
  const all: readonly UsedByEntry[] = answered
    ? [
        ...compositionEntries(ref, stored, CAP_CUSTOMIZE_CATALOG, ownerNameOf),
        ...triggerEntries(
          device.id,
          instances.data?.instances ?? [],
          (id) => nameById.get(id) ?? `#${String(id)}`,
        ),
        ...remoteEntries(device.id, remotes),
        ...automationUsage.entries,
      ]
    : []
  const shown = all.filter((e) => !removed.has(e.key))

  /** Every removed usage, each block read fresh, planned on that read and written with its stamp. */
  const save = async (): Promise<string | null> => {
    if (busy) return t('customize.saveInFlight')
    if (removed.size === 0) return null
    setBusy(true)
    const failures: string[] = []
    const written: string[] = []
    try {
      const fresh = await utils.coreBlocks.listCompositions.fetch({}, { staleTime: 0 })
      const freshTriggers = await utils.coreBlocks.listTemplateInstances.fetch(
        { templateId: LINKED_TRIGGER_TEMPLATE_ID },
        { staleTime: 0 },
      )
      const blocks = [...new Set([...removed.values()].map((e) => e.blockId))]
      for (const blockId of blocks) {
        const entries = [...removed.values()].filter((e) => e.blockId === blockId)
        const owner = entries[0]?.ownerName ?? blockId
        try {
          if (entries.some((e) => e.kind === 'config-extension')) {
            const remoteId = entries[0]?.ownerDeviceId
            if (remoteId === undefined) throw new Error(owner)
            const config = await utils.mediaPlayerCommands.getCommands.fetch(
              { deviceId: remoteId },
              { staleTime: 0 },
            )
            const plan = planRemoteRemoval(config, device.id)
            if (plan.kind === 'update') {
              const result = await setRemoteCommands.mutateAsync({
                deviceId: remoteId,
                commands: plan.config,
              })
              if (result.status === 'refused') throw new Error(result.detail)
            } else failures.push(t('customize.usedBy.gone', { owner }))
          } else if (entries.some((e) => e.kind === 'triggered-by')) {
            const instance = freshTriggers.instances.find((i) => i.blockId === blockId)
            const plan = planTriggerRemoval(instance, device.id)
            if (plan.kind === 'update' && instance !== undefined) {
              await updateBlock.mutateAsync({
                blockId,
                block: {
                  code: triggerCode(instance, plan.params, t('customize.triggers.templateMissing')),
                },
                expectedUpdatedAt: instance.updatedAt,
              })
            } else if (plan.kind === 'delete' && instance !== undefined) {
              await deleteBlock.mutateAsync({
                blockId,
                expectedUpdatedAt: instance.updatedAt,
              })
            } else failures.push(t('customize.usedBy.gone', { owner }))
          } else {
            if (fresh.state !== 'loaded') throw new Error(fresh.reason)
            const view = fresh.views.find((v) => v.block.id === blockId)
            const composition = view === undefined ? null : compositionOf(view.block)
            if (view === undefined || composition === null) {
              failures.push(t('customize.usedBy.gone', { owner }))
            } else {
              const plan = planCompositionRemoval(
                ref,
                composition,
                blockId,
                CAP_CUSTOMIZE_CATALOG,
                new Set(entries.map((e) => e.key)),
              )
              if (plan.kind === 'delete') {
                await deleteBlock.mutateAsync({
                  blockId,
                  expectedUpdatedAt: view.block.updatedAt,
                })
              } else if (plan.kind === 'update') {
                await updateComposition.mutateAsync({
                  blockId,
                  expectedUpdatedAt: view.block.updatedAt,
                  block: { composition: plan.composition },
                })
              } else failures.push(t('customize.usedBy.gone', { owner }))
            }
          }
          written.push(...entries.map((e) => e.key))
        } catch (err: unknown) {
          failures.push(`${owner}: ${messageOf(err)}`)
        }
      }
      setRemoved((prev) => new Map([...prev].filter(([key]) => !written.includes(key))))
      await Promise.all([
        compositions.refetch(),
        instances.refetch(),
        automations.refetch(),
        ...remoteQueries.map((q) => q.refetch()),
      ])
    } catch (err: unknown) {
      return messageOf(err)
    } finally {
      setBusy(false)
    }
    return failures.length === 0
      ? null
      : t('customize.usedBy.someFailed', { failures: failures.join('; ') })
  }
  const saveRef = useRef(save)
  saveRef.current = save
  useDraftSection('used-by', {
    label: t('customize.usedBy.section'),
    pendingCount: removed.size,
    save: () => saveRef.current(),
    discard: () => setRemoved(new Map()),
  })

  const problem: UsedByTableLine | null = failed
    ? {
        kind: 'usedByError',
        message: t('customize.usedBy.unreadable', { reason }),
      }
    : null
  const entries: readonly UsedByTableLine[] = answered
    ? shown.map((entry) => ({ kind: 'usedByEntry' as const, entry }))
    : failed
      ? []
      : [{ kind: 'usedByPending' }]
  // A device nothing reads, with every read answered, shows nothing: not even a header.
  const lines: readonly UsedByTableLine[] =
    answered && !failed && shown.length === 0 && removed.size === 0
      ? []
      : failed || entries.length > 0
        ? [{ kind: 'usedBySection' }, ...entries, ...(problem === null ? [] : [problem])]
        : []
  return {
    device,
    lines: !answered && !failed ? [] : lines,
    busy,
    remove: (entry) => setRemoved((prev) => new Map(prev).set(entry.key, entry)),
  }
}

/** The recipe of a linked trigger for these params: the code an update writes. */
function triggerCode(
  instance: TemplateInstance,
  params: LinkedTriggerActionParams,
  templateMissing: string,
): string | undefined {
  const template = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
  if (template === undefined) throw new Error(templateMissing)
  const block = expandInstance(
    LINKED_TRIGGER_TEMPLATE_ID,
    template.payload,
    linkedTriggerActionValues(params),
    instance.name,
    instance.enabled,
  )
  if (!block.ok) throw new Error(block.problems.map((p) => p.detail).join('; '))
  return block.input.code
}

export function UsedByItem({ line }: { readonly line: UsedByTableLine }): ReactNode {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'usedBySection':
      return (
        <span className="flex items-center gap-1 text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.usedBy.section')}
          <InfoHint side="top">{t('customize.usedBy.reverseHint')}</InfoHint>
        </span>
      )
    case 'usedByPending':
      return (
        <span role="status" className="text-xs text-foreground-subtle">
          {t('customize.assign.checking')}
        </span>
      )
    case 'usedByError':
      return (
        <span role="alert" className="text-xs text-danger break-words">
          {line.message}
        </span>
      )
    case 'usedByEntry':
      if (line.entry.kind === 'automation') {
        return (
          <div className="flex flex-col min-w-0">
            <span className="truncate text-xs">
              <Link
                to={buildEditorPath('automations', 'block', line.entry.blockId)}
                className="text-foreground hover:text-primary-text hover:underline"
                data-testid={`automation-link-${line.entry.blockId}`}
              >
                {line.entry.ownerName}
              </Link>
            </span>
            <span className="truncate text-caption text-foreground-subtle">
              {t('customize.usedBy.kind.automation')}
            </span>
          </div>
        )
      }
      return (
        <LinkedNameCell
          name={line.entry.ownerName}
          deviceId={line.entry.ownerDeviceId ?? 0}
          detail={t(`customize.usedBy.kind.${line.entry.kind}`)}
        >
          {line.entry.kind === 'triggered-by' && line.entry.sourceDeviceId !== undefined && (
            <TriggerHistory
              blockId={line.entry.blockId}
              sourceDeviceId={line.entry.sourceDeviceId}
            />
          )}
        </LinkedNameCell>
      )
  }
}

export function UsedByValue({ line }: { readonly line: UsedByTableLine }): ReactNode {
  if (line.kind !== 'usedByEntry') return null
  return <span className="text-xs text-foreground-subtle break-words">{line.entry.detail}</span>
}

export function UsedByButtons({
  line,
  state,
}: {
  readonly line: UsedByTableLine
  readonly state: UsedByState
}): ReactNode {
  const { t } = useTranslation()
  const confirmRemove = useConfirmRemove()
  if (line.kind !== 'usedByEntry') return null
  const { entry } = line
  // An automation is edited in its own editor; nothing to remove from here.
  if (entry.kind === 'automation') return null
  const run = async (): Promise<void> => {
    if (state.busy) return
    const accepted = await confirmRemove(
      t('customize.usedBy.removeFrom', {
        owner: entry.ownerName,
        device: state.device.name,
      }),
      false,
    )
    if (accepted) state.remove(entry)
  }
  return (
    <IconButton
      icon={X}
      variant="ghost"
      size="sm"
      aria-label={t('customize.assign.removeNamed', { name: entry.ownerName })}
      disabled={state.busy}
      onClick={(e) => {
        e.stopPropagation()
        void run()
      }}
    />
  )
}
