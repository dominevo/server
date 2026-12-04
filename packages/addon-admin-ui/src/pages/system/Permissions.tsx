/**
 * Identity → Permissions: what every viewer may use (planning#921). The same tree as a
 * person's overrides in the Users modal, here editing the VIEWER role's overrides over each
 * feature's declared default. The edit is a local draft; Save writes the whole map once,
 * Discard returns to the server's. Admin holds everything and is not editable.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  ErrorBox,
  FormSaveBar,
  Skeleton,
  usePermissionsGetCatalog,
  usePermissionsGetRoleOverrides,
  usePermissionsSetRoleOverrides,
} from '@dominevo/ui-library'
import { PermissionTree } from '../../components/permissions/PermissionTree'
import {
  shownChangedCount,
  withChoice,
  type PermissionChoice,
  type PermissionOverrides,
} from '../../components/permissions/permission-tree-model'

/** How many permissions differ between two maps. */
function differing(a: PermissionOverrides, b: PermissionOverrides): number {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)])
  let n = 0
  for (const id of ids) if (a[id] !== b[id]) n += 1
  return n
}

export function PermissionsPage(): React.ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const catalogQuery = usePermissionsGetCatalog()
  const overridesQuery = usePermissionsGetRoleOverrides()
  const stored: PermissionOverrides | undefined = overridesQuery.data?.viewer
  const [draft, setDraft] = useState<PermissionOverrides | null>(null)
  const save = usePermissionsSetRoleOverrides({
    onSuccess: () => {
      setDraft(null)
      void queryClient.invalidateQueries({ queryKey: [['permissions']] })
    },
  })

  // A refetch that changes nothing the operator is editing must not drop the draft.
  useEffect(() => {
    if (stored !== undefined && draft !== null && differing(draft, stored) === 0) setDraft(null)
  }, [stored, draft])

  const shown = useMemo(() => draft ?? stored ?? {}, [draft, stored])

  if (catalogQuery.isError || overridesQuery.isError) {
    return <ErrorBox message={t('permissions.loadFailed')} />
  }
  if (catalogQuery.data === undefined || stored === undefined) {
    return <Skeleton className="h-40 w-full" />
  }

  const pick = (id: string, choice: PermissionChoice): void => {
    setDraft(withChoice(shown, id, choice))
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <p className="text-[12px] text-foreground-subtle">{t('permissions.page.intro')}</p>
      <div className="text-[10px] text-foreground-subtle">
        {t('permissions.summary', { count: shownChangedCount(shown, catalogQuery.data.entries) })}
      </div>
      <PermissionTree catalog={catalogQuery.data.entries} overrides={shown} onChange={pick} />
      <FormSaveBar
        pendingCount={draft === null ? 0 : differing(draft, stored)}
        saving={save.isPending}
        onSave={() => draft !== null && save.mutate({ viewer: draft })}
        onDiscard={() => setDraft(null)}
      />
    </div>
  )
}
