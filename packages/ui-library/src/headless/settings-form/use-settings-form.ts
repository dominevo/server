/**
 * The form controller both platforms drive: the draft overlay, the plan, the
 * validation, and Save through writers. Fetching and the client stay with the
 * platform: it supplies the schema and an `execute` that runs call descriptors.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { useCallback, useMemo, useRef, useState } from 'react'
import { assignResult, actionCall, formatSuccess, type ActionField } from './actions'
import { reasonText, type CapCall, type CapCallResults, type ExecuteCalls } from './cap-call'
import { useFormSaveController } from './draft'
import type { FieldWidgetRegistry } from './field-kinds'
import { planSettingsForm, type FormPlan } from './form-plan'
import { extractValues } from './schema'
import { validateKeys, type FieldError } from './validation'
import { immediatePlans, type SettingsPatch, type SettingsWriter, type WritePlan } from './writers'

export interface UseSettingsFormOptions {
  readonly schema: ConfigUISchemaWithValues | null
  /** Where edits go. Absent only when the parent owns both flushes (`onDeferredSave` and `onImmediateSave`). */
  readonly writer?: SettingsWriter
  /** Runs call descriptors on the platform's client (react-query + tRPC on the web). */
  readonly execute?: ExecuteCalls
  /**
   * The values the draft overlays, when they are not the schema's own inline ones: a pane that
   * shows a slice of a form still resolves `showWhen` against the whole form's values.
   */
  readonly serverValues?: Readonly<Record<string, unknown>>
  readonly registry: FieldWidgetRegistry<unknown>
  readonly isAdmin: boolean
  readonly visibilityContext?: Readonly<Record<string, unknown>>
  readonly stickyTabs?: readonly string[]
  readonly deviceId?: number
  /** Resolves once the server has been re-read; the saved values stay on screen until then. */
  readonly onSaved?: () => void | Promise<unknown>
  /**
   * The parent owns the flush (a pane inside a panel with one Save bar): the
   * deferred patch goes to it as is, nothing is written by the engine, and a
   * synchronous return clears the overlay at once.
   */
  readonly onDeferredSave?: (patch: Readonly<Record<string, unknown>>) => void | Promise<unknown>
  /** Same, for an immediate field. */
  readonly onImmediateSave?: (patch: Readonly<Record<string, unknown>>) => void
  /**
   * Keys a Save skipped because no writer owns them. Required: a skipped key is a
   * configuration mistake somebody must be able to see, so every caller says where it goes
   * (the web logs it at debug level).
   */
  readonly onDroppedKeys: (keys: readonly string[]) => void
}

export interface ActionOutcome {
  readonly result: unknown
  readonly message: string
}

export interface SettingsFormController {
  readonly plan: FormPlan
  readonly values: Readonly<Record<string, unknown>>
  readonly pendingKeys: readonly string[]
  readonly errors: Readonly<Record<string, FieldError>>
  /** The subset of `errors` that stops Save: broken rules the schema declares. */
  readonly blockingErrors: Readonly<Record<string, FieldError>>
  /** key -> why a write did not land (a refused provider, a failed call). */
  readonly writeErrors: Readonly<Record<string, string>>
  readonly canSave: boolean
  /** A Save is travelling and the server has not confirmed it yet. */
  readonly saving: boolean
  readonly editingPaused: boolean
  change(key: string, value: unknown): void
  changeMany(patch: SettingsPatch): void
  save(): void
  discard(): void
  runAction(field: ActionField, promptValue?: string): Promise<ActionOutcome>
}

const MISSING_WRITER =
  'useSettingsForm: a writer and execute are needed unless the parent owns the flush'

async function settle(execute: ExecuteCalls, calls: readonly CapCall[]): Promise<CapCallResults> {
  try {
    return await execute(calls)
  } catch (error) {
    return calls.map(() => ({ status: 'rejected', reason: error }))
  }
}

export function useSettingsForm(options: UseSettingsFormOptions): SettingsFormController {
  const { schema, registry, isAdmin, visibilityContext, stickyTabs, deviceId } = options
  const latest = useRef(options)
  latest.current = options
  const [writeErrors, setWriteErrors] = useState<Readonly<Record<string, string>>>({})

  const { serverValues: suppliedValues } = options
  const serverValues = useMemo(
    () => (suppliedValues !== undefined ? { ...suppliedValues } : extractValues(schema)),
    [schema, suppliedValues],
  )

  const runPlan = useCallback(async (plan: WritePlan): Promise<ReadonlyMap<string, string>> => {
    const { writer, execute } = latest.current
    if (plan.calls.length === 0) return new Map()
    if (writer === undefined || execute === undefined) throw new Error(MISSING_WRITER)
    return writer.readFailures(plan, await settle(execute, plan.calls))
  }, [])

  const recordFailures = useCallback(
    (plan: WritePlan, failures: ReadonlyMap<string, string>): void => {
      setWriteErrors((prev) => {
        const next = { ...prev }
        for (const keys of plan.keysByCall) for (const key of keys) delete next[key]
        for (const [key, error] of failures) next[key] = error
        return next
      })
    },
    [],
  )

  const controllerRef = useRef<ReturnType<typeof useFormSaveController> | null>(null)

  const onImmediateSave = useCallback(
    (patch: Record<string, unknown>): void => {
      const parent = latest.current.onImmediateSave
      if (parent !== undefined) {
        parent(patch)
        return
      }
      const { writer } = latest.current
      if (writer === undefined) throw new Error(MISSING_WRITER)
      for (const plan of immediatePlans(writer, patch)) {
        void runPlan(plan).then(async (failures) => {
          recordFailures(plan, failures)
          await latest.current.onSaved?.()
        })
      }
    },
    [runPlan, recordFailures],
  )

  const flushDeferred = useCallback(
    async (patch: Record<string, unknown>): Promise<void> => {
      const { writer } = latest.current
      if (writer === undefined) throw new Error(MISSING_WRITER)
      const plan = writer.toCalls(patch)
      const failures = new Map(await runPlan(plan))
      // A key no writer owns is skipped, as the web always did: it leaves the
      // pending set (so Save is not pinned) and is reported, not re-pended.
      if (plan.dropped.length > 0) latest.current.onDroppedKeys(plan.dropped)
      recordFailures({ ...plan, keysByCall: [...plan.keysByCall, plan.dropped] }, failures)
      // Only the keys of a writer that failed come back to the operator; what
      // landed is gone from the pending set, as before.
      const failedPatch: Record<string, unknown> = {}
      for (const key of failures.keys()) if (key in patch) failedPatch[key] = patch[key]
      if (Object.keys(failedPatch).length > 0) controllerRef.current?.handleChange(failedPatch)
      await latest.current.onSaved?.()
    },
    [runPlan, recordFailures],
  )

  const onDeferredSave = useCallback(
    (patch: Record<string, unknown>): void | Promise<unknown> => {
      const parent = latest.current.onDeferredSave
      if (parent !== undefined) return parent(patch)
      return flushDeferred(patch)
    },
    [flushDeferred],
  )

  const controller = useFormSaveController({
    schema,
    serverValues,
    onImmediateSave,
    onDeferredSave,
  })
  controllerRef.current = controller

  const plan = useMemo(
    () =>
      planSettingsForm(schema ?? { sections: [] }, controller.values, {
        registry,
        isAdmin,
        ...(visibilityContext !== undefined ? { visibilityContext } : {}),
        ...(stickyTabs !== undefined ? { stickyTabs } : {}),
      }),
    [schema, controller.values, registry, isAdmin, visibilityContext, stickyTabs],
  )

  const allFields = useMemo(
    () => (schema?.sections ?? []).flatMap((section) => section.fields),
    [schema],
  )
  const errors = useMemo(
    () => validateKeys(allFields, controller.values, controller.pendingKeys),
    [allFields, controller.values, controller.pendingKeys],
  )
  // Every error is shown; only a rule the schema declares stops Save.
  const blocking = useMemo(
    () => validateKeys(allFields, controller.values, controller.pendingKeys, 'blocking'),
    [allFields, controller.values, controller.pendingKeys],
  )
  const canSave = controller.hasPendingEdits && Object.keys(blocking).length === 0

  // A refusal belongs to the value that was refused: editing that field retires its message.
  const retireWriteErrors = useCallback(
    (patch: SettingsPatch): void => {
      setWriteErrors((prev) => {
        const edited = Object.keys(prev).filter(
          (key) => key in patch && !Object.is(patch[key], controller.values[key]),
        )
        if (edited.length === 0) return prev
        const next = { ...prev }
        for (const key of edited) delete next[key]
        return next
      })
    },
    [controller.values],
  )
  const change = useCallback(
    (key: string, value: unknown): void => {
      retireWriteErrors({ [key]: value })
      controller.handleChange({ [key]: value })
    },
    [controller, retireWriteErrors],
  )
  const changeMany = useCallback(
    (patch: SettingsPatch): void => {
      retireWriteErrors(patch)
      controller.handleChange({ ...patch })
    },
    [controller, retireWriteErrors],
  )
  const save = useCallback((): void => {
    if (canSave) controller.handleSave(controller.pendingKeys)
  }, [canSave, controller])
  const discard = useCallback((): void => {
    controller.resetAll()
    setWriteErrors({})
  }, [controller])

  const runAction = useCallback(
    async (field: ActionField, promptValue?: string): Promise<ActionOutcome> => {
      const call = actionCall(field, {
        values: controller.values,
        ...(deviceId !== undefined ? { deviceId } : {}),
        ...(promptValue !== undefined ? { promptValue } : {}),
      })
      if (call === null) throw new Error(`action ${field.action} needs a device`)
      const { execute } = latest.current
      if (execute === undefined) throw new Error(MISSING_WRITER)
      const [outcome] = await settle(execute, [call])
      if (outcome === undefined || outcome.status === 'rejected') {
        throw new Error(outcome === undefined ? 'no result' : reasonText(outcome.reason))
      }
      if (field.type === 'addon-action-button') {
        const assigned = assignResult(field, outcome.value)
        if (Object.keys(assigned).length > 0) controller.handleChange(assigned)
      }
      return {
        result: outcome.value,
        message: formatSuccess(field, outcome.value),
      }
    },
    [controller, deviceId],
  )

  return {
    plan,
    values: controller.values,
    pendingKeys: controller.pendingKeys,
    errors,
    blockingErrors: blocking,
    writeErrors,
    canSave,
    saving: controller.isSaving,
    editingPaused: controller.editingPaused,
    change,
    changeMany,
    save,
    discard,
    runAction,
  }
}
