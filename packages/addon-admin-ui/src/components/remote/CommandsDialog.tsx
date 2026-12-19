/**
 * The Commands modal of a media player (planning#1340, design #1341): what each
 * role does on this device. The roles come grouped as chips, each with how it
 * resolves (a native key, an operator command, not available — unresolved roles
 * stay visible); the selected role has its panel (override, learn, IR library,
 * test); then the power style, the sources by kind and the SmartIR import.
 * Nothing is written here: "Keep" hands the edited configuration to the
 * Customize tab's draft (its Save writes it, planning#675). Test sends the
 * SAVED command, so a role whose binding changed in the draft is not testable.
 */
import { type DeviceInfo, type RemoteBindingAction, type RemoteSendResult } from '@dominevo/types'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FormField,
  Input,
  SegmentedChoice,
  Select,
  roleName as vocabRoleName,
  useDeviceManagerListDeviceIdsByCaps,
  humanRole,
  useMediaPlayerCommandsDescribe,
  useIsPhone,
  useRemoteSendCommand,
} from '@dominevo/ui-library'
import { Library, ListOrdered, Search } from 'lucide-react'
import type { TFunction } from 'i18next'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutomationDevices } from '../../pages/build/automation/automation-data'
import { CommandPanel } from './CommandPanel'
import { deviceLabel } from './binding-summary'
import { IrLibraryPicker } from './IrLibraryPicker'
import { type LearnStep, LearnSequence } from './LearnSequence'
import { withLibraryBindings, withLibraryDraft } from './ir-library-model'
import {
  filterRoleRows,
  groupRoleRows,
  POWER_STYLES,
  type RoleRow,
  roleRows,
  STATUS_BADGE,
  setPowerStyle,
  STATUS_FILTERS,
  statusCounts,
  type StatusFilter,
} from './media-commands-model'
import {
  applyDraft,
  type BindableRole,
  checkForSave,
  clearBinding,
  IR_CAP,
  setBinding,
} from './remote-config-model'
import { type RemoteEditorConfig } from './remote-editor-config'
import { SmartIrImportPanel } from './SmartIrImportPanel'
import { SourcesPanel } from './SourcesPanel'
import { useStoredEditorConfig } from './use-remote-editor-config'

export interface CommandsDialogProps {
  readonly device: DeviceInfo
  readonly open: boolean
  /** The configuration the tab's draft holds, shown instead of the stored one. */
  readonly kept?: RemoteEditorConfig | null
  /** The operator confirmed the edit: the tab's draft takes this configuration. */
  readonly onKeep: (config: RemoteEditorConfig) => string | null
  readonly onClose: () => void
}

export function CommandsDialog({
  device,
  open,
  kept = null,
  onKeep,
  onClose,
}: CommandsDialogProps): ReactNode {
  const { t } = useTranslation()
  const stored = useStoredEditorConfig(device.id, open)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent width="wide" placement="sheet-on-mobile" scroll="body">
        {stored.data === undefined ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('remote.commands.title', { name: device.name })}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              {stored.status === 'error' ? (
                <ErrorBox
                  title={t('remote.dialog.unreadable')}
                  message={stored.error?.message ?? ''}
                  onRetry={() => stored.refetch()}
                />
              ) : (
                <p role="status" className="text-xs text-foreground-subtle">
                  {t('remote.dialog.loading')}
                </p>
              )}
            </DialogBody>
          </>
        ) : (
          <CommandsForm
            device={device}
            saved={stored.data}
            initial={kept ?? stored.data}
            onKeep={onKeep}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

interface FormProps {
  readonly device: DeviceInfo
  /** What the capability stores: Test sends this, so it decides which roles are testable. */
  readonly saved: RemoteEditorConfig
  readonly initial: RemoteEditorConfig
  readonly onKeep: (config: RemoteEditorConfig) => string | null
  readonly onClose: () => void
}

function describeResult(result: RemoteSendResult, t: TFunction): string {
  switch (result.status) {
    case 'sent':
      return t('remote.test.sent', { count: result.sends })
    case 'skipped':
      return t('remote.test.skipped')
    case 'refused':
      return t(`remote.test.refused.${result.reason}`, {
        detail: result.detail ?? '',
      })
  }
}

function RoleChip({
  row,
  selected,
  onSelect,
}: {
  readonly row: RoleRow
  readonly selected: boolean
  readonly onSelect: () => void
}): ReactNode {
  const { t } = useTranslation()
  const tone = selected
    ? 'border-primary bg-primary/10'
    : row.status === 'missing'
      ? 'border-dashed border-warning bg-warning/10'
      : 'border-border bg-surface hover:bg-surface-hover'
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onSelect}
      aria-pressed={selected}
      data-testid={`role-${row.role}`}
      className={`h-auto gap-2 py-1.5 text-foreground ${tone}`}
    >
      <span>{row.label}</span>
      <Badge variant={STATUS_BADGE[row.status]} size="sm">
        {t(`remote.commands.status.${row.status}`)}
      </Badge>
    </Button>
  )
}

/** The vocabulary's name; a role it does not know reads as words, never as the raw id. */
function readableRole(row: RoleRow, language: string): string {
  const name = vocabRoleName(row.role, language)
  const plain = humanRole(row.role)
  return name === row.role || name.toLowerCase() === plain.toLowerCase() ? plain : name
}

function bindableOf(row: RoleRow): BindableRole {
  const custom = row.role.startsWith('custom:')
  return {
    role: row.role,
    name: custom ? row.label : null,
    custom,
    inLayout: true,
  }
}

/** The power style, above the Power keys it decides: one toggle key, or an on and an off key. */
function PowerStyle({
  power,
  resolved,
  onChange,
}: {
  readonly power: RemoteEditorConfig['power']
  readonly resolved: 'discrete' | 'toggle' | 'none' | undefined
  readonly onChange: (power: RemoteEditorConfig['power']) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <section className="space-y-2" data-testid="commands-power">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs text-foreground-muted">{t('remote.commands.powerStyle')}</span>
        <div className="min-w-0 overflow-x-auto">
          {' '}
          <SegmentedChoice
            label={t('remote.commands.powerStyle')}
            value={power}
            onChange={onChange}
            options={POWER_STYLES.map((value) => ({
              value,
              label: t(`remote.commands.power.${value}`),
            }))}
          />
        </div>
      </div>
      <p className="text-xs text-foreground-muted">
        {t(`remote.commands.powerHint.${power}`)}
        {resolved !== undefined && (
          <>
            {' '}
            {t('remote.commands.powerNow', {
              style: t(`remote.commands.powerResolved.${resolved}`),
            })}
          </>
        )}
      </p>
    </section>
  )
}

function CommandsForm({ device, saved, initial, onKeep, onClose }: FormProps): ReactNode {
  const [keepRefusal, setKeepRefusal] = useState<string | null>(null)
  const { t, i18n } = useTranslation()
  const [config, setConfig] = useState<RemoteEditorConfig>(initial)
  const [selectedRole, setSelectedRole] = useState<string | null>(null)
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')
  // The IR library takes the body over, for the role it was opened from.
  // The role the library was opened for (the sheet closes meanwhile): null = closed.
  const [libraryRole, setLibraryRole] = useState<string | null>(null)
  // Learn in sequence takes the body over too, one missing key at a time.
  // The keys the sequence walks, fixed when it opens: binding one must not reshuffle the list.
  const [sequenceSteps, setSequenceSteps] = useState<readonly LearnStep[] | null>(null)
  const isPhone = useIsPhone()
  const [results, setResults] = useState<Readonly<Record<string, string>>>({})
  const described = useMediaPlayerCommandsDescribe({ deviceId: device.id })
  const devices = useAutomationDevices()
  const transmitterIds = useDeviceManagerListDeviceIdsByCaps({
    capNames: [IR_CAP],
  })
  const send = useRemoteSendCommand()

  const transmitters = useMemo(() => {
    const ids = new Set(transmitterIds.data ?? [])
    return devices.filter((d) => ids.has(d.id))
  }, [devices, transmitterIds.data])
  // The server names a role in English; the operator reads the vocabulary's name in their language.
  const rows = useMemo(
    () =>
      roleRows(described.data, config).map((row) =>
        row.role.startsWith('custom:') ? row : { ...row, label: readableRole(row, i18n.language) },
      ),
    [described.data, config, i18n.language],
  )
  const labelOf = (row: RoleRow): string => row.label
  const shownRows = useMemo(() => filterRoleRows(rows, filter, query), [rows, filter, query])
  const counts = statusCounts(rows)
  const selected = rows.find((r) => r.role === selectedRole)
  const roles = useMemo(() => rows.map(bindableOf), [rows])
  const savedRoles = useMemo(
    () =>
      new Set(
        (described.data?.roles ?? [])
          .filter((c) => c.resolution === 'override')
          .map((c) => c.role)
          .filter(
            (role) =>
              JSON.stringify(config.bindings[role]) === JSON.stringify(saved.bindings[role]),
          ),
      ),
    [described.data, config.bindings, saved.bindings],
  )
  const check = checkForSave(config)

  const doTest = async (role: string): Promise<void> => {
    try {
      const result = await send.mutateAsync({
        deviceId: device.id,
        role,
        repeat: 1,
      })
      setResults((prev) => ({ ...prev, [role]: describeResult(result, t) }))
    } catch (err: unknown) {
      setResults((prev) => ({
        ...prev,
        [role]: err instanceof Error ? err.message : String(err),
      }))
    }
  }
  const bind = (role: string, action: RemoteBindingAction): void =>
    setConfig((prev) => setBinding(prev, role, action))

  const openLibrary = (): void => {
    setLibraryRole((selected ?? rows[0])?.role ?? null)
    setSelectedRole(null)
  }
  if (sequenceSteps !== null && config.defaultTransmitterId !== null) {
    return (
      <LearnSequence
        steps={sequenceSteps}
        transmitterId={config.defaultTransmitterId}
        onBind={(role, binding) => bind(role, binding.action)}
        onBack={() => setSequenceSteps(null)}
      />
    )
  }
  if (libraryRole !== null && config.defaultTransmitterId !== null) {
    const target = rows.find((r) => r.role === libraryRole) ?? rows[0]
    if (target !== undefined) {
      return (
        <IrLibraryPicker
          role={bindableOf(target)}
          roleLabel={labelOf(target)}
          roles={roles}
          roleLabelOf={(role) => {
            const row = rows.find((r) => r.role === role)
            return row === undefined ? vocabRoleName(role, i18n.language) : labelOf(row)
          }}
          config={config}
          transmitterId={config.defaultTransmitterId}
          onUse={(match, remember) => {
            setConfig((prev) => withLibraryBindings(prev, [match], remember))
            setLibraryRole(null)
          }}
          onBindAll={(draft, remember) => {
            setConfig((prev) => withLibraryDraft(prev, draft, remember))
            setLibraryRole(null)
          }}
          onBack={() => setLibraryRole(null)}
        />
      )
    }
  }

  const powerRole = selected !== undefined && selected.group === 'power'
  const rolePanel: ReactNode =
    selected === undefined ? (
      <div
        className="rounded-lg border border-dashed border-border p-4 text-sm text-foreground-muted"
        data-testid="binding-hint"
      >
        {t('remote.commands.pick')}
      </div>
    ) : (
      <>
        {powerRole && (
          <PowerStyle
            power={config.power}
            resolved={described.data?.power}
            onChange={(power) => setConfig((prev) => setPowerStyle(prev, power))}
          />
        )}
        <CommandPanel
          key={selected.role}
          role={bindableOf(selected)}
          roles={roles}
          name={labelOf(selected)}
          status={selected.status}
          config={config}
          binding={config.bindings[selected.role]}
          devices={devices}
          transmitters={transmitters}
          testable={savedRoles.has(selected.role)}
          testResult={results[selected.role] ?? null}
          onBind={(action) => bind(selected.role, action)}
          onUseBinding={(next) => bind(selected.role, next.action)}
          onLibrary={openLibrary}
          onClear={() => setConfig((prev) => clearBinding(prev, selected.role))}
          onTest={() => void doTest(selected.role)}
        />
      </>
    )
  const statusLabel = (status: StatusFilter): string => t(`remote.commands.filter.${status}`)
  const unanswered = described.data === undefined
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('remote.commands.title', { name: device.name })}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={config.defaultTransmitterId === null}
            title={
              config.defaultTransmitterId === null ? t('remote.library.noTransmitter') : undefined
            }
            onClick={openLibrary}
            data-testid="commands-import-library"
          >
            <Library className="h-4 w-4" aria-hidden />
            {t('remote.commands.importLibrary')}
          </Button>
          <Button
            variant="outline"
            disabled={config.defaultTransmitterId === null || counts.missing === 0}
            title={
              config.defaultTransmitterId === null
                ? t('remote.library.noTransmitter')
                : counts.missing === 0
                  ? t('remote.commands.learnSequenceNone')
                  : undefined
            }
            onClick={() => {
              setSequenceSteps(
                rows
                  .filter((row) => row.status === 'missing')
                  .map((row) => ({ role: row.role, label: labelOf(row) })),
              )
              setSelectedRole(null)
            }}
            data-testid="commands-learn-sequence"
          >
            <ListOrdered className="h-4 w-4" aria-hidden />
            {t('remote.commands.learnSequence')}
          </Button>
          <div className="w-full sm:ml-auto sm:w-64">
            <FormField label={t('remote.dialog.transmitter')}>
              <Select
                value={
                  config.defaultTransmitterId === null ? '' : String(config.defaultTransmitterId)
                }
                options={[
                  { value: '', label: t('remote.dialog.noTransmitter') },
                  ...transmitters.map((d) => ({
                    value: String(d.id),
                    label: deviceLabel(d),
                  })),
                ]}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    defaultTransmitterId: e.target.value === '' ? null : Number(e.target.value),
                  }))
                }
                data-testid="remote-transmitter"
              />
            </FormField>
          </div>
        </div>
        {unanswered && described.status === 'error' ? (
          <ErrorBox
            title={t('remote.commands.unreadable')}
            message={described.error?.message ?? ''}
            onRetry={() => void described.refetch()}
          />
        ) : unanswered ? (
          <p role="status" className="text-xs text-foreground-subtle">
            {t('remote.dialog.loading')}
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="sm:max-w-xs sm:flex-1">
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('remote.commands.search')}
                  aria-label={t('remote.commands.search')}
                  leftSlot={<Search className="size-4 text-foreground-subtle" aria-hidden />}
                  data-testid="commands-search"
                />
              </div>
              <SegmentedChoice<StatusFilter>
                label={t('remote.commands.filter.label')}
                value={filter}
                onChange={setFilter}
                options={STATUS_FILTERS.map((value) => ({
                  value,
                  label: `${statusLabel(value)} ${String(counts[value])}`,
                }))}
              />
              <span
                className="text-sm text-foreground-muted sm:ml-auto"
                data-testid="commands-summary"
              >
                {t('remote.commands.summary', counts)}
              </span>
            </div>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_22rem]">
              <div className="flex min-w-0 flex-col gap-4" data-testid="commands-roles">
                {shownRows.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border p-4 text-sm text-foreground-muted">
                    {t('remote.commands.noMatch')}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setQuery('')
                        setFilter('all')
                      }}
                    >
                      {t('remote.commands.clearSearch')}
                    </Button>
                  </div>
                ) : (
                  groupRoleRows(shownRows).map((entry) => (
                    <section key={entry.group} className="flex flex-col gap-2">
                      <h3 className="text-xs font-semibold uppercase text-foreground-muted">
                        {t(`remote.roleGroup.${entry.group}`)}
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {entry.rows.map((row) => (
                          <RoleChip
                            key={row.role}
                            row={row}
                            selected={row.role === selectedRole}
                            onSelect={() => setSelectedRole(row.role)}
                          />
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </div>
              {isPhone ? (
                <Dialog
                  open={selected !== undefined}
                  onOpenChange={(next) => !next && setSelectedRole(null)}
                >
                  <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
                    <DialogHeader>
                      <DialogTitle>{selected === undefined ? '' : labelOf(selected)}</DialogTitle>
                    </DialogHeader>
                    <DialogBody className="space-y-4">{rolePanel}</DialogBody>
                  </DialogContent>
                </Dialog>
              ) : (
                <div className="flex min-w-0 flex-col gap-4 self-start">{rolePanel}</div>
              )}
            </div>
          </>
        )}
        <SourcesPanel config={config} onChange={setConfig} />
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">{t('remote.import.title')}</h3>
          <h4 className="text-xs font-medium text-foreground-muted">
            {t('remote.import.smartirTitle')}
          </h4>
          <SmartIrImportPanel
            transmitterId={config.defaultTransmitterId}
            onApply={(draft) => setConfig((prev) => applyDraft(prev, draft))}
          />
        </section>
        {check.incomplete.length > 0 && (
          <p role="alert" className="text-xs text-warning" data-testid="remote-incomplete">
            {t('remote.dialog.incomplete', { count: check.incomplete.length })}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        {keepRefusal !== null && (
          <p role="alert" className="text-xs text-danger" data-testid="remote-keep-refusal">
            {keepRefusal}
          </p>
        )}
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          disabled={check.config === null || unanswered}
          onClick={() => {
            if (check.config === null || unanswered) return
            const refusal = onKeep(check.config)
            if (refusal === null) onClose()
            else setKeepRefusal(refusal)
          }}
          data-testid="remote-save"
        >
          {t('customize.table.keep')}
        </Button>
      </DialogFooter>
    </>
  )
}
