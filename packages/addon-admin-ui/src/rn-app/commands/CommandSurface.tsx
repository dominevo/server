/** What a command says on the page: what did not run or may not have, and the question before one. */
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { CONFIRM_KEY } from '../../dashboards/model/tile-command'
import { Button } from '../kit-parts'
import { useWords } from '../words'
import type { Commander } from './use-commander'

interface SurfaceProps {
  readonly commander: Commander
}

const wholeKey = (reason: string): string =>
  reason.startsWith('dashboardsApp.') ? reason : `dashboardsApp.command.${reason}`

/** One line for each device whose command did not run, or may have. */
export function CommandNotes({ commander }: SurfaceProps): ReactElement | null {
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const said = [...commander.outcomes].filter(([, { status }]) => status !== 'running')
  if (said.length === 0) return null
  return (
    <View style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
      {said.map(([deviceId, { name, status, reason, ask }]) => {
        const onWeb = reason === 'dashboardsApp.tile.onWeb'
        const [label, press] =
          status === 'unsure'
            ? (['check', commander.check] as const)
            : onWeb
              ? (['close', commander.forget] as const)
              : (['retry', commander.retry] as const)
        return (
          <View
            key={deviceId}
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radius.lg,
              backgroundColor: colors.surface,
            }}
          >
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
            <Button
              label={text(`dashboardsApp.command.${label}`)}
              kind="secondary"
              onPress={() => press(deviceId)}
            />
          </View>
        )
      })}
    </View>
  )
}

/** Two wide buttons that name the device and what will be done to it. */
export function CommandQuestion({ commander }: SurfaceProps): ReactElement | null {
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const { question, dismiss, confirm } = commander
  if (!question) return null
  const title = text(`dashboardsApp.command.${CONFIRM_KEY[question.confirm]}`, {
    name: question.name,
    action: question.ask.label,
  })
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
      <Text
        style={{
          color: colors.foregroundMuted,
          fontSize: typography.size.md,
          paddingVertical: spacing.lg,
        }}
      >
        {text('dashboardsApp.command.confirm.now', { state: question.state })}
      </Text>
      <View style={{ gap: spacing.md }}>
        <Button
          label={`${question.ask.label}: ${question.name}`}
          kind="danger"
          size="lg"
          onPress={confirm}
        />
        <Button
          label={text('dashboardsApp.command.cancel')}
          kind="secondary"
          size="lg"
          onPress={dismiss}
        />
      </View>
    </SheetModal>
  )
}
