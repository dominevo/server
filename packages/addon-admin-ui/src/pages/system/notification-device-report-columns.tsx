/**
 * Columns of the device-report (energy summary) rules — the builder the unified
 * Rules table reuses, same cells as the calendar-events columns (planning#1138).
 */
import type { DataColumn } from '@dominevo/ui-library'
import { Badge, DeviceName, Switch, useDeviceNameIndex } from '@dominevo/ui-library'
import i18n from '../../i18n/index'
import { calendarScheduleLabel } from './notification-calendar-events.helpers'
import {
  deviceReportWindowLabel,
  isEditableDeviceReportRule,
  type DeviceReportRuleView,
} from './notification-device-report.helpers'
import { NcListDeleteButton, NcListNameCell, NcListRowControls } from './notification-list-chrome'
import { summaryLastGeneratedLabel } from './notification-summaries.helpers'

export interface DeviceReportColumnsDeps {
  readonly nowMs: number
  readonly targetNameById: ReadonlyMap<string, string>
  readonly deletePending: boolean
  readonly onToggle: (rule: DeviceReportRuleView, enabled: boolean) => void
  readonly onOpen: (rule: DeviceReportRuleView) => void
  readonly onConfirmDelete: (rule: DeviceReportRuleView) => void
}

/** The reported device: its shared name once the fleet answered, else its id. */
function DeviceReportDeviceCell({ deviceId }: { readonly deviceId: number }) {
  const device = useDeviceNameIndex()?.byId.get(deviceId)
  return (
    <span className="text-caption text-foreground-subtle">
      {device === undefined ? `#${deviceId}` : <DeviceName device={device} form="compact" />}
    </span>
  )
}

export function deviceReportColumns(
  deps: DeviceReportColumnsDeps,
): readonly DataColumn<DeviceReportRuleView>[] {
  return [
    {
      mobile: 'primary',
      key: 'name',
      header: i18n.t('system.notificationDeviceReportColumns.rule', 'Rule'),
      render: (rule) => (
        <NcListNameCell
          name={rule.name}
          enabled={rule.enabled}
          {...(isEditableDeviceReportRule(rule) ? { onOpen: () => deps.onOpen(rule) } : {})}
          openTestId={`device-report-edit-${rule.id}`}
          badges={
            !isEditableDeviceReportRule(rule) ? (
              <Badge variant="warning">
                {i18n.t('system.notificationDeviceReportColumns.readOnly', 'read-only')}
              </Badge>
            ) : null
          }
        />
      ),
    },
    {
      mobile: 'detail',
      key: 'schedule',
      header: i18n.t('system.notificationDeviceReportColumns.when', 'When'),
      render: (rule) => (
        <span className="text-caption text-foreground-subtle">
          {calendarScheduleLabel(rule.schedule)}
        </span>
      ),
    },
    {
      mobile: 'hidden',
      key: 'device',
      header: i18n.t('system.notificationDeviceReportColumns.device', 'Device'),
      render: (rule) => <DeviceReportDeviceCell deviceId={rule.deviceId} />,
    },
    {
      mobile: 'hidden',
      key: 'window',
      header: i18n.t('system.notificationDeviceReportColumns.window', 'Window'),
      nowrap: true,
      render: (rule) => (
        <span className="text-caption text-foreground-subtle">
          {deviceReportWindowLabel(rule.windowHours)}
        </span>
      ),
    },
    {
      mobile: 'hidden',
      key: 'targets',
      header: i18n.t('system.notificationDeviceReportColumns.targets', 'Targets'),
      render: (rule) => {
        const first = rule.targets[0]
        const name = first ? (deps.targetNameById.get(first.targetId) ?? first.targetId) : null
        return (
          <span className="text-caption text-foreground-subtle">
            {rule.targets.length === 1 && name !== null
              ? name
              : i18n.t('common.targetCount', { count: rule.targets.length })}
          </span>
        )
      },
    },
    {
      mobile: 'hidden',
      key: 'lastRun',
      header: i18n.t('system.notificationDeviceReportColumns.lastRun', 'Last run'),
      nowrap: true,
      render: (rule) => (
        <span
          className="text-caption text-foreground-subtle"
          data-testid={`device-report-last-${rule.id}`}
        >
          {summaryLastGeneratedLabel(rule.generatedAt, deps.nowMs)}
        </span>
      ),
    },
    {
      mobile: 'keep',
      key: 'enabled',
      header: i18n.t('system.notificationDeviceReportColumns.on', 'On'),
      align: 'center',
      nowrap: true,
      render: (rule) => (
        <NcListRowControls>
          <Switch
            checked={rule.enabled}
            disabled={rule.readOnly}
            onCheckedChange={(next) => deps.onToggle(rule, next)}
            aria-label={i18n.t('system.notificationDeviceReportColumns.toggle', 'toggle {{name}}', {
              name: rule.name,
            })}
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
      render: (rule) => (
        <NcListRowControls className="flex items-center justify-end gap-1">
          <NcListDeleteButton
            disabled={rule.readOnly}
            pending={deps.deletePending}
            title={i18n.t(
              'system.notificationDeviceReportColumns.deleteTitle',
              'Delete this energy summary?',
            )}
            message={i18n.t(
              'system.notificationDeviceReportColumns.deleteMessage',
              'This will permanently delete "{{name}}". This action cannot be undone.',
              { name: rule.name },
            )}
            ariaLabel={i18n.t('system.notificationDeviceReportColumns.delete', 'delete {{name}}', {
              name: rule.name,
            })}
            testId={`device-report-delete-${rule.id}`}
            onConfirm={() => deps.onConfirmDelete(rule)}
          />
        </NcListRowControls>
      ),
    },
  ]
}
