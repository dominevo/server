/**
 * The linked triggers of a device, seen from both ends, as rows of the Customize
 * table: "Triggered by" lists the ones that command it, one row per source
 * device; "Controls" lists the ones its own events fire, one row per commanded
 * device (D1251). A row is stored as an automation made from the built-in
 * linked-trigger template; this hook is the only place such an automation is
 * created, changed or deleted. Every edit of either section lands in ONE local
 * draft ({@link TriggerDraft}); Save writes each automation once, from the side
 * `link-sides` names, and Discard drops the draft. The table renders the lines
 * through the cells of `TriggerRowCells`.
 */
import {
  type DeviceInfo,
  findVocabAction,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerActionParams,
  linkedTriggerActionParamsOf,
  type TemplateInstance,
  vocabTextFor,
  vocabularyActionsForDevice,
} from '@dominevo/types'
import { useCoreBlocksListTemplateInstances, useModalUrlFlag } from '@dominevo/ui-library'
import { type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { vocabLocale } from '../../../../pages/build/flow/command-vocab'
import { deviceActions } from '../../../device-do-action/action-picker-model'
import { useDevicesBoundCaps } from '../../../device-do-action/use-device-bound-caps'
import { candidateDetail } from '../assignments/assignment-candidates'
import { useDraftSection } from '../customize-draft'
import { useConfirmRemove } from '../use-confirm-remove'
import {
  type LinkSideState,
  SIDE_LINES,
  type TriggerTableLine,
  type TriggerTableRow,
} from './link-lines'
import {
  type LinkReads,
  type LinkSide,
  linkDialogValue,
  parseLinkDialogKey,
  sideOps,
  sideRows,
  sourceCountOf,
  storedLinks,
  withoutSide,
} from './link-sides'
import { linkValues } from './link-values'
import {
  editPickOf,
  newTriggerParams,
  rowSourceKindOf,
  sourceKindsOf,
  type TriggerRow,
  type TriggerSourceKind,
  withActionHold,
  withConditions,
  withoutRow,
  withRowSource,
} from './linked-triggers-model'
import {
  type LinkTargetDevice,
  type LinkTogether,
  TriggerDialog,
  type TriggerDialogInitial,
  type TriggerDialogResult,
} from './TriggerDialog'
import { canCloseCircle, endlessLoopOf, followersOf, hasUnknownResult } from './link-loops'
import { STATE_CAPS, stateOriginText } from './state-origin-model'
import {
  EMPTY_DRAFT,
  type LandedOp,
  type TriggerDraft,
  withAdded,
  withEnabled,
  withoutLanded,
  withParams,
  withRemoval,
  workingInstances,
} from './trigger-draft'
import { SOURCE_CAPS, useLinkDevices } from './use-link-devices'
import { useWriteLinks } from './use-link-save'

export interface DeviceLinks {
  readonly triggeredBy: LinkSideState
  readonly controls: LinkSideState
}

/** The draft section, title and dialog titles of each side. */
const SIDE_TEXT = {
  target: {
    section: 'triggers',
    title: 'customize.triggers.title',
    addTitle: 'customize.triggers.addTitle',
    editTitle: 'customize.triggers.editTitle',
  },
  source: {
    section: 'controls',
    title: 'customize.controls.title',
    addTitle: 'customize.controls.addTitle',
    editTitle: 'customize.controls.editTitle',
  },
} as const

type PerSide<T> = Readonly<Record<LinkSide, T>>
const NEITHER: PerSide<boolean> = { target: false, source: false }
const NO_REFUSAL: PerSide<string | null> = { target: null, source: null }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useDeviceLinks(device: DeviceInfo): DeviceLinks {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState<TriggerDraft>(EMPTY_DRAFT)
  const [busyOf, setBusyOf] = useState(NEITHER)
  const [refusalOf, setRefusalOf] = useState(NO_REFUSAL)
  const confirmRemove = useConfirmRemove()
  const writeLinks = useWriteLinks()
  // The one dialog, URL-owned (`?dlg=trigger:add`, `?dlg=control:edit:<rowKey>`): Back closes it.
  const dialogModal = useModalUrlFlag('dlg')
  const dialogKey = parseLinkDialogKey(dialogModal.value)

  const commanding = useCoreBlocksListTemplateInstances({
    templateId: LINKED_TRIGGER_TEMPLATE_ID,
    deviceId: device.id,
  })
  // The hub filters by the commanded device only: the links this device fires are read from all.
  const all = useCoreBlocksListTemplateInstances({ templateId: LINKED_TRIGGER_TEMPLATE_ID })
  const reads: LinkReads = {
    deviceId: device.id,
    commanding: commanding.data?.instances,
    all: all.data?.instances,
  }
  const stored = storedLinks(reads)
  const working = workingInstances(stored, draft)
  const readOf = {
    target: sideRows(reads, draft, 'target'),
    source: sideRows(reads, draft, 'source'),
  }
  const listed = (side: LinkSide): boolean => {
    const read = readOf[side]
    return read !== null && (read.rows.length > 0 || read.unreadable.length > 0)
  }
  const devices = useLinkDevices({
    deviceId: device.id,
    dialog: dialogKey?.side ?? null,
    listed: listed('target') || listed('source'),
  })

  // What this device offers and fires, answered by its bindings: not read yet is `null`, never "nothing" (D315).
  const boundCaps = useDevicesBoundCaps([device.id])
  const ownCaps = boundCaps.data === undefined ? null : (boundCaps.data.get(device.id) ?? [])
  const offered =
    ownCaps === null ? null : deviceActions({ id: device.id, type: device.type, caps: ownCaps })
  const ownKinds: readonly TriggerSourceKind[] =
    ownCaps === null
      ? []
      : sourceKindsOf(
          device.type,
          ownCaps.filter((cap) => SOURCE_CAPS.includes(cap)),
          ownCaps.some((cap) => STATE_CAPS.includes(cap)),
        )
  const locale = vocabLocale(i18n.language)
  const canBe: PerSide<boolean> = {
    target: offered !== null && offered.length > 0,
    source: ownKinds.length > 0,
  }

  /** A device as its words need it: name, type and role; null while the fleet has not answered with it. */
  const targetOf = (id: number): LinkTargetDevice | null => {
    const found = id === device.id ? device : devices.find(id)
    return found === undefined
      ? null
      : {
          id: found.id,
          name: found.name,
          stableId: found.stableId,
          type: found.type,
          role: found.role ?? null,
        }
  }

  const instanceOf = (blockId: string): TemplateInstance | undefined =>
    working.find((i) => i.blockId === blockId)
  const paramsOf = (blockId: string): LinkedTriggerActionParams | null => {
    const instance = instanceOf(blockId)
    return instance === undefined ? null : linkedTriggerActionParamsOf(instance.values)
  }
  const tableRow = (side: LinkSide, row: TriggerRow): TriggerTableRow => {
    const params = paramsOf(row.blockId)
    const otherDeviceId =
      side === 'target' ? row.deviceId : (params?.targetDeviceId ?? row.deviceId)
    const known = devices.find(otherDeviceId)
    const source = targetOf(row.deviceId)
    return {
      ...row,
      stateText:
        row.filter.kind !== 'state'
          ? null
          : stateOriginText(
              row.filter.origin,
              source ?? { name: `#${String(row.deviceId)}`, type: null, role: null },
              locale,
            ),
      otherDeviceId,
      name: known === undefined ? null : devices.labelOf(known),
      type: known?.type ?? null,
      detail: known === undefined ? null : candidateDetail(known.integration, known.location),
      otherSources: params === null ? 0 : sourceCountOf(params) - 1,
    }
  }
  const rowsOf: PerSide<readonly TriggerTableRow[]> = {
    target: (readOf.target?.rows ?? []).map((row) => tableRow('target', row)),
    source: (readOf.source?.rows ?? []).map((row) => tableRow('source', row)),
  }
  const nameOf = (row: TriggerTableRow): string => row.name ?? `#${String(row.otherDeviceId)}`

  const setRefusal = (side: LinkSide, message: string | null): void =>
    setRefusalOf((prev) => ({ ...prev, [side]: message }))

  /** Every pending change of one side, written once. A refusal keeps what did not land and is shown. */
  const save = async (side: LinkSide): Promise<string | null> => {
    if (busyOf[side]) return t('customize.saveInFlight')
    setBusyOf((prev) => ({ ...prev, [side]: true }))
    setRefusal(side, null)
    const landed: LandedOp[] = []
    const refetch = () => Promise.all([commanding.refetch(), all.refetch()])
    try {
      await writeLinks(sideOps(reads, draft, side), (op) => landed.push(op))
      await refetch()
      setDraft((d) => withoutSide(reads, d, side))
      return null
    } catch (err: unknown) {
      await refetch()
      setDraft((d) => withoutLanded(d, landed))
      return messageOf(err)
    } finally {
      setBusyOf((prev) => ({ ...prev, [side]: false }))
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save
  const draftSection = (side: LinkSide) => ({
    label: t(SIDE_TEXT[side].title),
    pendingCount: sideOps(reads, draft, side).length,
    save: () => saveRef.current(side),
    discard: () => {
      setRefusal(side, null)
      setDraft((d) => withoutSide(reads, d, side))
    },
  })
  useDraftSection(SIDE_TEXT.target.section, draftSection('target'))
  useDraftSection(SIDE_TEXT.source.section, draftSection('source'))

  /** What a new link from the dialog stores: the source's defaults, then what the operator changed. */
  const addedParams = (
    fresh: LinkedTriggerActionParams,
    result: TriggerDialogResult,
  ): LinkedTriggerActionParams | null => {
    const values = linkValues(fresh)
    const base: TemplateInstance = {
      blockId: '',
      name: '',
      enabled: true,
      updatedAt: 0,
      templateId: LINKED_TRIGGER_TEMPLATE_ID,
      values,
    }
    const params = withConditions(base, result.deviceId, result)
    return params === null
      ? null
      : withActionHold(
          params,
          result.action,
          result.onForSeconds,
          result.onForAreaEmpty,
          result.onForSourceEnds,
        )
  }

  /** What an edit stores: the device swapped when it changed, the conditions touched, the limits. */
  const editedParams = (
    instance: TemplateInstance,
    from: number,
    fromKind: TriggerSourceKind,
    result: TriggerDialogResult,
  ): LinkedTriggerActionParams | null => {
    const moved = withRowSource(instance, from, result.deviceId, fromKind, result.kind)
    if (moved === null) return null
    const values = linkValues(moved)
    const params = withConditions({ ...instance, values }, result.deviceId, result)
    if (params === null) return null
    const held = withActionHold(
      params,
      result.action,
      result.onForSeconds,
      result.onForAreaEmpty,
      result.onForSourceEnds,
    )
    return { ...held, targetDeviceId: result.targetDeviceId }
  }

  /** What the link in the dialog does with the links read so far, the drafted ones included. */
  const togetherOf = (
    edited: TriggerTableRow | undefined,
    result: TriggerDialogResult,
    opened: TemplateInstance | null,
  ): LinkTogether => {
    const fresh = newTriggerParams(
      result.targetDeviceId,
      result.deviceId,
      result.action,
      result.kind,
    )
    const params =
      edited === undefined || opened === null
        ? fresh === null
          ? null
          : addedParams(fresh, result)
        : editedParams(opened, edited.deviceId, rowSourceKindOf(edited.filter), result)
    if (params === null || !canCloseCircle(params)) return { kind: 'apart' }
    // the page reads its own links apart; a circle may close through a link of another device
    if (all.status !== 'success') {
      return { kind: 'unchecked', failed: all.status === 'error' && !all.isFetching }
    }
    const others = working.flatMap((instance) => {
      const other =
        instance.blockId === edited?.blockId ? null : linkedTriggerActionParamsOf(instance.values)
      return other === null ? [] : [other]
    })
    const circle = endlessLoopOf(params, others)
    if (circle.length > 0) return { kind: 'endless', names: circle.map(linkNameOf) }
    const followers = followersOf(params, others)
    return followers.length === 0
      ? { kind: 'apart' }
      : { kind: 'follow', unknownResult: [params, ...followers].some(hasUnknownResult) }
  }

  const linkNameOf = (id: number): string => {
    if (id === device.id) return device.name
    const known = devices.find(id)
    return known === undefined ? `#${String(id)}` : devices.labelOf(known)
  }

  /** A new link from the dialog. */
  const addLink = (side: LinkSide, result: TriggerDialogResult): void => {
    const { targetDeviceId, deviceId } = result
    const fresh = newTriggerParams(targetDeviceId, deviceId, result.action, result.kind)
    if (fresh === null) {
      setRefusal(side, t('customize.triggers.notCommandable'))
      return
    }
    const params = addedParams(fresh, result)
    if (params === null) {
      setRefusal(side, t('customize.triggers.unreadableOne'))
      return
    }
    setRefusal(side, null)
    const added: Omit<TemplateInstance, 'blockId'> = {
      name: t('customize.triggers.blockName', {
        source: linkNameOf(deviceId),
        target: linkNameOf(targetDeviceId),
      }),
      enabled: true,
      updatedAt: 0,
      templateId: LINKED_TRIGGER_TEMPLATE_ID,
      values: linkValues(params),
    }
    setDraft((d) => withAdded(d, added))
  }

  /** An edit: the device swapped when it changed, the conditions the operator touched, the limits. */
  const editLink = (
    side: LinkSide,
    row: TriggerTableRow,
    instance: TemplateInstance,
    result: TriggerDialogResult,
  ): void => {
    const params = editedParams(instance, row.deviceId, rowSourceKindOf(row.filter), result)
    if (params === null) {
      setRefusal(side, t('customize.triggers.unreadableOne'))
      return
    }
    setRefusal(side, null)
    setDraft((d) => withParams(d, instance, params))
  }

  const unlink = (row: TriggerTableRow): void => {
    const instance = instanceOf(row.blockId)
    if (instance === undefined) return
    void confirmRemove(nameOf(row), false).then((accepted) => {
      if (accepted) setDraft((d) => withRemoval(d, instance, withoutRow(instance, row.deviceId)))
    })
  }

  const actionLabelOf = (side: LinkSide, row: TriggerTableRow): string => {
    const { actionId } = row.action
    const cap = findVocabAction(actionId)?.cap
    const actions =
      side === 'target'
        ? (offered ?? [])
        : cap === undefined
          ? []
          : vocabularyActionsForDevice([cap], row.type ?? undefined)
    const found = actions.find((a) => a.id === actionId)
    return found === undefined ? actionId : vocabTextFor(locale).text(found.label)
  }

  const linesOf = (side: LinkSide): readonly TriggerTableLine[] => {
    const read = readOf[side]
    const query = side === 'target' ? commanding : all
    const failed = query.status === 'error' ? query.error.message : null
    // Without a link, a device that cannot be on this side lists it only to say its links could not be read.
    if (!canBe[side] && !listed(side) && (side === 'target' || failed === null)) return []
    const notice = (tone: 'warning' | 'danger', message: string): TriggerTableLine => ({
      kind: 'triggerNotice',
      side,
      tone,
      message,
    })
    const { header, empty } = SIDE_LINES[side]
    if (read === null) {
      return [
        header,
        failed === null
          ? { kind: 'triggerPending', side }
          : notice('warning', t('customize.assign.unknown', { reason: failed })),
      ]
    }
    const refusal = refusalOf[side]
    const unreadable = read.unreadable.map((u) => u.name).join(', ')
    return [
      header,
      ...(devices.fleet.kind === 'unknown'
        ? [
            notice(
              'warning',
              t('customize.assign.devicesUnreadable', { reason: devices.fleet.reason }),
            ),
          ]
        : []),
      ...(read.unreadable.length > 0
        ? [notice('warning', t('customize.triggers.unreadable', { names: unreadable }))]
        : []),
      ...(refusal === null ? [] : [notice('danger', refusal)]),
      ...(rowsOf[side].length === 0
        ? [empty]
        : rowsOf[side].map((row) => ({ kind: 'triggerEntry' as const, side, row }))),
    ]
  }

  /** What an edit of a row starts the dialog from: its source, conditions and limits as stored. */
  const initialOf = (row: TriggerTableRow, instance: TemplateInstance): TriggerDialogInitial => ({
    instance,
    deviceId: row.deviceId,
    targetDeviceId: paramsOf(row.blockId)?.targetDeviceId ?? device.id,
    otherSources: row.otherSources,
    kind: rowSourceKindOf(row.filter),
    filter: row.filter,
    pick: editPickOf(instance, row.deviceId),
    classes: row.filter.kind === 'detection' ? row.filter.classes : [],
    area: row.area,
    condition: row.condition,
    action: row.action,
    onForSeconds: row.onForSeconds,
    onForAreaEmpty: row.onForAreaEmpty,
    onForSourceEnds: row.onForSourceEnds,
  })

  const busy = busyOf.target || busyOf.source
  const dialogOf = (side: LinkSide): ReactNode => {
    if (dialogKey === null || dialogKey.side !== side) return null
    const edited =
      dialogKey.kind === 'edit'
        ? rowsOf[side].find((row) => row.key === dialogKey.rowKey)
        : undefined
    const editedInstance = edited === undefined ? undefined : instanceOf(edited.blockId)
    if (dialogKey.kind === 'edit' && editedInstance === undefined) return null
    // The devices already linked stay out, except the one being edited: it may keep itself.
    // A source with a two-state reading may start several links to one device: one on each edge.
    const several = side === 'source' && ownKinds.includes('state')
    const linked = new Set(
      several
        ? []
        : rowsOf[side].filter((row) => row.key !== edited?.key).map((row) => row.otherDeviceId),
    )
    return (
      <TriggerDialog
        key={linkDialogValue(dialogKey)}
        title={
          edited === undefined
            ? t(SIDE_TEXT[side].addTitle)
            : t(SIDE_TEXT[side].editTitle, { name: nameOf(edited) })
        }
        side={side}
        device={device}
        candidates={devices.candidatesFor(side, linked)}
        kindsOf={(id) => (id === device.id ? ownKinds : devices.kindsOf(id))}
        targetOf={targetOf}
        togetherOf={(result, opened) => togetherOf(edited, result, opened)}
        onReadLinksAgain={() => void all.refetch()}
        initial={
          edited === undefined || editedInstance === undefined
            ? null
            : initialOf(edited, editedInstance)
        }
        busy={busy}
        onSave={(result, opened) => {
          dialogModal.close()
          if (edited === undefined || opened === null) addLink(side, result)
          else editLink(side, edited, opened, result)
        }}
        onClose={() => dialogModal.close()}
      />
    )
  }

  const sideState = (side: LinkSide): LinkSideState => ({
    lines: linesOf(side),
    canAdd: canBe[side] && readOf[side] !== null && !busy,
    busy,
    openAdd: () => dialogModal.openModal(linkDialogValue({ side, kind: 'add' })),
    openEdit: (row) =>
      dialogModal.openModal(linkDialogValue({ side, kind: 'edit', rowKey: row.key })),
    actionLabelOf: (row) => actionLabelOf(side, row),
    setEnabled: (row, enabled) => {
      const instance = instanceOf(row.blockId)
      if (instance !== undefined) setDraft((d) => withEnabled(d, instance, enabled))
    },
    unlink,
    dialog: dialogOf(side),
  })

  return { triggeredBy: sideState('target'), controls: sideState('source') }
}
