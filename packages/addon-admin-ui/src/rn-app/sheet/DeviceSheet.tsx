/**
 * The sheet of one device: its name and state, its main button, and below what the hub offers on it.
 * Every command goes through the commander, which asks its question over this sheet.
 */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import { drawnDevice } from '../../dashboards/model/containers'
import { mainAction } from '../../dashboards/model/tile-controls'
import { CommandNotes, CommandQuestion } from '../commands/CommandSurface'
import { onlyLooked } from '../commands/offered'
import type { Commander } from '../commands/use-commander'
import { Button, KitCameraPicture } from '../kit-parts'
import { useWords } from '../words'
import { type ControlsContext, SheetControl } from './SheetControls'
import { useDetail } from './use-detail'

/** The sheet leaves some of the page in sight. */
const HEIGHT = 0.85

export interface DeviceSheetProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly connected: boolean
  /** The values are from before. */
  readonly stale: boolean
  readonly commander: Commander
  readonly onClose: () => void
}

interface BodyProps {
  readonly detail: DeviceDetail
  readonly context: ControlsContext
}

/** The main button, when no control below offers the same. */
function MainButton({ detail, context }: BodyProps): ReactElement | null {
  const main = mainAction(context.tile)
  const offered = detail.rows.some(({ controls }) =>
    controls.some((one) => one.kind === 'action' && one.label.text === main?.label.text),
  )
  if (!main || offered) return null
  const { command, label, confirm, needsInput } = main
  return (
    <Button
      label={label.text}
      kind="primary"
      size="lg"
      disabled={context.disabled}
      onPress={() => context.ask({ command, label: label.text, confirm, needsInput })}
    />
  )
}

function Body({ detail, context }: BodyProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const readings = [
    ...detail.facts.map((one) => one.text.text),
    ...detail.badges.map((one) => one.label.text),
  ].filter((one) => one !== context.tile.value?.text)
  const tall =
    context.tile.kind === 'light'
      ? detail.rows.flatMap((row) => row.controls).find((one) => one.kind === 'slider')?.id
      : undefined
  const looked = onlyLooked(context.tile)
  return (
    <>
      {looked ? null : <MainButton detail={detail} context={context} />}
      {readings.length === 0 ? null : <Text style={quiet}>{readings.join(' · ')}</Text>}
      {detail.rows.map((row) => {
        const said = [row.label?.text, row.status?.text, ...row.pills.map((one) => one.text.text)]
        const heading = said.filter(Boolean).join(' · ')
        return (
          <View key={row.id} style={{ alignItems: 'flex-start', gap: spacing.sm }}>
            {heading === '' ? null : <Text style={quiet}>{heading}</Text>}
            {looked
              ? null
              : row.controls.map((control) => (
                  <SheetControl
                    key={control.id}
                    control={control}
                    tall={control.id === tall}
                    {...context}
                  />
                ))}
          </View>
        )
      })}
    </>
  )
}

export function DeviceSheet(props: DeviceSheetProps): ReactElement {
  const { deviceId, tile, connected, stale, commander, onClose } = props
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const { height } = useWindowDimensions()
  const read = useDetail(deviceId, tile, connected)
  const waiting = commander.outcomes.get(deviceId)?.status
  const gone = tile.state === 'offline'
  const context: ControlsContext = {
    tile,
    language,
    disabled: !connected || stale || gone || waiting === 'running' || waiting === 'unsure',
    waiting: waiting === 'running',
    ask: (ask) => commander.ask(deviceId, ask),
  }
  const state = [tile.stateText.text, tile.value?.text ?? ''].filter(
    (one) => one !== '' && one !== '—',
  )
  const said = { color: colors.foregroundMuted, fontSize: typography.size.md }
  const old = !connected || stale
  return (
    <SheetModal
      visible
      onClose={onClose}
      dialogLabel={tile.name}
      backdropLabel={text('dashboardsApp.command.close')}
      sheetStyle={{
        maxHeight: height * HEIGHT,
        backgroundColor: colors.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        padding: spacing.xl,
      }}
    >
      <SheetHeader
        title={tile.name}
        onClose={onClose}
        closeLabel={text('dashboardsApp.command.close')}
      />
      <Text style={said}>{[...new Set(state)].join(' · ')}</Text>
      {old ? (
        <Text accessibilityRole="alert" style={{ ...said, color: colors.warning }}>
          {text('dashboardsApp.sheet.old')}
        </Text>
      ) : null}
      <CommandNotes commander={commander} />
      {/* scroll-inset-ok: inside a sheet, which covers the bottom bar */}
      <ScrollView contentContainerStyle={{ gap: spacing.lg, paddingTop: spacing.lg }}>
        {tile.kind === 'camera' ? (
          <View style={{ aspectRatio: 16 / 9, borderRadius: radius.tile, overflow: 'hidden' }}>
            <KitCameraPicture
              deviceId={drawnDevice(tile, deviceId)}
              live="never"
              accessibilityLabel={tile.name}
            />
          </View>
        ) : null}
        {read.detail ? (
          <Body detail={read.detail} context={context} />
        ) : (
          <>
            <Text style={said}>
              {text(
                `dashboardsApp.sheet.${read.status === 'pending' ? 'reading' : read.status === 'failed' ? 'failed' : 'unavailable'}`,
              )}
            </Text>
            {read.status === 'failed' ? (
              <Button
                label={text('dashboardsApp.command.retry')}
                kind="secondary"
                onPress={read.retry}
              />
            ) : null}
          </>
        )}
      </ScrollView>
      <CommandQuestion commander={commander} />
    </SheetModal>
  )
}
