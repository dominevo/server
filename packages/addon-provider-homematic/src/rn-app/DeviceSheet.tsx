/**
 * DeviceSheet — one CCU device: identity, health, live values, button events (central link, the event
 * program, presses), the heating groups, direct links and faults it takes part in; and renaming or
 * deleting it. Every read that fails says so, and every write asks first.
 */
import React, { useMemo, useState } from 'react'
import { useKitLanguage } from '@dominevo/viewer-kit'
import {
  CcuDeviceStateSchema,
  ConfirmInboxResultSchema,
  CcuFaultsResultSchema,
  CcuLinksResultSchema,
  HeatingOverviewSchema,
  OkResultSchema,
  ServiceMessagesResultSchema,
  type CcuDeviceRow,
  type CcuLink,
  type CcuProgramsResult,
  type ChannelValues,
  type ConfigValue,
  type ValueParam,
  type KeyChannelLink,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { centralKey } from '../ui/central-key.js'
import { deviceIssue } from '../ui/ccu-health.js'
import { belongsToDevice, ccuInterfaceOf } from '../ui/device-route.js'
import { percentOrDash, textOrDash } from '../ui/format.js'
import { asEditable } from '../ui/param-edit.js'
import { valueText } from '../ui/value-format.js'
import { EVENTS_LABEL, keyEventStatuses, type KeyEventStatus } from '../ui/key-event-programs.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { confirmInboxInput, whenText } from './ccu-model.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Fact,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  type Tone,
} from './CcuUi.js'
import { CcuDeviceDetail } from './CcuDeviceDetail.js'
import { ConfigSheet } from './ConfigSheet.js'
import { DeleteSheet } from './DeleteSheet.js'
import { SetValueSheet } from './SetValueSheet.js'
import { RenameSheet } from './RenameSheet.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export interface ProgramsRead {
  readonly data: CcuProgramsResult | undefined
  readonly error: string | null
}

export interface DeviceSheetProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly device: CcuDeviceRow
  readonly programs: ProgramsRead
  readonly onClose: () => void
  /** A write changed what the list shows (a rename, a central link, a program). */
  readonly onChanged: () => void
}

function channelLabel(channel: ChannelValues): string {
  return channel.name ?? `${channel.type ?? channel.address} · ${channel.index}`
}

function eventsTone(state: KeyEventStatus['state']): Tone {
  return state === 'ok' ? 'success' : state === 'unknown' ? 'info' : 'warning'
}

function endpointLabel(endpoint: CcuLink['sender']): string {
  const name = endpoint.name ?? endpoint.deviceName
  return name === null ? endpoint.address : `${name} (${endpoint.address})`
}

type Mode = 'detail' | 'rename' | 'delete' | 'config'

export function DeviceSheet(props: DeviceSheetProps): React.JSX.Element {
  const { trpc, integrationId, device, programs, onClose, onChanged } = props
  const t = useCcuT()
  const language = useKitLanguage().resolved
  const write = useCcuWrite(trpc)
  const [mode, setMode] = useState<Mode>('detail')
  const [setting, setSetting] = useState<{
    readonly channel: ChannelValues
    readonly param: ValueParam
  } | null>(null)
  const device$ = useMemo(
    () => ({ integrationId, address: device.address }),
    [integrationId, device.address],
  )
  const list = useMemo(() => ({ integrationId }), [integrationId])
  const state = useCcuData(trpc, 'getCcuDeviceState', device$, CcuDeviceStateSchema)
  const groups = useCcuData(trpc, 'listHeatingGroups', list, HeatingOverviewSchema)
  const links = useCcuData(trpc, 'listCcuLinks', list, CcuLinksResultSchema)
  const messages = useCcuData(trpc, 'listServiceMessages', list, ServiceMessagesResultSchema)
  const faults = useCcuData(trpc, 'listCcuFaults', list, CcuFaultsResultSchema)

  const name = device.name ?? device.address
  const yes = t('detail.yes')
  const no = t('detail.no')
  const unknown = t('detail.unknown')
  const flag = (value: boolean | null): string => (value === null ? unknown : value ? yes : no)
  const hmip = device.type.toUpperCase().startsWith('HMIP')

  if (mode === 'rename') {
    return (
      <RenameSheet
        trpc={trpc}
        integrationId={integrationId}
        device={device}
        onClose={() => setMode('detail')}
        onChanged={onChanged}
      />
    )
  }
  if (mode === 'config') {
    return (
      <ConfigSheet
        trpc={trpc}
        integrationId={integrationId}
        device={device}
        onClose={() => setMode('detail')}
      />
    )
  }
  if (mode === 'delete') {
    return (
      <DeleteSheet
        trpc={trpc}
        integrationId={integrationId}
        device={device}
        onClose={() => setMode('detail')}
        onDeleted={() => {
          onChanged()
          onClose()
        }}
      />
    )
  }

  const statuses =
    programs.data === undefined
      ? undefined
      : keyEventStatuses(
          device.keyChannels.map((channel) => channel.address),
          programs.data.programs,
          programs.data.keyReferencesUnreadable === true,
        )
  const missingEvents = statuses?.some((status) => status.state !== 'ok') === true
  const stateChannels = state.data?.channels ?? []

  const setCentral = async (channel: KeyChannelLink): Promise<void> => {
    const enable = channel.central !== 'on'
    const label = channel.name ?? `${name} ch${channel.index}`
    const done = await write({
      action: 'setButtonEvents',
      input: { integrationId, address: channel.address, enabled: enable },
      schema: OkResultSchema,
      title: t(enable ? 'devices.enableButtonEvents' : 'devices.disableButtonEvents'),
      message: t(
        enable ? 'devices.enableButtonEventsMessage' : 'devices.disableButtonEventsMessage',
        { name: label },
      ),
      confirmLabel: t(enable ? 'devices.enableButtonEvents' : 'devices.disableButtonEvents'),
    })
    if (done !== null) {
      onChanged()
      state.reload()
    }
  }

  const send = async (
    channel: ChannelValues,
    param: ValueParam,
    value: ConfigValue,
  ): Promise<boolean> => {
    const isPress = param.type === 'ACTION'
    const done = await write({
      action: 'setCcuValue',
      input: {
        integrationId,
        channel: channel.address,
        parameter: param.parameter,
        value,
        ...(device.deviceId === null ? {} : { deviceId: device.deviceId }),
      },
      schema: OkResultSchema,
      title: t('panel.writeTitle'),
      message: isPress
        ? t('panel.pressMessage', { parameter: param.parameter, channel: channelLabel(channel) })
        : t('panel.writeMessage', {
            parameter: param.parameter,
            channel: channelLabel(channel),
            value: String(asEditable({ ...param, value }).value),
          }),
      confirmLabel: t('panel.writeConfirm'),
    })
    if (done === null) return false
    onChanged()
    state.reload()
    return true
  }

  const confirmInbox = async (): Promise<void> => {
    const done = await write({
      action: 'confirmCcuInboxDevice',
      input: confirmInboxInput(integrationId, device.address),
      schema: ConfirmInboxResultSchema,
      title: t('inbox.confirmTitle'),
      message: t('inbox.confirmMessage', { name }),
      confirmLabel: t('inbox.confirmLabel'),
    })
    if (done !== null) onChanged()
  }

  const press = async (channelAddress: string, parameter: string): Promise<void> => {
    const channel = stateChannels.find((candidate) => candidate.address === channelAddress)
    const param = channel?.values.find((candidate) => candidate.parameter === parameter)
    if (channel !== undefined && param !== undefined) await send(channel, param, true)
  }

  const createProgram = async (): Promise<void> => {
    const done = await write({
      action: 'ensureCcuKeyEventProgram',
      input: {
        integrationId,
        deviceAddress: device.address,
        channelAddresses: device.keyChannels.map((channel) => channel.address),
      },
      schema: OkResultSchema,
      title: t('detail.createProgramTitle'),
      message: t('detail.createProgramMessage', { name }),
      confirmLabel: t('detail.createProgramConfirm'),
    })
    if (done !== null) {
      onChanged()
      state.reload()
    }
  }

  const issue = deviceIssue(device)
  const ownGroups = (groups.data?.groups ?? []).filter(
    (group) =>
      belongsToDevice(group.deviceAddress, device.address) ||
      group.members.some((member) => belongsToDevice(member.address, device.address)),
  )
  const ownLinks = (links.data?.links ?? []).filter(
    (link) =>
      belongsToDevice(link.sender.address, device.address) ||
      belongsToDevice(link.receiver.address, device.address),
  )
  const ownFault = (faults.data?.faults ?? []).find((row) => row.address === device.address)
  const ownMessages = (messages.data?.messages ?? []).filter((message) =>
    belongsToDevice(message.address, device.address),
  )
  const unreported = faults.data?.unreported.includes(device.address) === true
  const liveValues = stateChannels.flatMap((channel) =>
    channel.values
      .filter((param) => param.readable || param.writable)
      .map((param) => ({ channel, param, key: `${channel.address}/${param.parameter}` })),
  )

  return (
    <SheetFrame title={name} subtitle={device.type} onClose={onClose} testID="ccu-device-sheet">
      <Block title={t('detail.identityTitle')}>
        <CardRow first>
          <Fact label={t('detail.fieldName')} value={textOrDash(device.name)} />
          <Fact label={t('detail.fieldAddress')} value={device.address} />
          <Fact label={t('detail.fieldType')} value={device.type} />
          <Fact
            label={t('detail.fieldFirmware')}
            value={`${textOrDash(device.firmware)}${
              device.updatable === true && device.availableFirmware !== null
                ? ` · ${t('devices.updateTo', { version: device.availableFirmware })}`
                : ''
            }`}
          />
          <Fact label={t('detail.fieldInterface')} value={ccuInterfaceOf(device.type)} />
          <Fact label={t('detail.fieldRooms')} value={textOrDash(device.rooms.join(', '))} />
          <Fact
            label={t('detail.fieldFunctions')}
            value={textOrDash(device.functions.join(', '))}
          />
          <Fact
            label={t('detail.dominevoDevice')}
            value={device.deviceId === null ? t('detail.notAdopted') : `#${device.deviceId}`}
          />
        </CardRow>
      </Block>

      {device.deviceId === null ? null : <CcuDeviceDetail deviceId={device.deviceId} />}

      <Block title={t('detail.stateTitle')}>
        <CardRow first>
          {issue === 'ok' ? <Pill label={t('devices.ok')} tone="success" /> : null}
          <Fact
            label={t('detail.fieldSignal')}
            value={device.rssi === null ? '—' : `${device.rssi} dBm`}
          />
          <Fact
            label={t('detail.fieldDuty')}
            value={
              device.dutyCycleLimited === true
                ? t('devices.dutyLimited')
                : percentOrDash(device.dutyCycle)
            }
          />
          <Fact label={t('detail.fieldUnreach')} value={flag(device.unreach)} />
          <Fact label={t('detail.fieldBattery')} value={flag(device.lowBattery)} />
          <Fact label={t('detail.fieldConfigPending')} value={flag(device.configPending)} />
        </CardRow>
        {state.error !== null ? (
          <CardRow>
            <ReadWarning
              title={t('detail.stateUnavailable')}
              message={state.error}
              onRetry={state.reload}
            />
          </CardRow>
        ) : state.data === undefined ? (
          <CardRow>
            <BlockSkeleton />
          </CardRow>
        ) : liveValues.length === 0 ? (
          <CardRow>
            <Muted text={t('detail.noValues')} />
          </CardRow>
        ) : (
          liveValues.map(({ channel, param, key }) => (
            <CardRow key={key}>
              <Fact
                label={`${channelLabel(channel)} · ${param.parameter}`}
                value={
                  param.readable && typeof param.value === 'boolean'
                    ? param.value
                      ? t('panel.yes')
                      : t('panel.no')
                    : (valueText(param) ?? '—')
                }
              />
              {param.writable ? (
                <ActionButton
                  tone="neutral"
                  label={
                    param.type === 'ACTION'
                      ? t('panel.press')
                      : param.type === 'BOOL'
                        ? param.value === true
                          ? t('panel.turnOff')
                          : t('panel.turnOn')
                        : t('panel.setAction')
                  }
                  onPress={() => {
                    if (param.type === 'ACTION') void send(channel, param, true)
                    else if (param.type === 'BOOL') void send(channel, param, param.value !== true)
                    else setSetting({ channel, param })
                  }}
                />
              ) : null}
            </CardRow>
          ))
        )}
      </Block>

      {device.keyChannels.length > 0 ? (
        <Block title={t('detail.eventsTitle')}>
          <CardRow first>
            <Muted text={t('detail.eventsHint')} />
            {programs.error !== null ? (
              <ReadWarning title={t('detail.programsUnavailable')} message={programs.error} />
            ) : null}
            {missingEvents && !hmip ? <Muted text={t('detail.createProgramUnavailable')} /> : null}
            {missingEvents && hmip ? (
              <ActionButton
                label={t('detail.createProgram')}
                onPress={() => void createProgram()}
              />
            ) : null}
          </CardRow>
          {device.keyChannels.map((channel) => {
            const status = statuses?.find((s) => s.address === channel.address)
            const pressable = stateChannels
              .find((candidate) => candidate.address === channel.address)
              ?.values.filter((param) => param.type === 'ACTION' && param.writable)
            return (
              <CardRow key={channel.address}>
                <Primary
                  text={channel.name ?? t('devices.buttonChannel', { index: channel.index })}
                />
                <Pill
                  label={`${t('detail.colCentral')}: ${t(centralKey(channel.central))}`}
                  tone={channel.central === 'on' ? 'success' : 'warning'}
                />
                {status === undefined ? null : (
                  <Pill label={t(EVENTS_LABEL[status.state])} tone={eventsTone(status.state)} />
                )}
                {status !== undefined && status.state === 'missing' ? (
                  <Muted text={t('detail.programNone')} />
                ) : null}
                {status !== undefined && status.state === 'inactive' ? (
                  <Muted
                    text={t('detail.programInactive', { names: status.programs.join(', ') })}
                  />
                ) : null}
                {status !== undefined && status.state === 'ok' ? (
                  <Muted text={status.programs.join(', ')} />
                ) : null}
                {channel.central !== 'unknown' && channel.links.length > 0 ? (
                  <Muted
                    text={t('devices.directLinks', {
                      targets: channel.links
                        .map(
                          (link) => link.receiverName ?? link.receiverDeviceName ?? link.receiver,
                        )
                        .join(', '),
                    })}
                  />
                ) : null}
                <ActionButton
                  label={t(
                    channel.central === 'on'
                      ? 'devices.disableButtonEvents'
                      : 'devices.enableButtonEvents',
                  )}
                  onPress={() => void setCentral(channel)}
                />
                {(pressable ?? []).map((param) => (
                  <ActionButton
                    key={param.parameter}
                    label={
                      param.parameter === 'PRESS_LONG'
                        ? t('detail.pressLong')
                        : t('detail.pressShort')
                    }
                    onPress={() => void press(channel.address, param.parameter)}
                  />
                ))}
              </CardRow>
            )
          })}
        </Block>
      ) : null}

      <Block title={t('detail.groupsTitle')}>
        <CardRow first>
          {groups.error !== null ? (
            <ReadWarning
              title={t('detail.groupsUnavailable')}
              message={groups.error}
              onRetry={groups.reload}
            />
          ) : groups.data === undefined ? (
            <BlockSkeleton />
          ) : groups.data.groupsError ? (
            <ReadWarning title={t('detail.groupsUnavailable')} message={groups.data.groupsError} />
          ) : (
            <Muted
              text={
                ownGroups.length === 0
                  ? t('detail.groupsNone')
                  : ownGroups
                      .map((group) => `${group.name} (${group.typeLabel ?? group.type})`)
                      .join(', ')
              }
            />
          )}
        </CardRow>
      </Block>

      <Block title={t('detail.linksTitle')}>
        {links.error !== null ? (
          <CardRow first>
            <ReadWarning
              title={t('detail.linksUnavailable')}
              message={links.error}
              onRetry={links.reload}
            />
          </CardRow>
        ) : links.data === undefined ? (
          <CardRow first>
            <BlockSkeleton />
          </CardRow>
        ) : ownLinks.length === 0 ? (
          <CardRow first>
            <Muted text={t('detail.linksNone')} />
          </CardRow>
        ) : (
          ownLinks.map((link, index) => (
            <CardRow key={`${link.sender.address}>${link.receiver.address}`} first={index === 0}>
              <Muted text={t('detail.colSender')} />
              <Primary text={endpointLabel(link.sender)} />
              <Muted text={t('detail.colReceiver')} />
              <Primary text={endpointLabel(link.receiver)} />
            </CardRow>
          ))
        )}
      </Block>

      <Block title={t('detail.faultsTitle')}>
        {faults.error !== null ? (
          <CardRow first>
            <ReadWarning
              title={t('detail.faultsUnavailable')}
              message={faults.error}
              onRetry={faults.reload}
            />
          </CardRow>
        ) : null}
        {messages.error !== null ? (
          <CardRow first={faults.error === null}>
            <ReadWarning
              title={t('detail.messagesUnavailable')}
              message={messages.error}
              onRetry={messages.reload}
            />
          </CardRow>
        ) : messages.data?.error ? (
          <CardRow first={faults.error === null}>
            <ReadWarning title={t('detail.messagesUnavailable')} message={messages.data.error} />
          </CardRow>
        ) : null}
        {ownFault?.faults.map((fault) => (
          <CardRow key={fault.code}>
            <Pill label={fault.code} tone={fault.severity === 'error' ? 'danger' : 'warning'} />
            <Primary text={fault.label} />
          </CardRow>
        ))}
        {ownMessages.map((message) => (
          <CardRow key={message.id}>
            <Pill label={textOrDash(message.type)} tone="warning" />
            <Muted text={whenText(message.timestamp, language)} />
          </CardRow>
        ))}
        {unreported && ownFault === undefined ? (
          <CardRow>
            <Muted text={t('detail.faultsUnreported')} />
          </CardRow>
        ) : null}
        {faults.data !== undefined &&
        messages.data !== undefined &&
        messages.data.error === null &&
        !unreported &&
        ownFault === undefined &&
        ownMessages.length === 0 ? (
          <CardRow first>
            <Muted text={t('detail.faultsNone')} />
          </CardRow>
        ) : null}
      </Block>

      {device.inbox === true ? (
        <ActionButton
          label={t('inbox.confirmAction')}
          icon="check"
          tone="primary"
          onPress={() => void confirmInbox()}
        />
      ) : null}
      <ActionButton
        label={t('devices.renameAction')}
        icon="pencil"
        onPress={() => setMode('rename')}
      />
      <ActionButton
        label={t('devices.deleteAction')}
        icon="trash"
        tone="danger"
        onPress={() => setMode('delete')}
      />
      {setting === null ? null : (
        <SetValueSheet
          param={setting.param}
          channelLabel={channelLabel(setting.channel)}
          onClose={() => setSetting(null)}
          onSet={async (value) => {
            if (await send(setting.channel, setting.param, value)) setSetting(null)
          }}
        />
      )}
    </SheetFrame>
  )
}
