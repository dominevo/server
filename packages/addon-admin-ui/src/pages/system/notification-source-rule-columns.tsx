/** Columns of the rules the apps offer: the builder the unified Rules table reuses. */
import type { DataColumn } from '@dominevo/ui-library'
import { Badge, Button, Switch } from '@dominevo/ui-library'
import { Trash2 } from 'lucide-react'
import i18n from '../../i18n/index'
import { NcListNameCell, NcListRowControls } from './notification-list-chrome'
import type { SourceRuleView } from './source-rules.helpers'

export interface SourceRuleColumnsDeps {
  readonly targetNameById: ReadonlyMap<string, string>
  readonly onToggle: (view: SourceRuleView, enabled: boolean) => void
  readonly onOpen: (view: SourceRuleView) => void
  /** Settles when the rule is gone; a refusal rejects, and the table shows it on the row. */
  readonly onDelete: (view: SourceRuleView) => Promise<void>
}

export function isEditableSourceRule(view: SourceRuleView): boolean {
  return view.rule !== null && view.rule.readOnly !== true
}

function textCell(text: string) {
  return <span className="text-caption text-foreground-subtle">{text}</span>
}

function targetsLabel(view: SourceRuleView, names: ReadonlyMap<string, string>): string {
  const [first, ...others] = view.targetIds
  return first !== undefined && others.length === 0
    ? (names.get(first) ?? first)
    : i18n.t('common.targetCount', { count: view.targetIds.length })
}

export function sourceRuleColumns(
  deps: SourceRuleColumnsDeps,
): readonly DataColumn<SourceRuleView>[] {
  return [
    {
      mobile: 'primary',
      key: 'name',
      header: i18n.t('system.sourceRules.columnRule'),
      render: (view) => (
        <NcListNameCell
          name={view.name}
          enabled={view.enabled}
          {...(isEditableSourceRule(view) ? { onOpen: () => deps.onOpen(view) } : {})}
          openTestId={`source-rule-edit-${view.id}`}
          badges={
            isEditableSourceRule(view) ? null : (
              <Badge variant="warning">{i18n.t('system.sourceRules.readOnly')}</Badge>
            )
          }
        />
      ),
    },
    {
      mobile: 'detail',
      key: 'kind',
      header: i18n.t('system.sourceRules.columnType'),
      nowrap: true,
      render: (view) => textCell(view.kindLabel),
    },
    {
      mobile: 'detail',
      key: 'summary',
      header: i18n.t('system.sourceRules.columnSummary'),
      render: (view) => textCell(view.summary ?? ''),
    },
    {
      mobile: 'detail',
      key: 'owner',
      header: i18n.t('system.sourceRules.columnOwner'),
      render: (view) => textCell(view.ownerName ?? ''),
    },
    {
      mobile: 'hidden',
      key: 'targets',
      header: i18n.t('system.sourceRules.columnTargets'),
      render: (view) => textCell(targetsLabel(view, deps.targetNameById)),
    },
    {
      mobile: 'keep',
      key: 'enabled',
      header: i18n.t('system.sourceRules.columnOn'),
      align: 'center',
      nowrap: true,
      render: (view) => (
        <NcListRowControls>
          <Switch
            checked={view.enabled}
            disabled={!isEditableSourceRule(view)}
            onCheckedChange={(next) => deps.onToggle(view, next)}
            aria-label={i18n.t('system.sourceRules.toggle', { name: view.name })}
          />
        </NcListRowControls>
      ),
    },
    {
      mobile: 'keep',
      key: 'actions',
      header: '',
      align: 'right',
      nowrap: true,
      render: (view, _index, table) =>
        view.deletable ? (
          <NcListRowControls className="flex items-center justify-end gap-1">
            <Button
              variant="unstyled"
              type="button"
              title={i18n.t('common.delete')}
              aria-label={i18n.t('system.sourceRules.delete', { name: view.name })}
              className="inline-flex h-7 items-center rounded-md px-2 hover:bg-surface-hover"
              data-testid={`source-rule-delete-${view.id}`}
              onClick={() =>
                void table.destructive(view, {
                  title: i18n.t('system.sourceRules.deleteTitle'),
                  message: i18n.t('system.sourceRules.deleteMessage', { name: view.name }),
                  confirmLabel: i18n.t('common.delete'),
                  run: () => deps.onDelete(view),
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5 text-danger" />
            </Button>
          </NcListRowControls>
        ) : null,
    },
  ]
}
