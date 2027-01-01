/**
 * <PermissionTree> — who may use what, drawn from the feature catalog (planning#921).
 *
 * One card per app: the app root first (the gate over every feature of the app), then its
 * features. Each row is a three-way choice, `Default (on|off)` · `Granted` · `Revoked`.
 * Nothing here names an app or a feature: an addon that declares one appears with no change to
 * this file. The same tree edits a person's overrides (Users modal) and the viewer role's
 * (Identity → Permissions); the caller owns the draft and the Save.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionCard, SegmentedChoice, cn } from '@dominevo/ui-library'
import type { AppLabel, FeatureCatalogEntry } from '@dominevo/types'
import {
  buildGroups,
  choiceOf,
  isGroupMuted,
  type PermissionChoice,
  type PermissionGroup,
  type PermissionOverrides,
  type PermissionRow,
} from './permission-tree-model'

export interface PermissionTreeProps {
  readonly catalog: readonly FeatureCatalogEntry[]
  /** The overrides being edited. */
  readonly overrides: PermissionOverrides
  /** Overrides one level up (the role's, in a person's tree): they set what `Default` means. */
  readonly baseline?: PermissionOverrides
  /** The person is limited to what is granted by name: a row nobody touched is off. */
  readonly onlyGranted?: boolean
  readonly onChange: (id: string, choice: PermissionChoice) => void
}

export function PermissionTree({
  catalog,
  overrides,
  baseline,
  onlyGranted = false,
  onChange,
}: PermissionTreeProps): React.ReactElement {
  const groups = useMemo(
    () => buildGroups(catalog, baseline, onlyGranted),
    [catalog, baseline, onlyGranted],
  )
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <GroupCard key={group.appId} group={group} overrides={overrides} onChange={onChange} />
      ))}
    </div>
  )
}

interface GroupCardProps {
  readonly group: PermissionGroup
  readonly overrides: PermissionOverrides
  readonly onChange: (id: string, choice: PermissionChoice) => void
}

function GroupCard({ group, overrides, onChange }: GroupCardProps): React.ReactElement {
  const { t } = useTranslation()
  const labelOf = (label: AppLabel): string => t(label.key, label.fallback)
  const title = group.root !== null ? labelOf(group.root.entry.label) : group.appId
  const muted = isGroupMuted(group, overrides)
  const rows = group.root === null ? group.features : [group.root, ...group.features]
  return (
    <SectionCard title={title} headingId={`permissions-${group.appId}`}>
      <div role="group" aria-label={title} className="divide-y divide-border-subtle">
        {rows.map((row) => (
          <PermissionRowView
            key={row.entry.id}
            row={row}
            overrides={overrides}
            muted={muted && row.entry.kind === 'feature'}
            label={labelOf(row.entry.label)}
            description={
              row.entry.description === undefined ? null : labelOf(row.entry.description)
            }
            onChange={onChange}
          />
        ))}
      </div>
    </SectionCard>
  )
}

interface PermissionRowViewProps {
  readonly row: PermissionRow
  readonly overrides: PermissionOverrides
  readonly muted: boolean
  readonly label: string
  readonly description: string | null
  readonly onChange: (id: string, choice: PermissionChoice) => void
}

function PermissionRowView({
  row,
  overrides,
  muted,
  label,
  description,
  onChange,
}: PermissionRowViewProps): React.ReactElement {
  const { t } = useTranslation()
  const id = row.entry.id
  const defaultLabel = row.defaultOn
    ? t('permissions.tree.defaultOn', 'Default (on)')
    : t('permissions.tree.defaultOff', 'Default (off)')
  return (
    <div
      data-testid={`permission-row-${id}`}
      data-permission-id={id}
      data-muted={muted ? 'true' : undefined}
      className={cn(
        'flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3',
        muted && 'opacity-50',
      )}
    >
      <div className="min-w-0">
        <div className="text-label font-medium text-foreground">{label}</div>
        {description !== null && (
          <div className="text-caption text-foreground-subtle">{description}</div>
        )}
      </div>
      <SegmentedChoice<PermissionChoice>
        label={label}
        value={choiceOf(overrides, id)}
        options={[
          { value: 'default', label: defaultLabel },
          { value: 'grant', label: t('permissions.tree.granted', 'Granted') },
          { value: 'revoke', label: t('permissions.tree.revoked', 'Revoked') },
        ]}
        onChange={(choice) => onChange(id, choice)}
      />
    </div>
  )
}
