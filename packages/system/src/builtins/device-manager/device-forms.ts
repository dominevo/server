/**
 * The forms of a device (planning#1459): what a provider listed, the one in force,
 * and the operator's pick. The pick is stored on the device row (`formChoice`) and a
 * register never changes it. A form that folds a child is judged by the same dry run
 * and applied by the same pass as the automatic fold; nothing here applies anything of
 * its own.
 */
import {
  CONTAINER_FORM_KEY,
  type ContainerFoldReport,
  type DeviceForms,
  type SetDeviceFormResult,
  withContainerForm,
} from '@dominevo/types'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'

const APPLIED_STATUSES: ReadonlySet<ContainerFoldReport['status']> = new Set([
  'applied',
  'reload-pending',
  'already-applied',
])

const MOVE_BACK = 'it already is that form; moving it back is a separate step (planning#1462)'

function refused(
  choice: string | null,
  refusals: readonly string[],
  report: ContainerFoldReport | null = null,
): SetDeviceFormResult {
  return { status: 'refused', choice, refusals: [...refusals], report }
}

export async function getDeviceForms(
  pctx: ProviderContext,
  input: { readonly deviceId: number },
): Promise<DeviceForms | null> {
  const row = await pctx.metaStore.rows.get(input.deviceId)
  const options = row?.meta.formOptions
  if (row === null || row === undefined || options === undefined) return null
  const applied = row.meta.fold?.appliedAt !== undefined
  return {
    forms: withContainerForm(options.forms),
    automatic: options.automatic,
    current: applied ? (row.meta.fold?.primaryChildKey ?? CONTAINER_FORM_KEY) : CONTAINER_FORM_KEY,
    choice: row.meta.formChoice ?? null,
    changeable: !applied,
    reason: applied ? MOVE_BACK : null,
  }
}

/** Store a pick and the declaration that goes with it, or put the previous ones back. */
async function store(
  pctx: ProviderContext,
  deviceId: number,
  meta: Pick<PersistedDeviceMeta, 'fold' | 'formChoice'>,
): Promise<void> {
  await pctx.metaStore.withMetaWriteLock(async () => {
    await pctx.metaStore.rows.patch(deviceId, {
      fold: meta.fold ?? null,
      formChoice: meta.formChoice ?? null,
    })
  })
}

export async function setDeviceForm(
  pctx: ProviderContext,
  input: { readonly deviceId: number; readonly key: string; readonly dryRun: boolean },
): Promise<SetDeviceFormResult> {
  const { deviceId, key, dryRun } = input
  const row = await pctx.metaStore.rows.get(deviceId)
  if (row === null || row === undefined) return refused(null, [`device ${deviceId} does not exist`])
  const meta = row.meta
  const previous = meta.formChoice ?? null
  if (meta.formOptions === undefined) {
    return refused(previous, ['its provider lists no forms for this device'])
  }
  if (meta.fold?.appliedAt !== undefined) return refused(previous, [MOVE_BACK])
  const forms = withContainerForm(meta.formOptions.forms)
  const form = forms.find((candidate) => candidate.key === key)
  if (form === undefined) {
    return refused(previous, [
      `"${key}" is not a form of this device (${forms.map((f) => f.key).join(', ')})`,
    ])
  }

  if (key === CONTAINER_FORM_KEY) {
    if (!dryRun) await store(pctx, deviceId, { formChoice: key })
    return { status: dryRun ? 'dry-run' : 'applied', choice: key, refusals: [], report: null }
  }

  const autopilot = pctx.foldAutopilot
  if (autopilot === undefined) return refused(previous, ['folding is not available on this hub'])
  const declaration = { type: form.type, primaryChildKey: key }
  const preview = await autopilot.preview(deviceId, declaration)
  const blocked =
    preview.refusals.length > 0 ||
    preview.status === 'child-missing' ||
    preview.status === 'refused'
  if (blocked) return refused(previous, preview.refusals, preview)
  if (dryRun) return { status: 'dry-run', choice: key, refusals: [], report: preview }

  await store(pctx, deviceId, { fold: declaration, formChoice: key })
  const report = await autopilot.apply(deviceId)
  if (APPLIED_STATUSES.has(report.status)) {
    return { status: 'applied', choice: key, refusals: [], report }
  }
  await store(pctx, deviceId, { fold: meta.fold, formChoice: meta.formChoice })
  return refused(previous, report.refusals, report)
}
