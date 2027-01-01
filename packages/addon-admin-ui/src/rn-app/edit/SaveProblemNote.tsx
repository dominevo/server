/** Why the dashboard was not saved, and what the person can do. The draft is never touched here. */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import type { SaveProblem } from '../../dashboards/edit/use-editor'
import { Button } from '../kit-parts'
import { useWords } from '../words'

interface SaveProblemNoteProps {
  readonly problem: SaveProblem
  /** After a conflict: gives up the draft for what the hub holds. */
  readonly onReload: () => void
  /** After a conflict: the draft stays, and the next save goes over what the hub holds. */
  readonly onKeepEditing: () => void
}

interface ProblemWords {
  readonly key: string
  readonly vars?: Readonly<Record<string, string>>
}

/** The text of a problem that is not a conflict, as a key under `dashboardsApp.edit.problem`. */
export function problemWords(problem: Exclude<SaveProblem, { status: 'conflict' }>): ProblemWords {
  if (problem.status === 'refused') {
    switch (problem.code) {
      case 'invalid':
        return { key: 'invalid', vars: { message: problem.message } }
      case 'not-allowed':
      case 'admin-only':
        return { key: 'notAllowed' }
      case 'device-not-visible':
      case 'device-not-allowed':
        return { key: 'device' }
    }
  }
  switch (problem.cause.code) {
    case 'not-found':
      return { key: 'notFound' }
    case 'not-sent':
      return { key: 'notSent' }
    case 'no-access':
      return { key: 'notAllowed' }
    default:
      return { key: 'failed' }
  }
}

export function SaveProblemNote(props: SaveProblemNoteProps): ReactElement {
  const { problem, onReload, onKeepEditing } = props
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  const conflict = problem.status === 'conflict'
  const tone = conflict ? colors.warning : colors.danger
  const words = conflict ? null : problemWords(problem)
  return (
    <View
      accessibilityLiveRegion="polite"
      testID="save-problem"
      style={{
        marginHorizontal: spacing.lg,
        marginBottom: spacing.md,
        padding: spacing.lg,
        gap: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: tone,
        backgroundColor: colors.surface,
      }}
    >
      <Text
        accessibilityRole="alert"
        style={{
          color: colors.foreground,
          fontSize: typography.size.md,
          fontWeight: typography.weight.bold,
        }}
      >
        {text(`dashboardsApp.edit.problem.${conflict ? 'conflictTitle' : 'title'}`)}
      </Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.md }}>
        {words === null
          ? text('dashboardsApp.edit.problem.conflict')
          : text(`dashboardsApp.edit.problem.${words.key}`, words.vars)}
      </Text>
      {conflict ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
          <Button
            label={text('dashboardsApp.edit.problem.keepEditing')}
            onPress={onKeepEditing}
            kind="primary"
            grow
          />
          <Button
            label={text('dashboardsApp.edit.problem.reload')}
            onPress={onReload}
            kind="secondary"
            grow
          />
        </View>
      ) : null}
    </View>
  )
}
