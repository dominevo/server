/**
 * PairingScreen — the "Add device" screen the Devices toolbar's `+` pushes: the learn-mode windows of the
 * CCU's radio interfaces (open with a length and, on BidCos, a mode; close early) and the devices to set
 * up: those in the CCU inbox plus any that appeared since the screen opened.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { SelectRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  CcuDevicesResultSchema,
  INSTALL_MODES,
  OkResultSchema,
  PairingStatusSchema,
  type CcuDeviceRow,
  type PairingInterface,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { PAIRING_DEFAULT_SECONDS, foundDevices, parsePairingSeconds } from './ccu-model.js'
import { FoundDeviceCard } from './FoundDeviceCard.js'
import { PushedFrame } from './CcuScreens.js'
import { ActionButton, Block, BlockSkeleton, CardRow, Muted, Pill, ReadWarning } from './CcuUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

const STATUS_POLL_MS = 3000
const DEVICES_POLL_MS = 4000
/** How long the "set up" line stays after a save. */
const SAVED_LINE_MS = 6000

type InstallMode = (typeof INSTALL_MODES)[number]

function isOpen(iface: PairingInterface): boolean {
  return iface.secondsLeft !== null && iface.secondsLeft > 0
}

interface InterfaceBlockProps {
  readonly iface: PairingInterface
  readonly busy: boolean
  readonly onStart: (seconds: number, mode: InstallMode | undefined) => void
  readonly onStop: () => void
}

function InterfaceBlock({ iface, busy, onStart, onStop }: InterfaceBlockProps): React.JSX.Element {
  const t = useCcuT()
  const { colors } = useKitTheme()
  const [secondsText, setSecondsText] = useState(String(PAIRING_DEFAULT_SECONDS))
  const [mode, setMode] = useState<InstallMode>(INSTALL_MODES[0])
  const seconds = parsePairingSeconds(secondsText)
  const status =
    iface.error !== null || iface.secondsLeft === null ? (
      <Pill label={t('pairing.statusUnknown')} tone={iface.error !== null ? 'danger' : 'neutral'} />
    ) : isOpen(iface) ? (
      <Pill label={t('pairing.statusOpen', { seconds: iface.secondsLeft })} tone="success" />
    ) : (
      <Pill label={t('pairing.statusClosed')} tone="neutral" />
    )
  return (
    <Block title={iface.name} action={status}>
      <CardRow first>
        {iface.error !== null ? <Muted text={iface.error} /> : null}
        <Muted text={t('pairing.fieldSeconds')} />
        <TextInput
          style={[
            styles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.background,
              borderColor: colors.border,
            },
          ]}
          value={secondsText}
          onChangeText={setSecondsText}
          keyboardType="number-pad"
          accessibilityLabel={t('pairing.fieldSeconds')}
        />
        {seconds === null ? <Muted text={t('app.secondsInvalid')} /> : null}
        {iface.supportsSecure ? (
          <SelectRow
            label={t('pairing.fieldMode')}
            value={mode}
            onChange={setMode}
            options={INSTALL_MODES.map((value) => ({
              value,
              label: t(value === 'secure' ? 'pairing.modeSecure' : 'pairing.modeNormal'),
            }))}
            last
          />
        ) : null}
        <ActionButton
          label={t('pairing.start')}
          disabled={seconds === null || busy}
          onPress={() => {
            if (seconds !== null) onStart(seconds, iface.supportsSecure ? mode : undefined)
          }}
        />
        {isOpen(iface) ? (
          <ActionButton label={t('pairing.stop')} tone="neutral" disabled={busy} onPress={onStop} />
        ) : null}
      </CardRow>
    </Block>
  )
}

function PairingBody({
  trpc,
  integrationId,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
}): React.JSX.Element {
  const t = useCcuT()
  const write = useCcuWrite(trpc)
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const status = useCcuData(trpc, 'ccuPairingStatus', input, PairingStatusSchema, {
    pollMs: STATUS_POLL_MS,
  })
  const anyOpen = (status.data?.interfaces ?? []).some(isOpen)
  const devices = useCcuData(trpc, 'listCcuDevices', input, CcuDevicesResultSchema, {
    ...(anyOpen ? { pollMs: DEVICES_POLL_MS } : {}),
  })
  const [busy, setBusy] = useState(false)
  const [baseline, setBaseline] = useState<ReadonlySet<string> | null>(null)
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(() => new Set())
  const [savedName, setSavedName] = useState<string | null>(null)

  useEffect(() => {
    if (savedName === null) return undefined
    const timer = setTimeout(() => setSavedName(null), SAVED_LINE_MS)
    return () => clearTimeout(timer)
  }, [savedName])

  useEffect(() => {
    if (baseline === null && devices.data !== undefined) {
      setBaseline(new Set(devices.data.devices.map((device) => device.address)))
    }
  }, [baseline, devices.data])

  const found = useMemo<readonly CcuDeviceRow[]>(
    () => foundDevices(baseline, devices.data?.devices ?? [], confirmed),
    [baseline, devices.data, confirmed],
  )

  const setWindow = async (
    iface: PairingInterface,
    on: boolean,
    seconds: number,
    mode: InstallMode | undefined,
  ): Promise<void> => {
    setBusy(true)
    try {
      const done = await write({
        action: 'setCcuInstallMode',
        input: {
          integrationId,
          interface: iface.name,
          on,
          ...(on ? { seconds } : {}),
          ...(on && mode !== undefined ? { mode } : {}),
        },
        schema: OkResultSchema,
        title: on
          ? t('pairing.startTitle', { name: iface.name })
          : t('pairing.stopTitle', { name: iface.name }),
        message: on
          ? t('pairing.startMessage', { name: iface.name, seconds })
          : t('pairing.stopMessage', { name: iface.name }),
        confirmLabel: on ? t('pairing.start') : t('pairing.stop'),
      })
      if (done !== null) status.reload()
    } finally {
      setBusy(false)
    }
  }

  if (status.error !== null) {
    return (
      <ReadWarning title={t('pairing.loadFailed')} message={status.error} onRetry={status.reload} />
    )
  }
  if (status.data === undefined) return <BlockSkeleton />
  if (status.data.error !== null) {
    return (
      <ReadWarning
        title={t('pairing.loadFailed')}
        message={status.data.error}
        onRetry={status.reload}
      />
    )
  }
  return (
    <View style={styles.stack}>
      <Muted text={t('pairing.hmipKeyNote')} />
      {status.data.interfaces.length === 0 ? (
        <Muted text={t('pairing.noInterfaces')} />
      ) : (
        status.data.interfaces.map((iface) => (
          <InterfaceBlock
            key={iface.name}
            iface={iface}
            busy={busy}
            onStart={(seconds, mode) => void setWindow(iface, true, seconds, mode)}
            onStop={() => void setWindow(iface, false, 0, undefined)}
          />
        ))
      )}
      {savedName === null ? null : (
        <Pill label={t('inbox.done', { name: savedName })} tone="success" />
      )}
      <Block title={t('pairing.foundTitle')}>
        {devices.error !== null && baseline === null ? (
          <CardRow first>
            <ReadWarning
              title={t('devices.loadFailed')}
              message={devices.error}
              onRetry={devices.reload}
            />
          </CardRow>
        ) : found.length === 0 ? (
          <CardRow first>
            <Muted text={anyOpen ? t('pairing.foundWaiting') : t('pairing.foundNone')} />
          </CardRow>
        ) : (
          found.map((device, index) => (
            <CardRow key={`${device.address}:${device.name ?? ''}`} first={index === 0}>
              <FoundDeviceCard
                trpc={trpc}
                integrationId={integrationId}
                device={device}
                onSaved={(saved) => {
                  if (saved.confirmed) setConfirmed((prev) => new Set(prev).add(saved.address))
                  if (saved.complete) setSavedName(saved.name)
                  devices.reload()
                }}
              />
            </CardRow>
          ))
        )}
      </Block>
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  input: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.md,
  },
})

export function PairingScreen({
  trpc,
  integrationId,
  onBack,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly onBack: () => void
}): React.JSX.Element {
  const t = useCcuT()
  return (
    <PushedFrame
      title={t('app.pairing.title')}
      subtitle={t('app.pairing.subtitle')}
      onBack={onBack}
      testID="ccu-pairing-screen"
    >
      <PairingBody trpc={trpc} integrationId={integrationId} />
    </PushedFrame>
  )
}
