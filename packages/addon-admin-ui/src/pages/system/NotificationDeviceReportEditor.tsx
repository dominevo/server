/**
 * Device-report (energy summary) rule editor — create/edit dialog with the same
 * tabbed chrome as the other producer editors (planning#1138).
 */

import {
  Button,
  classifyDeviceNativePresence,
  Dialog,
  DialogBody,
  DialogContent,
  DeviceValuePicker,
  Input,
  TagInput,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  deviceIdsOf,
  pickedFromDeviceIds,
  useDeviceManagerSearch,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { Loader2, Zap } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DigestNumberField,
  DigestSection,
  DigestSwitchField,
  DigestTargetsField,
  type DigestTargetOption,
} from './notification-digest-fields'
import {
  buildDeviceReportCreateInput,
  buildDeviceReportPatch,
  DEFAULT_DEVICE_REPORT_TAB,
  DEVICE_REPORT_ENERGY_CAP,
  DEVICE_REPORT_MAX_WINDOW_HOURS,
  DEVICE_REPORT_MIN_WINDOW_HOURS,
  deviceReportRuleToForm,
  type DeviceReportFormState,
  type DeviceReportRuleView,
  type DeviceReportTabKey,
  emptyDeviceReportForm,
  isDeviceReportFormValid,
  NC_ADDON_ID,
  NC_DEVICE_REPORT_TABS,
  NC_UPSERT_DEVICE_REPORT_RULE_ACTION,
} from './notification-device-report.helpers'
import { ScheduleField } from './notification-schedule-field'
import {
  NotificationTargetOverridesField,
  useTargetKinds,
} from './NotificationTargetOverridesField'
import { targetFieldsOf, targetsFromOptions } from './rule-form-target-settings'

export interface NotificationDeviceReportEditorProps {
  readonly rule: DeviceReportRuleView | null
  readonly targets: readonly DigestTargetOption[]
  readonly onSaved: () => void
  readonly onCancel: () => void
}

const ENERGY_REQUIRES = { caps: [DEVICE_REPORT_ENERGY_CAP] } as const

export function NotificationDeviceReportEditor({
  rule,
  targets,
  onSaved,
  onCancel,
}: NotificationDeviceReportEditorProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const [form, setForm] = useState<DeviceReportFormState>(() =>
    rule === null ? emptyDeviceReportForm() : deviceReportRuleToForm(rule),
  )
  const [tab, setTab] = useState<DeviceReportTabKey>(DEFAULT_DEVICE_REPORT_TAB)
  const [error, setError] = useState<string | null>(null)

  const patch = (next: Partial<DeviceReportFormState>): void =>
    setForm((prev) => ({ ...prev, ...next }))

  // "No energy device" is claimed only from a search that ANSWERED with none (D315).
  const presence = classifyDeviceNativePresence(
    useDeviceManagerSearch({ requires: ENERGY_REQUIRES, limit: 1 }),
  )

  // What each selected notifier delivers: an override it cannot deliver is not saved.
  const kinds = useTargetKinds()
  const fieldsOf = targetFieldsOf(targetsFromOptions(targets), kinds)

  const save = useMutation({
    mutationFn: async () => {
      if (!isDeviceReportFormValid(form)) {
        throw new Error(
          t(
            'system.notificationDeviceReportEditor.required',
            'Name, an energy device, at least one target and a schedule are required',
          ),
        )
      }
      const input =
        rule === null
          ? { rule: buildDeviceReportCreateInput(form, fieldsOf) }
          : {
              ruleId: rule.id,
              patch: buildDeviceReportPatch(form, rule, fieldsOf),
            }
      await system.trpcClient.addons.custom.mutate({
        addonId: NC_ADDON_ID,
        action: NC_UPSERT_DEVICE_REPORT_RULE_ACTION,
        input,
      })
    },
    onSuccess: () => onSaved(),
    onError: (err: unknown) => {
      setError(err instanceof Error ? err.message : String(err))
    },
  })

  return (
    <Dialog open onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        width="lg"
        placement="sheet-on-mobile"
        scroll="body"
        data-testid="device-report-editor"
      >
        <div className="mb-3 flex shrink-0 items-center justify-between gap-2 pr-10">
          <div className="flex min-w-0 items-center gap-2">
            <Zap className="h-4 w-4 shrink-0 text-foreground-subtle" />
            <h3 className="truncate text-sm font-semibold text-foreground">
              {rule === null
                ? t('system.notificationDeviceReportEditor.newEnergySummary', 'New energy summary')
                : form.name}
            </h3>
          </div>
          <Button
            size="sm"
            type="button"
            disabled={save.isPending}
            onClick={() => {
              setError(null)
              void save.mutateAsync()
            }}
            data-testid="device-report-save"
          >
            {save.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              t('common.save', 'Save')
            )}
          </Button>
        </div>

        <Tabs
          value={tab}
          onValueChange={(next) => {
            const hit = NC_DEVICE_REPORT_TABS.find((entry) => entry.key === next)
            if (hit !== undefined) setTab(hit.key)
          }}
        >
          <TabsList className="mb-3">
            {NC_DEVICE_REPORT_TABS.map((entry) => (
              <TabsTrigger key={entry.key} value={entry.key}>
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <DialogBody className="space-y-4 pr-1">
            {error !== null ? <p className="text-sm text-danger">{error}</p> : null}

            <TabsContent value="basics" className="space-y-3">
              <DigestSection title={t('system.notificationDeviceReportEditor.basics', 'Basics')}>
                <label className="block text-sm">
                  {t('system.notificationDeviceReportEditor.name', 'Name')}
                  <Input
                    className="mt-1"
                    value={form.name}
                    onChange={(e) => patch({ name: e.target.value })}
                    data-testid="device-report-name"
                  />
                </label>
                <div>
                  <span className="mb-1 block text-sm">
                    {t('system.notificationDeviceReportEditor.device', 'Energy device')}
                  </span>
                  {presence === 'absent' && form.deviceId === null ? (
                    <p
                      className="text-caption text-foreground-subtle"
                      data-testid="device-report-no-device"
                    >
                      {t(
                        'system.notificationDeviceReportEditor.noEnergyDevice',
                        'No device with an energy system is registered yet. Add an inverter or battery integration first.',
                      )}
                    </p>
                  ) : (
                    <DeviceValuePicker
                      id="device-report-device"
                      pick="device"
                      noun="device"
                      requires={ENERGY_REQUIRES}
                      recentKey="device-report-device"
                      testId="device-report-device"
                      value={
                        form.deviceId === null
                          ? null
                          : (pickedFromDeviceIds([form.deviceId])[0] ?? null)
                      }
                      onChange={(next) =>
                        patch({
                          deviceId: next === null ? null : (deviceIdsOf([next])[0] ?? null),
                        })
                      }
                    />
                  )}
                </div>
                <DigestNumberField
                  label={t('system.notificationDeviceReportEditor.windowHours', 'Window (hours)')}
                  value={form.windowHours}
                  min={DEVICE_REPORT_MIN_WINDOW_HOURS}
                  max={DEVICE_REPORT_MAX_WINDOW_HOURS}
                  hint={t(
                    'system.notificationDeviceReportEditor.windowHint',
                    'How far back each report reaches from the send time. 24 is a day, 168 a week.',
                  )}
                  testId="device-report-window"
                  onChange={(windowHours) => {
                    if (windowHours !== undefined) patch({ windowHours })
                  }}
                />
                <DigestNumberField
                  label={t('system.notificationDeviceReportEditor.priority', 'Priority')}
                  value={form.priority}
                  min={1}
                  max={5}
                  onChange={(priority) => {
                    if (priority !== undefined) patch({ priority })
                  }}
                />
                <div>
                  <span className="mb-1 block text-sm">{t('common.tags', 'Tags')}</span>
                  <TagInput
                    value={form.tags}
                    onChange={(next) => patch({ tags: next })}
                    label={t('common.tags', 'Tags')}
                  />
                </div>
                <DigestSwitchField
                  label={t(
                    'system.notificationDeviceReportEditor.attachChart',
                    'Attach the infographic',
                  )}
                  checked={form.attachChart}
                  onChange={(attachChart) => patch({ attachChart })}
                />
                <DigestSwitchField
                  label={t('system.notificationDeviceReportEditor.enabled', 'Enabled')}
                  checked={form.enabled}
                  onChange={(enabled) => patch({ enabled })}
                />
              </DigestSection>
            </TabsContent>

            <TabsContent value="schedule" className="space-y-3">
              <DigestSection
                title={t('system.notificationDeviceReportEditor.schedule', 'Schedule')}
              >
                <ScheduleField
                  mode="times"
                  value={form.schedule}
                  onChange={(schedule) => patch({ schedule })}
                />
                <p className="text-caption text-foreground-subtle">
                  {t(
                    'system.notificationDeviceReportEditor.oneSendTimePerRow',
                    'One send time per row. The report is sent at that minute.',
                  )}
                </p>
              </DigestSection>
            </TabsContent>

            <TabsContent value="targets" className="space-y-3">
              <DigestSection title={t('system.notificationDeviceReportEditor.targets', 'Targets')}>
                <DigestTargetsField
                  targets={targets}
                  value={form.targetIds}
                  onChange={(targetIds) => patch({ targetIds })}
                />
              </DigestSection>
            </TabsContent>

            <TabsContent value="template" className="space-y-3">
              <DigestSection
                title={t('system.notificationDeviceReportEditor.template', 'Template')}
              >
                <p className="text-caption text-foreground-subtle">
                  {t(
                    'system.notificationDeviceReportEditor.templateIntro',
                    'Optional. Leave blank for the default summary. Variables:',
                  )}{' '}
                  {t('system.notificationDeviceReportEditor.templateVars', {
                    ruleVar: '{{rule}}',
                    deviceVar: '{{device}}',
                    producedVar: '{{produced}}',
                    importedVar: '{{imported}}',
                    exportedVar: '{{exported}}',
                    socVar: '{{soc}}',
                    summaryVar: '{{summary}}',
                  })}
                </p>
                <label className="block text-sm">
                  {t('system.notificationDeviceReportEditor.title', 'Title')}
                  <Input
                    className="mt-1"
                    value={form.templateTitle}
                    onChange={(e) => patch({ templateTitle: e.target.value })}
                  />
                </label>
                <label className="block text-sm">
                  {t('system.notificationDeviceReportEditor.body', 'Body')}
                  <Textarea
                    className="mt-1 min-h-[8rem] w-full text-xs"
                    value={form.templateBody}
                    onChange={(e) => patch({ templateBody: e.target.value })}
                  />
                </label>
                <NotificationTargetOverridesField
                  surface="device-report"
                  targetIds={form.targetIds}
                  targets={targets}
                  overrides={form.targetOverrides}
                  rulePriority={form.priority}
                  onChange={(next) => patch({ targetOverrides: next })}
                />
              </DigestSection>
            </TabsContent>
          </DialogBody>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
