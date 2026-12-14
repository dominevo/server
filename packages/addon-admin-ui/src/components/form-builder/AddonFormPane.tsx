/**
 * AddonFormPane — single-addon FormBuilder wrapper owning a
 * `useSettingsForm` instance.
 *
 * Centralises the immediate-vs-deferred-save behaviour every consumer
 * used to re-implement inline (NodeAddonsSettingsPanel + any future
 * per-addon surface). Immediate fields auto-save and never sit in the
 * pending bucket; deferred edits accumulate in the controller's
 * overlay; the parent saves them from the state this pane reports.
 *
 * Orchestration pattern:
 *   - `onImmediateSave` — invoked as the controller observes a change
 *     on a field declared `immediate: true`. Parent routes to the
 *     right mutation (per-addon, per-device, ...).
 *   - `onStateChange`   — parent observes pending keys/values so it can
 *     aggregate a panel-level dirty counter across multiple panes and
 *     render a single save bar.
 *   - Imperative handle  — `discard()` drops the pane's overlay once the
 *     parent has saved (or the operator discards) every pane's edits.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { ConfigFormBuilder, useSettingsForm, WEB_FIELD_WIDGETS } from '@dominevo/ui-library'
import { ADMIN_FORM_PROPS } from './admin-form-props'
import { useFormProblems } from '../../lib/use-form-problems'
import { logDroppedKeys } from '../../lib/settings-form-log'

export interface AddonFormPaneState {
  readonly addonId: string
  /** Pending deferred-edit keys (immediate saves never land here). */
  readonly pendingKeys: readonly string[]
  /** Pending deferred-edit values keyed by field key. */
  readonly pendingValues: Record<string, unknown>
  /** Why this pane's pending edits cannot be saved (a broken rule, a refused write). */
  readonly problem?: string
}

export interface AddonFormPaneHandle {
  /** Drop the pane's overlay without firing any save. */
  readonly discard: () => void
}

interface AddonFormPaneProps {
  readonly addonId: string
  readonly schema: ConfigUISchemaWithValues
  readonly serverValues: Record<string, unknown>
  /** Fires for fields declared `immediate: true` — flushes on change. */
  readonly onImmediateSave: (addonId: string, patch: Record<string, unknown>) => void
  /**
   * Notified whenever the pane's pending state changes. Also fires on
   * mount with an empty state so the parent can initialise its dirty
   * aggregator predictably.
   */
  readonly onStateChange: (state: AddonFormPaneState) => void
  /**
   * Optional handler for inline schema-field actions (`actions: [...]`
   * on a field). Forwarded to the underlying FormBuilder. Parent owns
   * the action → cap mutation mapping (e.g. reprobe-engine).
   */
  readonly onAction?: (
    addonId: string,
    action: string,
    key: string,
    value?: unknown,
  ) => Promise<unknown>
  readonly disabled?: boolean
}

export const AddonFormPane = forwardRef<AddonFormPaneHandle, AddonFormPaneProps>(
  function AddonFormPane(
    { addonId, schema, serverValues, onImmediateSave, onStateChange, onAction, disabled },
    ref,
  ) {
    // The parent owns every write: an immediate field goes to `onImmediateSave`, and a deferred
    // edit is saved by the panel from the pending state this pane reports (`onStateChange`).
    const logDropped = useMemo(() => logDroppedKeys(`addon-pane:${addonId}`), [addonId])
    const form = useSettingsForm({
      schema,
      serverValues,
      registry: WEB_FIELD_WIDGETS,
      // Role gating of a field is `ConfigFormField`'s own on this surface.
      isAdmin: true,
      onImmediateSave: useCallback(
        (patch: Readonly<Record<string, unknown>>) => onImmediateSave(addonId, { ...patch }),
        [addonId, onImmediateSave],
      ),
      onDroppedKeys: logDropped,
    })

    // Expose discard to the parent, which clears every pane after one batched save.
    useImperativeHandle(ref, () => ({ discard: () => form.discard() }), [form])

    const { problem, fieldErrors } = useFormProblems(form)

    // Notify parent on pending change via stable signature. Ref avoids
    // stale-closure on the callback identity.
    const pendingKeys = form.pendingKeys
    const pendingKeysSignature = pendingKeys.join('|')
    const pendingValuesSignature = useMemo(() => {
      return pendingKeys.map((k) => `${k}=${JSON.stringify(form.values[k])}`).join(',')
    }, [pendingKeys, form.values])
    const stateChangeRef = useRef(onStateChange)
    useEffect(() => {
      stateChangeRef.current = onStateChange
    }, [onStateChange])
    useEffect(() => {
      const pendingValues: Record<string, unknown> = {}
      for (const k of pendingKeys) pendingValues[k] = form.values[k]
      stateChangeRef.current({
        addonId,
        pendingKeys,
        pendingValues,
        ...(problem !== undefined ? { problem } : {}),
      })
    }, [addonId, pendingKeysSignature, pendingValuesSignature, problem])

    const handleAction = useMemo(() => {
      if (!onAction) return undefined
      return (action: string, key: string, value?: unknown) => onAction(addonId, action, key, value)
    }, [addonId, onAction])

    return (
      <ConfigFormBuilder
        {...ADMIN_FORM_PROPS}
        schema={schema}
        values={form.values}
        onChange={form.changeMany}
        disabled={disabled}
        onAction={handleAction}
        fieldErrors={fieldErrors}
      />
    )
  },
)
