/**
 * AddonFormPane — single-addon FormBuilder wrapper owning a
 * `useSettingsForm` instance.
 *
 * Centralises the immediate-vs-deferred-save behaviour every consumer
 * used to re-implement inline (NodeAddonsSettingsPanel + any future
 * per-addon surface). Immediate fields auto-save and never sit in the
 * pending bucket; deferred edits accumulate in the controller's
 * overlay until the caller flushes them via the imperative handle.
 *
 * Orchestration pattern:
 *   - `onImmediateSave` — invoked as the controller observes a change
 *     on a field declared `immediate: true`. Parent routes to the
 *     right mutation (per-addon, per-device, ...).
 *   - `onStateChange`   — parent observes pending keys/values so it can
 *     aggregate a panel-level dirty counter across multiple panes and
 *     render a single save bar.
 *   - Imperative handle  — `flush()` returns the pending values + clears
 *     the pane's overlay; `discard()` drops them. Lets the parent's
 *     save button batch every pane's mutation in one click.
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
  /** Return the pending patch + clear the pane's overlay. */
  readonly flush: () => Record<string, unknown>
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
    // The parent owns both flushes: an immediate field goes to `onImmediateSave`, and a Save
    // click on the panel calls `flush()`, which runs the engine's Save with the deferred patch
    // handed to this ref instead of a writer (nothing is written here).
    const flushedRef = useRef<Record<string, unknown>>({})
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
      onDeferredSave: useCallback((patch: Readonly<Record<string, unknown>>) => {
        flushedRef.current = { ...patch }
      }, []),
      onDroppedKeys: logDropped,
    })

    // Expose flush/discard to the parent so it can batch saves across
    // every pane with one button.
    useImperativeHandle(
      ref,
      () => ({
        flush: () => {
          flushedRef.current = {}
          form.save()
          return flushedRef.current
        },
        discard: () => form.discard(),
      }),
      [form],
    )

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
