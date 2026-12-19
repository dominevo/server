/**
 * The selected role of the Commands modal (planning#1340), read top to bottom:
 * how it resolves (a native key, an operator command, nothing), what the
 * command does in plain words, the transmitter it goes through, the code it
 * sends (an infrared train in µs, or the capability call), then the actions —
 * Replace, Test, Restore native — and the device / command pickers while
 * changing. A role with no command offers the three ways to give it one. Test
 * sends the SAVED command once. A source's own binding uses it with `plain`
 * (no resolution, no key icon).
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import { type RemoteBinding, type RemoteBindingAction, remoteRoleIcon } from '@dominevo/types'
import {
  Badge,
  Button,
  CopyButton,
  FormField,
  Select,
  useDisplayIconResolver,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AutomationDevice } from '../../pages/build/automation/automation-data'
import { CommandStep } from '../../pages/build/flow/CommandStep'
import { CodeWays } from './CodeWays'
import { LibraryFileInUse, LibrarySuggestion } from './LibraryInUse'
import { bindingOfCommand, commandOfBinding } from './remote-command'
import {
  type BindingCode,
  type BindingDescription,
  bindingCode,
  deviceLabel,
  describeBinding,
} from './binding-summary'
import { STATUS_BADGE, type RoleStatus } from './media-commands-model'
import {
  type BindableRole,
  BLANK_ACTION,
  isCompleteAction,
  transmitterOf,
  withTransmitter,
} from './remote-config-model'

export interface CommandPanelProps {
  readonly role: BindableRole
  readonly roles: readonly BindableRole[]
  readonly name: string
  /** How the role resolves now; absent for a source's own binding (`plain`). */
  readonly status?: RoleStatus
  /** The draft: its remembered library file feeds the suggestion. */
  readonly config: RemoteEditorConfig
  readonly binding: RemoteBinding | undefined
  readonly devices: readonly AutomationDevice[]
  readonly transmitters: readonly AutomationDevice[]
  /** The saved config has a command for this role, so a press can be tested. */
  readonly testable: boolean
  /** The last test's outcome, as a sentence; null before any. */
  readonly testResult: string | null
  readonly onBind: (action: RemoteBindingAction) => void
  /** A complete binding (a learned or suggested code) for this key. */
  readonly onUseBinding: (binding: RemoteBinding) => void
  /** Open the IR library for this key. */
  readonly onLibrary?: () => void
  readonly onClear: () => void
  /** A source's panel: no key icon and no key badges (custom, not in the layout). */
  readonly plain?: boolean
  /** Absent where there is nothing saved to send (a source being edited). */
  readonly onTest?: () => void
}

function DescriptionText({ description }: { readonly description: BindingDescription }): ReactNode {
  const { t } = useTranslation()
  switch (description.kind) {
    case 'unbound':
      return t('remote.panel.noCode')
    case 'incomplete':
      return t('remote.panel.incomplete')
    case 'infrared':
      if (description.pulses === null) {
        return t('remote.panel.infrared', { target: description.target })
      }
      return description.carrierKhz === null
        ? t('remote.panel.infraredPulses', {
            count: description.pulses,
            target: description.target,
          })
        : t('remote.panel.infraredPulsesCarrier', {
            count: description.pulses,
            khz: description.carrierKhz,
            target: description.target,
          })
    case 'call':
      return t('remote.panel.call', {
        call: description.call,
        target: description.target,
      })
  }
}

/** One labelled row of the panel. */
function Row({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-2">
      <dt className="text-xs text-foreground-muted">{label}</dt>
      <dd className="min-w-0 text-xs text-foreground">{children}</dd>
    </div>
  )
}

/** The code as the transmitter or the capability receives it, with a copy button. */
function CodeBlock({
  code,
  role,
}: {
  readonly code: BindingCode
  readonly role: string
}): ReactNode {
  const { t } = useTranslation()
  const caption =
    code.kind === 'infrared'
      ? [
          t('remote.panel.codeRaw', { count: code.pulses }),
          ...(code.carrierKhz === null
            ? []
            : [t('remote.panel.codeCarrier', { khz: code.carrierKhz })]),
        ].join(' · ')
      : t('remote.panel.callCode')
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption text-foreground-subtle">{caption}</span>
        <CopyButton value={code.text} srLabel={t('remote.panel.copyCode')} />
      </div>
      <pre
        className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-surface p-2 font-mono text-caption leading-snug text-foreground"
        data-testid={`code-${role}`}
      >
        {code.text}
      </pre>
    </div>
  )
}

export function CommandPanel({
  role,
  roles,
  name,
  status,
  config,
  binding,
  devices,
  transmitters,
  testable,
  testResult,
  onBind,
  onUseBinding,
  onLibrary,
  onClear,
  plain = false,
  onTest,
}: CommandPanelProps): ReactNode {
  const { t } = useTranslation()
  const RoleIcon = useDisplayIconResolver()(remoteRoleIcon(role.role))
  const [editing, setEditing] = useState(false)
  // A native role is only shown until the operator chooses to override it.
  const [overriding, setOverriding] = useState(false)
  const complete = binding !== undefined && isCompleteAction(binding.action)
  const irTransmitter = binding === undefined ? null : transmitterOf(binding)
  const description = describeBinding(binding?.action, devices)
  const code = binding === undefined ? null : bindingCode(binding.action)
  // A stored call the vocabulary cannot name stays read-only (the rows above) until Change.
  const unrepresentable =
    binding !== undefined &&
    irTransmitter === null &&
    binding.action.cap !== '' &&
    commandOfBinding(binding.action).actionId === ''
  const nativeShown =
    !plain && binding === undefined && !overriding && (status === 'native' || status === 'restored')
  const pickCommand =
    binding !== undefined && irTransmitter === null && (editing || (!complete && !unrepresentable))
  return (
    <aside
      className="min-w-0 space-y-3 rounded border border-border bg-surface p-3"
      data-testid="binding-panel"
      aria-label={t('remote.panel.title', { name })}
    >
      <div className="flex flex-wrap items-center gap-2">
        {!plain && RoleIcon !== undefined && (
          <RoleIcon className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden />
        )}
        <h4 className="text-sm font-medium text-foreground">{name}</h4>
        {!plain && role.custom && <Badge variant="neutral">{t('remote.bindings.custom')}</Badge>}
        {irTransmitter !== null && <Badge variant="info">{t('remote.bindings.infrared')}</Badge>}
        {status !== undefined && (
          <Badge
            variant={STATUS_BADGE[status]}
            className="ml-auto"
            data-testid={`status-${role.role}`}
          >
            {t(`remote.commands.status.${status}`)}
          </Badge>
        )}
      </div>
      {nativeShown && (
        <>
          <p className="text-xs text-foreground-muted" data-testid={`native-${role.role}`}>
            {t(
              status === 'restored' ? 'remote.commands.restoredInfo' : 'remote.commands.nativeInfo',
            )}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOverriding(true)}
            data-testid={`override-${role.role}`}
          >
            {t('remote.commands.override')}
          </Button>
        </>
      )}
      {!nativeShown && (
        <dl className="space-y-2" data-testid="binding-description">
          <Row label={t('remote.panel.does')}>
            <span
              className={binding === undefined ? 'text-foreground-subtle' : undefined}
              data-testid={`summary-${role.role}`}
            >
              <DescriptionText description={description} />
            </span>
            {complete && (
              <span className="block text-foreground-muted">{t('remote.panel.repeatValue')}</span>
            )}
          </Row>
          {irTransmitter !== null && binding !== undefined && (
            <Row label={t('remote.panel.through')}>
              <Select
                aria-label={t('remote.bindings.transmitterFor', { name })}
                value={String(irTransmitter)}
                options={transmitters.map((d) => ({
                  value: String(d.id),
                  label: deviceLabel(d),
                }))}
                onChange={(e) => onBind(withTransmitter(binding, Number(e.target.value)).action)}
                data-testid={`transmitter-${role.role}`}
              />
            </Row>
          )}
          {code !== null && (
            <Row label={t('remote.panel.code')}>
              <CodeBlock code={code} role={role.role} />
            </Row>
          )}
        </dl>
      )}
      {pickCommand && binding !== undefined && (
        <FormField label={t('commands.change')}>
          <CommandStep
            step={commandOfBinding(binding.action)}
            devices={devices}
            variables={[]}
            singleTarget
            // a selected button never pops the modal: Choose opens it; Change on a
            // read-only call already was the click
            autoOpen={unrepresentable}
            onChange={(next) => {
              const action = bindingOfCommand(next)
              if (action !== null) onBind(action)
            }}
          />
        </FormField>
      )}
      {binding === undefined && !editing && !nativeShown && (
        <>
          <LibrarySuggestion
            config={config}
            role={role}
            transmitterId={config.defaultTransmitterId}
            onUse={onUseBinding}
          />
          <CodeWays
            transmitterId={config.defaultTransmitterId}
            onLibrary={onLibrary}
            onOther={() => {
              setEditing(true)
              onBind(BLANK_ACTION)
            }}
            onLearned={onUseBinding}
          />
        </>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {binding === undefined ? null : (
          <>
            {irTransmitter !== null && onLibrary !== undefined && (
              <Button
                size="sm"
                variant="outline"
                onClick={onLibrary}
                data-testid={`change-code-${role.role}`}
              >
                {t('remote.commands.replace')}
              </Button>
            )}
            {irTransmitter === null && (complete || unrepresentable) && !editing && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditing(true)}
                data-testid={`edit-${role.role}`}
              >
                {t('remote.commands.replace')}
              </Button>
            )}
            {onTest !== undefined && (
              <Button
                size="sm"
                variant="outline"
                disabled={!testable || !complete}
                title={testable ? undefined : t('remote.bindings.saveToTest')}
                onClick={onTest}
                data-testid={`test-${role.role}`}
              >
                {t('remote.bindings.test')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false)
                onClear()
              }}
              data-testid={`clear-${role.role}`}
            >
              {t(plain ? 'remote.bindings.clear' : 'remote.commands.restore')}
            </Button>
          </>
        )}
      </div>
      {testResult !== null && (
        <p
          role="status"
          className="text-xs text-foreground-muted"
          data-testid={`result-${role.role}`}
        >
          {testResult}
        </p>
      )}
      {onLibrary !== undefined && (
        <LibraryFileInUse
          config={config}
          roles={roles}
          transmitterId={config.defaultTransmitterId}
          onChange={onLibrary}
        />
      )}
    </aside>
  )
}
