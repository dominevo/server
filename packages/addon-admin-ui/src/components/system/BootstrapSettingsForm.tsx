/**
 * BootstrapSettingsForm - the `system-config` form (server name, sign-in
 * policy), drawn from the hub's `getBootstrapForm` action and saved through
 * `saveBootstrapForm`.
 *
 * A surface picks the sections it draws (`sectionIds`) or the ones it leaves to
 * another surface (`omitSectionIds`). With neither, this is System → Settings:
 * the sign-in policy stays on Identity → Authentication, every other section
 * stays here. Edits are held until Save; a refused save (a bad CIDR or origin)
 * writes nothing and says why.
 */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { ConfigFormBuilder, useSettingsForm, WEB_FIELD_WIDGETS } from '@dominevo/ui-library'
import { ADMIN_FORM_PROPS } from '../form-builder/admin-form-props'
import { FormSaveBar } from '../form-builder/FormSaveBar'
import { useBootstrapForm, useSaveBootstrapForm } from '../../hooks/use-bootstrap-form'
import { usePageSaveSection } from '../settings/page-save'
import { useFormProblems } from '../../lib/use-form-problems'
import { flatFormValues } from '../../lib/config-schema-values'
import { logDroppedKeys } from '../../lib/settings-form-log'
import { shapeSections } from '../../lib/settings-section-shape'
import { SIGN_IN_POLICY_SECTION_ID } from '../../lib/sign-in-policy-section'

interface BootstrapSettingsFormProps {
  /** Draw only these sections. */
  readonly sectionIds?: readonly string[]
  /** Leave these sections to another surface. */
  readonly omitSectionIds?: readonly string[]
  /** Strip the section titles (the host draws a card title). */
  readonly hideSectionChrome?: boolean
  /** Lay the fields out in this many columns on wide containers (one on narrow ones). */
  readonly columns?: 1 | 2 | 3 | 4
  /** Shown when the hub did not answer. */
  readonly emptyMessage: string
}

export function BootstrapSettingsForm({
  sectionIds,
  omitSectionIds,
  hideSectionChrome,
  columns,
  emptyMessage,
}: BootstrapSettingsFormProps): React.ReactElement | null {
  const form = useBootstrapForm()
  const shown = useMemo((): ConfigUISchemaWithValues | null => {
    if (form.data === undefined) return null
    const sections = form.data.sections.filter((s) => {
      if (sectionIds !== undefined && !sectionIds.includes(s.id)) return false
      if (omitSectionIds?.includes(s.id) === true) return false
      // Unscoped: the sign-in policy's owner is the Authentication page.
      if (sectionIds === undefined && s.id === SIGN_IN_POLICY_SECTION_ID) return false
      return true
    })
    return {
      ...form.data,
      sections: shapeSections(sections, {
        ...(hideSectionChrome === true ? { hideSectionChrome } : {}),
        ...(columns !== undefined ? { columns } : {}),
      }),
    }
  }, [form.data, sectionIds, omitSectionIds, hideSectionChrome, columns])

  if (form.isPending) return null
  if (shown === null || form.isError) {
    return <p className="text-sm text-foreground-muted">{emptyMessage}</p>
  }
  if (shown.sections.length === 0) return null
  return <BootstrapFormBody schema={shown} />
}

function BootstrapFormBody({
  schema,
}: {
  readonly schema: ConfigUISchemaWithValues
}): React.ReactElement {
  const { t } = useTranslation()
  const save = useSaveBootstrapForm()
  const [error, setError] = useState<string | null>(null)
  const serverValues = useMemo(() => flatFormValues(schema), [schema])

  /** The write `handleSave` last started, so a page-level Save can wait for its outcome. */
  const lastSave = useRef<Promise<void>>(Promise.resolve())
  const writePatch = async (patch: Record<string, unknown>): Promise<void> => {
    setError(null)
    try {
      await save.mutateAsync({ patch })
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message.length > 0
          ? err.message
          : t('system.bootstrapForm.saveFailed', 'Could not save'),
      )
      throw err
    }
  }
  const onDeferredSave = (patch: Record<string, unknown>): Promise<void> => {
    lastSave.current = writePatch(patch)
    return lastSave.current
  }
  // The write is one custom action (`saveBootstrapForm`), so the parent owns both flushes.
  const logDropped = useMemo(() => logDroppedKeys('bootstrap-form'), [])
  const controller = useSettingsForm({
    schema,
    serverValues,
    registry: WEB_FIELD_WIDGETS,
    isAdmin: true,
    onImmediateSave: (patch) => void onDeferredSave({ ...patch }).catch(() => undefined),
    onDeferredSave: (patch) => onDeferredSave({ ...patch }),
    onDroppedKeys: logDropped,
  })

  const { problem, fieldErrors } = useFormProblems(controller)

  const hosted = usePageSaveSection('bootstrap', {
    label: t('system.bootstrapForm.section', 'Server settings'),
    pendingCount: controller.pendingKeys.length,
    problem,
    save: async () => {
      controller.save()
      await lastSave.current
    },
    discard: () => controller.discard(),
  })

  return (
    <div className="flex flex-col gap-3">
      {error !== null && (
        <div
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}
      <ConfigFormBuilder
        {...ADMIN_FORM_PROPS}
        schema={schema}
        values={controller.values}
        onChange={controller.changeMany}
        disabled={save.isPending}
        fieldErrors={fieldErrors}
      />
      {hosted ? null : (
        <FormSaveBar
          pendingCount={controller.pendingKeys.length}
          onSave={() => controller.save()}
          onDiscard={() => controller.discard()}
          saving={save.isPending}
          problem={problem}
        />
      )}
    </div>
  )
}
