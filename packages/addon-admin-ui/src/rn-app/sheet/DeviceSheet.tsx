/**
 * The sheet of one device: its name and state, its main button, and below what the hub offers on it
 * and, for a container, its other children, for a group its devices. One of them is shown in the same sheet, with a way back.
 * Every command goes through the commander, which asks its question over this sheet.
 */
import type { DeviceTile } from '@dominevo/types'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useEffect, useState } from 'react'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import { drawnDevice } from '../../dashboards/model/containers'
import { localNumbers } from '../../dashboards/model/tenths'
import { AlarmSheet } from '../alarm/AlarmSheet'
import { CommandNotes, QuestionBody, useQuestionTitle } from '../commands/CommandSurface'
import { onlyLooked } from '../commands/offered'
import type { Commander } from '../commands/use-commander'
import { CLOSED_HISTORY, SheetHistory } from '../history/SheetHistory'
import { Button, KitCameraPicture } from '../kit-parts'
import { DeviceRemote } from '../remote/DeviceRemote'
import { useOpenCamera } from '../use-open-camera'
import { useWords } from '../words'
import { ChildList } from './ChildList'
import { PowerButton, SheetBody } from './SheetBody'
import type { ControlsContext } from './SheetControls'
import { useDetail } from './use-detail'
import type { ChildTile, SheetChildren } from './use-sheet-children'

const NOTHING_UNLISTED = { pending: 0, failed: 0 }
/** The sheet leaves some of the page in sight. */
const HEIGHT = 0.85
/** As wide as it grows on a tablet. */
const WIDTH = 560
const GRAB = { width: 40, height: 4 } as const
const NONE: readonly ChildTile[] = []
const NONE_NAMED: readonly number[] = []

export interface DeviceSheetProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly connected: boolean
  /** The values are from before. */
  readonly stale: boolean
  readonly commander: Commander
  readonly onClose: () => void
  readonly inside: SheetChildren
  /** The devices the detail of the sheet's own device names as its group's; none for any other. */
  readonly onMembers: (ids: readonly number[]) => void
}

interface ContentProps extends Omit<DeviceSheetProps, 'inside'> {
  readonly listed: readonly ChildTile[]
  readonly listedAs: SheetChildren['kind']
  readonly unlisted: SheetChildren['unlisted']
  /** The container this is a child of, where the sheet shows one. */
  readonly parent: { readonly name: string; readonly back: () => void } | null
  readonly onEnter: (deviceId: number) => void
}

/** What the sheet says of one device: the one it was opened on, or a child of it. */
function SheetContent(props: ContentProps): ReactElement {
  const { deviceId, tile, connected, stale, commander, onClose, listed, parent, onEnter } = props
  const { listedAs, unlisted, onMembers } = props
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const openCamera = useOpenCamera()
  const read = useDetail(deviceId, tile, connected)
  // A group inside a group is one device: only the sheet's own device names its devices.
  const { detail } = read
  useEffect(() => {
    if (parent === null && detail) onMembers(detail.memberIds ?? NONE_NAMED)
  }, [parent, detail, onMembers])
  // Kept here: a question takes the body away, and it comes back as it was.
  const [history, setHistory] = useState(CLOSED_HISTORY)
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
  const close = asking ? commander.dismiss : onClose
  const remote = tile.remote === true && !onlyLooked(tile)
  return (
    <>
      <SheetHeader
        title={question?.name ?? tile.name}
        actions={
          read.detail && !asking && !alarm ? (
            <PowerButton detail={read.detail} context={context} />
          ) : undefined
        }
        onClose={close}
        closeLabel={text('dashboardsApp.command.close')}
      />
      {parent && !asking ? (
        <View style={{ paddingBottom: spacing.md }}>
          <Button
            label={text('dashboardsApp.sheet.back', { name: parent.name })}
            kind="secondary"
            onPress={parent.back}
          />
        </View>
      ) : null}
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
            {tile.kind === 'camera' ? (
              <Button
                label={text('dashboardsApp.camera.open')}
                kind="primary"
                size="lg"
                onPress={() => openCamera(drawnDevice(tile, deviceId))}
              />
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
              <SheetBody detail={read.detail} context={context} />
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
            <ChildList
              listed={listed}
              unlisted={unlisted}
              kind={listedAs}
              commander={commander}
              blocked={old}
              language={language}
              onEnter={onEnter}
            />
            {alarm || tile.kind === 'camera' ? null : (
              <SheetHistory
                deviceId={drawnDevice(tile, deviceId)}
                tile={tile}
                view={history}
                onView={setHistory}
              />
            )}
          </ScrollView>
        </>
      )}
    </>
  )
}

export function DeviceSheet(props: DeviceSheetProps): ReactElement {
  const { commander, onClose, inside } = props
  const { colors, spacing, radius } = useKitTheme()
  const text = useWords()
  const { height } = useWindowDimensions()
  const { shown, back } = inside
  const title = useQuestionTitle(commander)
  const asking = commander.question !== null
  const name = shown?.tile.name ?? props.tile.name
  return (
    <SheetModal
      visible
      // One step back: out of a question, then out of a child, then out of the sheet.
      onClose={asking ? commander.dismiss : shown ? back : onClose}
      dialogLabel={asking ? title : name}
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
      <SheetContent
        key={shown?.deviceId ?? props.deviceId}
        {...props}
        {...(shown && { deviceId: shown.deviceId, tile: shown.tile })}
        listed={shown ? NONE : inside.listed}
        listedAs={inside.kind}
        unlisted={shown ? NOTHING_UNLISTED : inside.unlisted}
        parent={shown ? { name: props.tile.name, back } : null}
        onEnter={inside.enter}
      />
    </SheetModal>
  )
}
