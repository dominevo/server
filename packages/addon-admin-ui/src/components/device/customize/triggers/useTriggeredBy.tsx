/**
 * "Triggered by", as rows of the Customize table: the linked triggers that
 * command this device, one row per source device. A row is stored as an
 * automation made from the built-in linked-trigger template; this hook is the
 * only place such an automation is created, changed or deleted. Every edit
 * lands in a local draft ({@link TriggerDraft}); Save writes the
 * {@link draftOps} once, each write carrying the stamp it read (D1098), and
 * Discard drops the draft. The table renders {@link TriggeredByState.lines}
 * through the cells of `TriggerRowCells`.
 */
import {
  builtinAutomationTemplate,
  type DeviceInfo,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerActionParams,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  ON_FOR_MAX_SECONDS,
  switchRunLimitOf,
  vocabTextFor,
  type TemplateActionValue,
  type TemplateInstance,
} from '@dominevo/types'
import {
  deviceTypeMetaOf,
  resolveDeviceLabel,
  useCoreBlocksCreate,
  useCoreBlocksDelete,
  useCoreBlocksListTemplateInstances,
  useCoreBlocksSetEnabled,
  useCoreBlocksUpdate,
  useDeviceNameIndex,
  useDeviceNameNouns,
  useUiText,
  useModalUrlFlag,
} from '@dominevo/ui-library'
import { type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AUDIO_ANALYSIS_CAP } from '../../../../pages/build/automation/audio-match-model'
import { EVENT_EMITTER_CAP } from '../../../../pages/build/automation/fired-model'
import { expandInstance } from '../../../../pages/build/templates/template-values'
import {
  type AssignmentCandidate,
  type CandidateDevice,
  candidateDetail,
  candidateFacts,
} from '../assignments/assignment-candidates'
import { useCapIndex } from '../assignments/use-cap-index'
import { vocabLocale } from '../../../../pages/build/flow/command-vocab'
import { deviceActions } from '../../../device-do-action/action-picker-model'
import { defaultActionOf } from '../../../device-do-action/default-action'
import { useDevicesBoundCaps } from '../../../device-do-action/use-device-bound-caps'
import type { AutomationDevice } from '../../../../pages/build/automation/automation-data'
import { useCandidateDevices } from '../assignments/use-source-candidates'
import { useDraftSection } from '../customize-draft'
import type { Known } from '../known'
import { useConfirmRemove } from '../use-confirm-remove'
import {
  editPickOf,
  MOTION_CAP,
  newTriggerParams,
  rowSourceKindOf,
  sourceKindsOf,
  type TriggerRow,
  triggerRows,
  type TriggerSourceKind,
  withConditions,
  withoutRow,
  withActionHold,
  withRowSource,
} from './linked-triggers-model'
import { TriggerDialog, type TriggerDialogInitial, type TriggerDialogResult } from './TriggerDialog'
import {
  draftOps,
  EMPTY_DRAFT,
  type TriggerDraft,
  withAdded,
  withEnabled,
  withParams,
  withRemoval,
  workingInstances,
} from './trigger-draft'

/** A source device's trigger as the table shows it: the stored row plus what the fleet knows of the source. */
export interface TriggerTableRow extends TriggerRow {
  readonly name: string | null
  readonly detail: string | null
  readonly type: string | null
}

export type TriggerNoticeTone = 'warning' | 'danger'

export type TriggerTableLine =
  | { readonly kind: 'triggerSection' }
  | { readonly kind: 'triggerPending' }
  | { readonly kind: 'triggerEmpty'; readonly onAdd?: () => void }
  | { readonly kind: 'triggerNotice'; readonly message: string; readonly tone: TriggerNoticeTone }
  | { readonly kind: 'triggerEntry'; readonly row: TriggerTableRow }

export function isTriggerLine(line: { readonly kind: string }): line is TriggerTableLine {
  return (
    line.kind === 'triggerSection' ||
    line.kind === 'triggerPending' ||
    line.kind === 'triggerEmpty' ||
    line.kind === 'triggerNotice' ||
    line.kind === 'triggerEntry'
  )
}

export interface TriggeredByState {
  /** Nothing while this device cannot be commanded and has no trigger. */
  readonly lines: readonly TriggerTableLine[]
  /** The device can be commanded and the triggers are read: "+ Add" offers a trigger. */
  readonly canAdd: boolean
  readonly busy: boolean
  /** The most the target may be held on for. */
  readonly maxOnForSeconds: number
  readonly openAdd: () => void
  readonly openEdit: (row: TriggerTableRow) => void
  /** What the row's action reads as: the vocabulary label, or the action id when not offered. */
  readonly actionLabelOf: (action: TemplateActionValue) => string
  readonly setEnabled: (row: TriggerTableRow, enabled: boolean) => void
  /** Asks first, then drops the source from the draft. */
  readonly unlink: (row: TriggerTableRow) => void
  readonly dialog: ReactNode
}

/** What an edit of a stored trigger writes: its code, nothing else. */
interface TriggerCodePatch {
  readonly code: string | undefined
}

type TriggerDialogState =
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly row: TriggerTableRow }

type TriggerDialogKey =
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly rowKey: string }

const TRIGGER_ADD_VALUE = 'trigger:add'
const TRIGGER_EDIT_PREFIX = 'trigger:edit:'

function parseTriggerDialogKey(value: string | null): TriggerDialogKey | null {
  if (value === TRIGGER_ADD_VALUE) return { kind: 'add' }
  if (value !== null && value.startsWith(TRIGGER_EDIT_PREFIX)) {
    return { kind: 'edit', rowKey: value.slice(TRIGGER_EDIT_PREFIX.length) }
  }
  return null
}

function triggerDialogValue(state: TriggerDialogState): string {
  return state.kind === 'add' ? TRIGGER_ADD_VALUE : `${TRIGGER_EDIT_PREFIX}${state.row.key}`
}

/**
 * What a source device may carry: events it fires, motion it reports, or audio analysis
 * active on a camera (which is what lets it be a "sound" source). A camera needs none
 * of them to be a detection source.
 */
const SOURCE_CAPS: readonly string[] = [EVENT_EMITTER_CAP, MOTION_CAP, AUDIO_ANALYSIS_CAP]

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The stamp a write on `blockId` carries. A block this table did not read is refused, never written blind. */
function stampOf(
  stamps: ReadonlyMap<string, number>,
  blockId: string,
  notRead: string,
): { readonly expectedUpdatedAt: number } {
  const stamp = stamps.get(blockId)
  if (stamp === undefined) throw new Error(notRead)
  return { expectedUpdatedAt: stamp }
}

export function useTriggeredBy(device: DeviceInfo): TriggeredByState {
  const { t, i18n } = useTranslation()
  const uiText = useUiText()
  const nameIndex = useDeviceNameIndex()
  const nameNouns = useDeviceNameNouns()
  const [draft, setDraft] = useState<TriggerDraft>(EMPTY_DRAFT)
  /** The one dialog: absent, a new trigger, or the row being edited. */
  // URL-owned (`?dlg=trigger:add` / `?dlg=trigger:edit:<rowKey>`): Back closes the dialog.
  const dialogModal = useModalUrlFlag('dlg')
  const dialogKey = parseTriggerDialogKey(dialogModal.value)
  const setDialogState = (next: TriggerDialogState | null): void => {
    if (next === null) dialogModal.close()
    else dialogModal.openModal(triggerDialogValue(next))
  }
  const confirmRemove = useConfirmRemove()
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const instances = useCoreBlocksListTemplateInstances({
    templateId: LINKED_TRIGGER_TEMPLATE_ID,
    deviceId: device.id,
  })
  const targetCaps = useDevicesBoundCaps([device.id])
  const stored = instances.data?.instances ?? []
  const working = workingInstances(stored, draft)
  const read = instances.data === undefined ? null : triggerRows(working)
  const shown = read !== null && (read.rows.length > 0 || read.unreadable.length > 0)
  const fleet = useCandidateDevices(dialogKey !== null || shown)
  const sourceCaps = useCapIndex(SOURCE_CAPS, dialogKey !== null)
  const create = useCoreBlocksCreate()
  const update = useCoreBlocksUpdate()
  const remove = useCoreBlocksDelete()
  const setEnabledMutation = useCoreBlocksSetEnabled()

  // What this device offers, answered by its bindings: not read yet is `null`, never "nothing" (D315).
  const offered =
    targetCaps.data === undefined
      ? null
      : deviceActions({
          id: device.id,
          type: device.type,
          caps: targetCaps.data.get(device.id) ?? [],
        })
  const commandable = offered !== null && offered.length > 0
  const targetDevices: readonly AutomationDevice[] = [
    { id: device.id, name: device.name, stableId: device.stableId, type: device.type },
  ]
  const maxOnForSeconds = Math.min(
    ON_FOR_MAX_SECONDS,
    switchRunLimitOf(device.type, device.role).maxSeconds,
  )
  const actionLabelOf = (action: TemplateActionValue): string => {
    const found = offered?.find((a) => a.id === action.actionId)
    return found === undefined
      ? action.actionId
      : vocabTextFor(vocabLocale(i18n.language)).text(found.label)
  }
  const ops = draftOps(stored, draft)
  const saveRef = useRef<() => Promise<string | null>>(async () => null)
  useDraftSection('triggers', {
    label: t('customize.triggers.title'),
    pendingCount: ops.length,
    save: () => saveRef.current(),
    discard: () => {
      setRefusal(null)
      setDraft(EMPTY_DRAFT)
    },
  })

  const instanceOf = (blockId: string): TemplateInstance | undefined =>
    working.find((i) => i.blockId === blockId)
  const fleetById = new Map<number, CandidateDevice>(
    fleet.kind === 'known' ? fleet.value.map((d) => [d.id, d]) : [],
  )
  /** The common device label (parent, noun), as every other device list shows it. */
  const labelOf = (d: CandidateDevice): string =>
    resolveDeviceLabel(
      {
        id: d.id,
        name: d.name,
        type: d.type,
        stableId: d.stableId,
        role: d.role ?? null,
        parentDeviceId: d.parentDeviceId ?? null,
        location: d.location,
        primaryChildEntityId: d.primaryChildEntityId ?? null,
        primaryChildPreference: d.primaryChildPreference ?? null,
      },
      'compact',
      nameIndex,
      nameNouns,
    )
  const rows: readonly TriggerTableRow[] = (read?.rows ?? []).map((row) => {
    const known = fleetById.get(row.deviceId)
    return {
      ...row,
      name: known === undefined ? null : labelOf(known),
      type: known?.type ?? null,
      detail: known === undefined ? null : candidateDetail(known.integration, known.location),
    }
  })
  const editedRow =
    dialogKey?.kind === 'edit' ? rows.find((row) => row.key === dialogKey.rowKey) : undefined
  const dialogState: TriggerDialogState | null =
    dialogKey === null
      ? null
      : dialogKey.kind === 'add'
        ? { kind: 'add' }
        : editedRow === undefined
          ? null
          : { kind: 'edit', row: editedRow }
  // The devices already a source stay out, except the one being edited: it may keep itself.
  const sourceIds = new Set(
    (read?.rows ?? []).flatMap((r) =>
      dialogKey?.kind === 'edit' && dialogKey.rowKey === r.key ? [] : [r.deviceId],
    ),
  )

  const candidates: Known<readonly AssignmentCandidate[]> =
    fleet.kind !== 'known'
      ? fleet
      : sourceCaps.kind !== 'known'
        ? sourceCaps
        : {
            kind: 'known',
            value: fleet.value
              .filter(
                (d) =>
                  d.id !== device.id &&
                  !sourceIds.has(d.id) &&
                  sourceKindsOf(d.type, sourceCaps.value.get(d.id) ?? []).length > 0,
              )
              .map((d) => ({
                deviceId: d.id,
                ref: { addonId: d.addonId, stableId: d.stableId },
                name: labelOf(d),
                detail: candidateDetail(d.integration, d.location),
                meta: deviceTypeMetaOf(d.type, uiText).label,
                ...candidateFacts(d),
                caps: sourceCaps.value.get(d.id) ?? [],
                value: null,
              })),
          }

  const blockOf = (params: LinkedTriggerActionParams, name: string, enabled: boolean) => {
    const template = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
    if (template === undefined) throw new Error(t('customize.triggers.templateMissing'))
    const block = expandInstance(
      LINKED_TRIGGER_TEMPLATE_ID,
      template.payload,
      linkedTriggerActionValues(params),
      name,
      enabled,
    )
    if (!block.ok) throw new Error(block.problems.map((p) => p.detail).join('; '))
    return block.input
  }

  // An edit owns the recipe only: the update is partial, so the block's name, tags,
  // integration and placement stay as stored.
  const codeOf = (instance: TemplateInstance): TriggerCodePatch => {
    const params = linkedTriggerActionParamsOf(instance.values)
    if (params === null) throw new Error(t('customize.triggers.unreadableOne'))
    return { code: blockOf(params, instance.name, instance.enabled).code }
  }

  /** Every pending change, written once. A refusal keeps the draft and is shown. */
  const saveAll = async (): Promise<string | null> => {
    if (busy) return t('customize.saveInFlight')
    setBusy(true)
    setRefusal(null)
    try {
      // Each write names the stamp it read and hands the next write on the same block the
      // stamp it returned (D1098): an edit followed by a toggle is two writes of one block.
      const stamps = new Map<string, number>(stored.map((i) => [i.blockId, i.updatedAt]))
      for (const op of ops) {
        if (op.kind === 'delete') {
          await remove.mutateAsync({
            blockId: op.blockId,
            ...stampOf(stamps, op.blockId, t('customize.triggers.notRead')),
          })
        } else if (op.kind === 'update') {
          const saved = await update.mutateAsync({
            blockId: op.instance.blockId,
            block: codeOf(op.instance),
            ...stampOf(stamps, op.instance.blockId, t('customize.triggers.notRead')),
          })
          stamps.set(op.instance.blockId, saved.block.updatedAt)
        } else if (op.kind === 'enable') {
          const saved = await setEnabledMutation.mutateAsync({
            blockId: op.blockId,
            enabled: op.enabled,
            ...stampOf(stamps, op.blockId, t('customize.triggers.notRead')),
          })
          stamps.set(op.blockId, saved.block.updatedAt)
        } else {
          const params = linkedTriggerActionParamsOf(op.instance.values)
          if (params === null) throw new Error(t('customize.triggers.unreadableOne'))
          await create.mutateAsync({
            block: blockOf(params, op.instance.name, op.instance.enabled),
          })
          setDraft((d) => ({
            ...d,
            added: d.added.filter((a) => a.blockId !== op.instance.blockId),
          }))
        }
      }
      await instances.refetch()
      setDraft(EMPTY_DRAFT)
      return null
    } catch (err: unknown) {
      await instances.refetch()
      return messageOf(err)
    } finally {
      setBusy(false)
    }
  }

  saveRef.current = saveAll

  const edit = (instance: TemplateInstance, params: LinkedTriggerActionParams | null): void => {
    if (params === null) {
      setRefusal(t('customize.triggers.unreadableOne'))
      return
    }
    setDraft((d) => withParams(d, instance, params))
  }

  const kindsOf = (deviceId: number): readonly TriggerSourceKind[] =>
    sourceKindsOf(
      fleetById.get(deviceId)?.type ?? null,
      sourceCaps.kind === 'known' ? (sourceCaps.value.get(deviceId) ?? []) : [],
    )

  /** What an edit of a row starts the dialog from: its source, conditions and limits as stored. */
  const initialOf = (row: TriggerTableRow): TriggerDialogInitial => ({
    deviceId: row.deviceId,
    kind: rowSourceKindOf(row.filter),
    filter: row.filter,
    pick: editPickOf(instanceOf(row.blockId), row.deviceId),
    classes: row.filter.kind === 'detection' ? row.filter.classes : [],
    condition: row.condition,
    action: row.action,
    onForSeconds: row.onForSeconds,
  })

  /** A new trigger from the dialog: the source's defaults, then what the operator changed. */
  const addTrigger = (result: TriggerDialogResult): void => {
    const fresh = newTriggerParams(device.id, result.deviceId, result.action, result.kind)
    if (fresh === null) {
      setRefusal(t('customize.triggers.notCommandable'))
      return
    }
    const source =
      candidates.kind === 'known'
        ? candidates.value.find((c) => c.deviceId === result.deviceId)
        : undefined
    const base: Omit<TemplateInstance, 'blockId'> = {
      name: t('customize.triggers.blockName', {
        source: source?.name ?? `#${String(result.deviceId)}`,
        target: device.name,
      }),
      enabled: true,
      updatedAt: 0,
      templateId: LINKED_TRIGGER_TEMPLATE_ID,
      values: linkedTriggerActionValues(fresh),
    }
    const params = withConditions({ ...base, blockId: '' }, result.deviceId, result)
    if (params === null) {
      setRefusal(t('customize.triggers.unreadableOne'))
      return
    }
    setRefusal(null)
    const held = withActionHold(params, result.action, result.onForSeconds)
    setDraft((d) => withAdded(d, { ...base, values: linkedTriggerActionValues(held) }))
  }

  /** An edit: the source swapped when it changed, the conditions the operator touched, the limits. */
  const editTrigger = (row: TriggerTableRow, result: TriggerDialogResult): void => {
    const instance = instanceOf(row.blockId)
    if (instance === undefined) return
    const moved = withRowSource(
      instance,
      row.deviceId,
      result.deviceId,
      rowSourceKindOf(row.filter),
      result.kind,
    )
    const params =
      moved === null
        ? null
        : withConditions(
            { ...instance, values: linkedTriggerActionValues(moved) },
            result.deviceId,
            result,
          )
    if (params === null) {
      setRefusal(t('customize.triggers.unreadableOne'))
      return
    }
    setRefusal(null)
    edit(instance, withActionHold(params, result.action, result.onForSeconds))
  }

  const saveDialog = (result: TriggerDialogResult): void => {
    const open = dialogState
    setDialogState(null)
    if (open?.kind === 'add') addTrigger(result)
    else if (open?.kind === 'edit') editTrigger(open.row, result)
  }

  const unlink = (row: TriggerTableRow): void => {
    const instance = instanceOf(row.blockId)
    if (instance === undefined) return
    void confirmRemove(row.name ?? `#${String(row.deviceId)}`, false).then((accepted) => {
      if (accepted) setDraft((d) => withRemoval(d, instance, withoutRow(instance, row.deviceId)))
    })
  }

  // A device nothing can command lists the section only for triggers it already has.
  const visible = commandable || shown
  const notices: readonly TriggerTableLine[] = [
    ...(fleet.kind === 'unknown'
      ? [
          {
            kind: 'triggerNotice' as const,
            tone: 'warning' as const,
            message: t('customize.assign.devicesUnreadable', { reason: fleet.reason }),
          },
        ]
      : []),
    ...(read !== null && read.unreadable.length > 0
      ? [
          {
            kind: 'triggerNotice' as const,
            tone: 'warning' as const,
            message: t('customize.triggers.unreadable', {
              names: read.unreadable.map((u) => u.name).join(', '),
            }),
          },
        ]
      : []),
    ...(refusal === null
      ? []
      : [{ kind: 'triggerNotice' as const, tone: 'danger' as const, message: refusal }]),
  ]
  const body: readonly TriggerTableLine[] =
    read === null
      ? [
          instances.status === 'error'
            ? {
                kind: 'triggerNotice',
                tone: 'warning',
                message: t('customize.assign.unknown', { reason: instances.error.message }),
              }
            : { kind: 'triggerPending' },
        ]
      : [
          ...notices,
          ...(rows.length === 0
            ? [
                {
                  kind: 'triggerEmpty' as const,
                  ...(visible && commandable && !busy
                    ? { onAdd: () => setDialogState({ kind: 'add' }) }
                    : {}),
                },
              ]
            : rows.map((row) => ({ kind: 'triggerEntry' as const, row }))),
        ]
  const lines: readonly TriggerTableLine[] = visible ? [{ kind: 'triggerSection' }, ...body] : []

  return {
    lines,
    canAdd: visible && read !== null && commandable && !busy,
    busy,
    maxOnForSeconds,
    openAdd: () => setDialogState({ kind: 'add' }),
    openEdit: (row) => setDialogState({ kind: 'edit', row }),
    actionLabelOf,
    setEnabled: (row, enabled) => {
      const instance = instanceOf(row.blockId)
      if (instance !== undefined) setDraft((d) => withEnabled(d, instance, enabled))
    },
    unlink,
    dialog:
      dialogState === null ? null : (
        <TriggerDialog
          title={
            dialogState.kind === 'add'
              ? t('customize.triggers.addTitle')
              : t('customize.triggers.editTitle', {
                  name: dialogState.row.name ?? `#${String(dialogState.row.deviceId)}`,
                })
          }
          candidates={candidates}
          kindsOf={kindsOf}
          targetDevices={targetDevices}
          defaultActionFor={(kind) =>
            offered === null ? null : defaultActionOf(offered, kind === 'emitter')
          }
          maxOnForSeconds={maxOnForSeconds}
          initial={dialogState.kind === 'edit' ? initialOf(dialogState.row) : null}
          busy={busy}
          onSave={saveDialog}
          onClose={() => setDialogState(null)}
        />
      ),
  }
}
