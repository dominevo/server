/**
 * The sheet of one device: its name and state, its main button, and below what the hub offers on it.
 * Every command goes through the commander, which asks its question over this sheet.
 */
import type { DetailControl, DeviceDetail, DeviceTile, TileRowAction } from '@dominevo/types'
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import { drawnDevice } from '../../dashboards/model/containers'
import { askOfAction } from '../../dashboards/model/detail-asks'
import { localNumbers } from '../../dashboards/model/tenths'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { mainAction } from '../../dashboards/model/tile-controls'
import { AlarmSheet } from '../alarm/AlarmSheet'
import { CommandNotes, QuestionBody, useQuestionTitle } from '../commands/CommandSurface'
import { onlyLooked } from '../commands/offered'
import type { Commander } from '../commands/use-commander'
import { SheetHistory } from '../history/SheetHistory'
import { Button, KitCameraPicture } from '../kit-parts'
import { DeviceRemote } from '../remote/DeviceRemote'
import { TOUCH } from '../tiles/parts'
import { useWords } from '../words'
import type { ControlsContext } from './SheetControls'
import { SheetRow } from './SheetRow'
import { useDetail } from './use-detail'

/** The sheet leaves some of the page in sight. */
const HEIGHT = 0.85
/** As wide as it grows on a tablet. */
const WIDTH = 560
const ICON = 20
const GRAB = { width: 40, height: 4 } as const

type ActionControl = Extract<DetailControl, { readonly kind: 'action' }>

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

/** A power is a round button by the name, as a switch is; anything else is a wide button. */
const isPower = (main: TileRowAction): boolean =>
  main.command.via === 'run' &&
  (main.command.action === 'turnOn' || main.command.action === 'turnOff')

/**
 * The control that offers the main button's words: it is drawn as that button, not twice. One of a
 * set, as a cover's three or a player's three, stays in its row.
 */
function offeredMain(detail: DeviceDetail, main: TileRowAction | null): ActionControl | undefined {
  return detail.rows
    .flatMap((row) => row.controls)
    .find(
      (one): one is ActionControl => one.kind === 'action' && one.label.text === main?.label.text,
    )
}

const askOfMain = (
  main: TileRowAction,
  offered: ActionControl | undefined,
  tile: DeviceTile,
): TileAsk => {
  const { command, label, confirm, needsInput } = main
  if (!offered) return { command, label: label.text, confirm, needsInput }
  const control = { via: 'control', control: offered.id } as const
  return { command: control, label: label.text, confirm: askOfAction(tile, offered) }
}

function Body({ detail, context }: BodyProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const quiet = {
    color: colors.foregroundMuted,
    fontSize: typography.size.sm,
    textAlign: 'center',
  } as const
  const looked = onlyLooked(context.tile)
  const main = looked ? null : mainAction(context.tile)
  const offered = offeredMain(detail, main)
  const inSet = detail.rows.some(
    ({ controls }) =>
      controls.some((one) => one.id === offered?.id) &&
      controls.filter((one) => one.kind === 'action').length > 1,
  )
  const written = (one: string): string => localNumbers(one, context.language)
  const readings = [
    ...detail.facts.map((one) => one.text.text),
    ...detail.badges.map((one) => one.label.text),
  ]
    .filter((one) => one !== context.tile.value?.text)
    .map(written)
  const tall =
    context.tile.kind === 'light'
      ? detail.rows.flatMap((row) => row.controls).find((one) => one.kind === 'slider')?.id
      : undefined
  return (
    <>
      {main && !isPower(main) && !inSet ? (
        <Button
          label={main.label.text}
          kind="primary"
          size="lg"
          disabled={context.disabled}
          onPress={() => context.ask(askOfMain(main, offered, context.tile))}
        />
      ) : null}
      {readings.length === 0 ? null : <Text style={quiet}>{readings.join(' · ')}</Text>}
      {detail.rows.map((row) => {
        const said = [row.label?.text, row.status?.text, ...row.pills.map((one) => one.text.text)]
        const heading = written(said.filter(Boolean).join(' · '))
        const controls = looked ? [] : row.controls.filter((one) => inSet || one.id !== offered?.id)
        return (
          <View key={row.id} style={{ gap: spacing.sm }}>
            {heading === '' ? null : <Text style={quiet}>{heading}</Text>}
            <SheetRow controls={controls} tall={tall} status={row.status} context={context} />
          </View>
        )
      })}
    </>
  )
}

/** The power of the device, by its name. */
function PowerButton({ detail, context }: BodyProps): ReactElement | null {
  const { colors, radius } = useKitTheme()
  const main = onlyLooked(context.tile) ? null : mainAction(context.tile)
  if (!main || !isPower(main)) return null
  const offered = offeredMain(detail, main)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={main.label.text}
      accessibilityState={{ disabled: context.disabled }}
      disabled={context.disabled}
      onPress={() => context.ask(askOfMain(main, offered, context.tile))}
      style={{
        width: TOUCH,
        height: TOUCH,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: context.tile.lit ? colors.primaryFill : colors.surfaceHover,
      }}
    >
      <Icon
        name="power"
        size={ICON}
        color={
          context.disabled
            ? colors.foregroundDisabled
            : context.tile.lit
              ? colors.primaryOn
              : colors.foreground
        }
      />
    </Pressable>
  )
}

export function DeviceSheet(props: DeviceSheetProps): ReactElement {
  const { deviceId, tile, connected, stale, commander, onClose } = props
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const { height } = useWindowDimensions()
  const read = useDetail(deviceId, tile, connected)
  // Kept here: a question takes the body away, and it comes back as it was.
  const [history, setHistory] = useState(false)
  const waiting = commander.outcomes.get(deviceId)?.status
  const gone = tile.state === 'offline'
  const context: ControlsContext = {
    tile,
    language,
    disabled: !connected || stale || gone || waiting === 'running' || waiting === 'unsure',
    waiting: waiting === 'running',
    ask: (ask) => commander.ask(deviceId, ask),
  }
  const state = [tile.stateText.text, tile.value?.text ?? '']
    .filter((one) => one !== '' && one !== '—')
    .map((one) => localNumbers(one, language))
  const said = { color: colors.foregroundMuted, fontSize: typography.size.md }
  const old = !connected || stale
  // Asked inside this sheet, whatever device it is about: a second modal over a modal is one iOS
  // can refuse or leave unseen, and a question drawn nowhere holds every other command.
  const { question } = commander
  const asking = question !== null
  // An alarm is its modes and its code pad, not the controls of its detail.
  const alarm = tile.kind === 'alarm'
  const title = useQuestionTitle(commander)
  const back = asking ? commander.dismiss : onClose
  const remote = tile.remote === true && !onlyLooked(tile)
  return (
    <SheetModal
      visible
      onClose={back}
      dialogLabel={asking ? title : tile.name}
      backdropLabel={text('dashboardsApp.command.close')}
      sheetStyle={{
        maxHeight: height * HEIGHT,
        width: '100%',
        maxWidth: WIDTH,
        alignSelf: 'center',
        backgroundColor: colors.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        padding: spacing.xl,
      }}
    >
      <View
        style={{
          ...GRAB,
          alignSelf: 'center',
          marginBottom: spacing.md,
          borderRadius: radius.pill,
          backgroundColor: colors.foregroundDisabled,
        }}
      />
      <SheetHeader
        title={question?.name ?? tile.name}
        actions={
          read.detail && !asking && !alarm ? (
            <PowerButton detail={read.detail} context={context} />
          ) : undefined
        }
        onClose={back}
        closeLabel={text('dashboardsApp.command.close')}
      />
      {asking ? null : <Text style={said}>{[...new Set(state)].join(' · ')}</Text>}
      {old ? (
        <Text accessibilityRole="alert" style={{ ...said, color: colors.warning }}>
          {text('dashboardsApp.sheet.old')}
        </Text>
      ) : null}
      <CommandNotes commander={commander} flush />
      {asking ? (
        <>
          <Text
            accessibilityRole="header"
            style={{
              ...said,
              color: colors.foreground,
              fontWeight: typography.weight.bold,
              paddingTop: spacing.lg,
            }}
          >
            {title}
          </Text>
          <QuestionBody commander={commander} />
        </>
      ) : (
        <>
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
            {remote ? (
              <DeviceRemote deviceId={drawnDevice(tile, deviceId)} off={old || gone} />
            ) : null}
            {alarm ? (
              <AlarmSheet
                deviceId={deviceId}
                tile={tile}
                connected={connected}
                disabled={!connected || stale || gone}
                commander={commander}
              />
            ) : read.detail ? (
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
            {alarm || tile.kind === 'camera' ? null : (
              <SheetHistory
                deviceId={drawnDevice(tile, deviceId)}
                tile={tile}
                open={history}
                onToggle={() => setHistory((shown) => !shown)}
              />
            )}
          </ScrollView>
        </>
      )}
    </SheetModal>
  )
}
