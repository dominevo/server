/**
 * OverviewTab — what the CCU says about itself, its active faults (with the WatchDog reset), its radio
 * interfaces and its service messages (acknowledge one or all). A section the CCU could not answer
 * says why; "no faults" is only said by an answer that came back with none.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useKitLanguage } from '@dominevo/viewer-kit'
import {
  AcknowledgeAllResultSchema,
  CcuFaultsResultSchema,
  CcuOverviewSchema,
  OkResultSchema,
  ServiceMessagesResultSchema,
  type CcuFault,
  type CcuFaultRow,
  type ServiceMessage,
} from '../ccu/ccu-schemas.js'
import { isWatchdogAlarmKey } from '../homematic-watchdog-keys.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { percentOrDash, textOrDash } from '../ui/format.js'
import { severityRank } from '../ui/ccu-health.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { whenText } from './ccu-model.js'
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
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

function severityTone(severity: CcuFault['severity']): Tone {
  return severity === 'error' ? 'danger' : 'warning'
}

export interface OverviewTabProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  /** Opens a CCU device's sheet in the Devices tab. */
  readonly onOpenDevice: (address: string) => void
}

export function OverviewTab({
  trpc,
  integrationId,
  onOpenDevice,
}: OverviewTabProps): React.JSX.Element {
  const t = useCcuT()
  const language = useKitLanguage().resolved
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const overview = useCcuData(trpc, 'ccuOverview', input, CcuOverviewSchema)
  const messages = useCcuData(trpc, 'listServiceMessages', input, ServiceMessagesResultSchema)
  const faults = useCcuData(trpc, 'listCcuFaults', input, CcuFaultsResultSchema)
  const write = useCcuWrite(trpc)
  const [ackFailures, setAckFailures] = useState<readonly string[]>([])

  const resetWatchdog = async (fault: CcuFault): Promise<void> => {
    const done = await write({
      action: 'resetWatchdogFault',
      input: { integrationId, key: fault.code },
      schema: OkResultSchema,
      title: t('overview.resetTitle'),
      message: t('overview.resetMessage', { label: fault.label }),
      confirmLabel: t('overview.resetConfirm'),
    })
    if (done !== null) faults.reload()
  }

  const acknowledge = async (message: ServiceMessage): Promise<void> => {
    const done = await write({
      action: 'acknowledgeServiceMessage',
      input: { integrationId, id: message.id },
      schema: OkResultSchema,
      title: t('overview.ackTitle'),
      message: t('overview.ackMessage', {
        type: textOrDash(message.type),
        name: textOrDash(message.name ?? message.address),
      }),
      confirmLabel: t('overview.ackConfirm'),
    })
    if (done !== null) messages.reload()
  }

  const acknowledgeAll = async (): Promise<void> => {
    const done = await write({
      action: 'acknowledgeAllServiceMessages',
      input: { integrationId },
      schema: AcknowledgeAllResultSchema,
      title: t('overview.ackAllTitle'),
      message: t('overview.ackAllMessage'),
      confirmLabel: t('overview.ackAllConfirm'),
    })
    if (done === null) return
    setAckFailures(done.failures.map((failure) => `${failure.label}: ${failure.error}`))
    messages.reload()
  }

  const info = overview.data?.info ?? null
  const acknowledgeable = (messages.data?.messages ?? []).filter((m) => m.acknowledgeable).length
  const gatewayRows = faults.data === undefined ? 0 : (faults.data.gatewayFaults?.length ?? 1)
  const faultRows: readonly CcuFaultRow[] = (faults.data?.faults ?? [])
    .slice()
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity))

  return (
    <View style={styles.stack}>
      {overview.error !== null ? (
        <ReadWarning
          title={t('overview.loadFailed')}
          message={overview.error}
          onRetry={overview.reload}
        />
      ) : null}

      <Block title={t('overview.ccuTitle')}>
        <CardRow first>
          {overview.data === undefined ? (
            <BlockSkeleton />
          ) : info === null ? (
            <ReadWarning
              title={t('overview.infoUnavailable')}
              message={overview.data.infoError ?? t('overview.infoNoAnswer')}
            />
          ) : (
            <>
              <Fact label={t('overview.version')} value={textOrDash(info.version)} />
              <Fact
                label={t('overview.product')}
                value={[textOrDash(info.product), info.platform]
                  .filter((v) => v !== null && v !== '')
                  .join(' · ')}
              />
              <Fact label={t('overview.hostname')} value={textOrDash(info.hostname)} />
              <Fact label={t('overview.serial')} value={textOrDash(info.serial)} />
            </>
          )}
        </CardRow>
      </Block>

      <Block title={t('overview.faultsTitle')}>
        {faults.error !== null ? (
          <CardRow first>
            <ReadWarning
              title={t('overview.faultsUnavailable')}
              message={faults.error}
              onRetry={faults.reload}
            />
          </CardRow>
        ) : faults.data === undefined ? (
          <CardRow first>
            <BlockSkeleton />
          </CardRow>
        ) : (
          <>
            {/* the "unknown" line counts as one row */}
            {faults.data.gatewayFaults === null ? (
              <CardRow first>
                <Muted text={t('overview.gatewayUnknown')} />
              </CardRow>
            ) : (
              faults.data.gatewayFaults.map((fault, index) => (
                <CardRow key={fault.code} first={index === 0}>
                  <Pill
                    label={t(
                      fault.severity === 'error'
                        ? 'overview.severityError'
                        : 'overview.severityWarning',
                    )}
                    tone={severityTone(fault.severity)}
                  />
                  <Primary text={`${t('overview.gatewayLabel')} · ${fault.label}`} />
                  <Muted text={fault.code} />
                  {isWatchdogAlarmKey(fault.code) ? (
                    <ActionButton
                      label={t('overview.reset')}
                      onPress={() => void resetWatchdog(fault)}
                    />
                  ) : null}
                </CardRow>
              ))
            )}
            {faultRows.map((row, index) => (
              <CardRow
                key={row.address}
                first={index === 0 && gatewayRows === 0}
                onPress={() => onOpenDevice(row.address)}
                accessibilityLabel={row.name ?? row.address}
              >
                <Pill
                  label={t(
                    row.severity === 'error'
                      ? 'overview.severityError'
                      : 'overview.severityWarning',
                  )}
                  tone={severityTone(row.severity)}
                />
                <Primary text={row.name ?? row.address} />
                <Muted
                  text={`${row.label}${row.faults.length > 1 ? ` ${t('overview.faultsMore', { count: row.faults.length - 1 })}` : ''}`}
                />
                <Muted text={`${t('overview.colSince')}: ${whenText(row.since, language)}`} />
              </CardRow>
            ))}
            {faultRows.length === 0 && faults.data.gatewayFaults?.length === 0 ? (
              <CardRow first>
                <Muted text={t('overview.noFaults')} />
              </CardRow>
            ) : null}
            {faults.data.unreported.length > 0 ? (
              <CardRow>
                <Muted
                  text={t('overview.faultsUnreported', { count: faults.data.unreported.length })}
                />
              </CardRow>
            ) : null}
          </>
        )}
      </Block>

      <Block title={t('overview.interfacesTitle')}>
        {overview.data === undefined ? (
          <CardRow first>
            <BlockSkeleton />
          </CardRow>
        ) : overview.data.interfacesError ? (
          <CardRow first>
            <ReadWarning
              title={t('overview.interfacesUnavailable')}
              message={overview.data.interfacesError}
            />
          </CardRow>
        ) : overview.data.interfaces.length === 0 ? (
          <CardRow first>
            <Muted text={t('overview.noInterfaces')} />
          </CardRow>
        ) : (
          overview.data.interfaces.map((iface, index) => (
            <CardRow key={iface.name} first={index === 0}>
              <Primary text={iface.name} />
              <Pill
                label={
                  iface.connected === null
                    ? t('app.unknown')
                    : iface.connected
                      ? t('app.online')
                      : t('app.offline')
                }
                tone={iface.connected === null ? 'neutral' : iface.connected ? 'success' : 'danger'}
              />
              <Muted
                text={[
                  `${t('overview.colDutyCycle')}: ${percentOrDash(iface.dutyCycle)}`,
                  `${t('overview.colFirmware')}: ${textOrDash(iface.firmware)}`,
                  textOrDash(iface.type ?? iface.info),
                ].join(' · ')}
              />
            </CardRow>
          ))
        )}
      </Block>

      <Block
        title={t('overview.messagesTitle')}
        action={
          acknowledgeable > 0 ? (
            <ActionButton
              label={t('overview.ackAll', { count: acknowledgeable })}
              onPress={() => void acknowledgeAll()}
            />
          ) : undefined
        }
      >
        {ackFailures.length > 0 ? (
          <CardRow first>
            <ReadWarning title={t('overview.ackAllFailed')} message={ackFailures.join('\n')} />
          </CardRow>
        ) : null}
        {messages.error !== null ? (
          <CardRow first={ackFailures.length === 0}>
            <ReadWarning
              title={t('overview.messagesUnavailable')}
              message={messages.error}
              onRetry={messages.reload}
            />
          </CardRow>
        ) : messages.data === undefined ? (
          <CardRow first={ackFailures.length === 0}>
            <BlockSkeleton />
          </CardRow>
        ) : messages.data.error ? (
          <CardRow first={ackFailures.length === 0}>
            <ReadWarning title={t('overview.messagesUnavailable')} message={messages.data.error} />
          </CardRow>
        ) : messages.data.messages.length === 0 ? (
          <CardRow first={ackFailures.length === 0}>
            <Muted text={t('overview.noMessages')} />
          </CardRow>
        ) : (
          messages.data.messages
            .slice()
            .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
            .map((message, index) => (
              <CardRow key={message.id} first={index === 0 && ackFailures.length === 0}>
                <Pill label={textOrDash(message.type)} tone="warning" />
                <Primary text={textOrDash(message.name ?? message.address)} />
                <Muted text={whenText(message.timestamp, language)} />
                {message.acknowledgeable ? (
                  <ActionButton
                    label={t('overview.ack')}
                    onPress={() => void acknowledge(message)}
                  />
                ) : null}
              </CardRow>
            ))
        )}
      </Block>
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
})
