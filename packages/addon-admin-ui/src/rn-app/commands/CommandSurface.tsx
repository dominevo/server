/** What a command says: what did not run or may not have, pinned, and the question before one. */
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import { localNumbers } from '../../dashboards/model/tenths'
import { CONFIRM_KEY } from '../../dashboards/model/tile-command'
import { Button } from '../kit-parts'
import { IconCircle } from '../tiles/IconCircle'
import { TOUCH } from '../tiles/parts'
import { useWords } from '../words'
import type { Outcome } from './outcome'
import type { Commander } from './use-commander'

interface SurfaceProps {
  readonly commander: Commander
}

const wholeKey = (reason: string): string =>
  reason.startsWith('dashboardsApp.') ? reason : `dashboardsApp.command.${reason}`

/** As high as two lines of them and part of a third: more scroll. */
const NOTES_HEIGHT = 190
const ICON = 40
const CLOSE = 18

interface NoteProps extends SurfaceProps {
  readonly deviceId: number
  readonly outcome: Outcome
  readonly flush: boolean
}

function CommandNote({ commander, deviceId, outcome, flush }: NoteProps): ReactElement {
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const { name, icon, status, reason, ask, noRetry } = outcome
  const unsure = status === 'unsure'
  const onWeb = reason === 'dashboardsApp.tile.onWeb'
  return (
    <View
      testID="command-note"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.lg,
        paddingVertical: spacing.lg,
        // Its box is the colour of a sheet: there its padding would only read as an inset.
        paddingHorizontal: flush ? 0 : spacing.lg,
        borderRadius: radius.tile,
        backgroundColor: colors.surface,
      }}
    >
      <IconCircle
        icon={icon === '' ? 'circle-alert' : icon}
        tone={unsure ? 'warning' : 'danger'}
        side={ICON}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            color: colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {ask.label === name ? name : `${name}: ${ask.label}`}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
          {reason === null ? '' : text(wholeKey(reason))}
        </Text>
      </View>
      {onWeb || (noRetry && !unsure) ? null : (
        <Button
          label={text(`dashboardsApp.command.${unsure ? 'check' : 'retry'}`)}
          kind="secondary"
          onPress={() => (unsure ? commander.check : commander.retry)(deviceId)}
        />
      )}
      {/* One that may have run is let go by checking it: closing it would let it be sent again. */}
      {unsure ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={text('dashboardsApp.command.close')}
          onPress={() => commander.forget(deviceId)}
          style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="x" size={CLOSE} color={colors.foregroundMuted} />
        </Pressable>
      )}
    </View>
  )
}

/** One line for each device whose command did not run, or may have, outside what scrolls. */
interface NotesProps extends SurfaceProps {
  /** What holds them has its own margin, as a sheet: they keep to the edge of its text. */
  readonly flush?: boolean
}

export function CommandNotes({ commander, flush }: NotesProps): ReactElement | null {
  const { spacing } = useKitTheme()
  const said = [...commander.outcomes].filter(([, { status }]) => status !== 'running')
  if (said.length === 0) return null
  return (
    <View style={{ paddingHorizontal: flush ? 0 : spacing.lg, paddingBottom: spacing.sm }}>
      {/* scroll-inset-ok: a short list above the screen's own scroller, bounded in height */}
      <ScrollView
        style={{ maxHeight: NOTES_HEIGHT, flexGrow: 0 }}
        contentContainerStyle={{ gap: spacing.sm }}
      >
        {said.map(([deviceId, outcome]) => (
          <CommandNote
            flush={flush === true}
            key={deviceId}
            commander={commander}
            deviceId={deviceId}
            outcome={outcome}
          />
        ))}
      </ScrollView>
    </View>
  )
}

/** What the question is about, in the device's and the action's own words. */
export function useQuestionTitle(commander: Commander): string {
  const text = useWords()
  const { question } = commander
  if (!question) return ''
  return text(`dashboardsApp.command.${CONFIRM_KEY[question.confirm]}`, {
    name: question.name,
    action: question.ask.label,
  })
}

/** What it is now, then two wide buttons: what will be done, and nothing. */
export function QuestionBody({ commander }: SurfaceProps): ReactElement | null {
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const { question, dismiss, confirm } = commander
  if (!question) return null
  return (
    <>
      <Text
        style={{
          color: colors.foregroundMuted,
          fontSize: typography.size.md,
          paddingVertical: spacing.lg,
        }}
      >
        {text('dashboardsApp.command.confirm.now', {
          state: localNumbers(question.state, language),
        })}
      </Text>
      <View style={{ gap: spacing.md }}>
        <Button label={question.ask.label} kind="danger" size="lg" onPress={confirm} />
        <Button
          label={text('dashboardsApp.command.cancel')}
          kind="secondary"
          size="lg"
          onPress={dismiss}
        />
      </View>
    </>
  )
}

/** The question in a sheet of its own, where no sheet of a device is open. */
export function CommandQuestion({ commander }: SurfaceProps): ReactElement | null {
  const { colors, spacing, radius } = useKitTheme()
  const text = useWords()
  const title = useQuestionTitle(commander)
  const { question, dismiss } = commander
  if (!question) return null
  return (
    <SheetModal
      visible
      onClose={dismiss}
      dialogLabel={title}
      backdropLabel={text('dashboardsApp.command.cancel')}
      sheetStyle={{
        backgroundColor: colors.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        padding: spacing.xl,
      }}
    >
      <SheetHeader
        title={title}
        onClose={dismiss}
        closeLabel={text('dashboardsApp.command.close')}
      />
      <QuestionBody commander={commander} />
    </SheetModal>
  )
}
