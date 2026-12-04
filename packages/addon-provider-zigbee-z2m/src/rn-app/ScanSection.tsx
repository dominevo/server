/** ScanSection — the network scan: start it, and read when it last ran and what it found. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { MeshPageSnapshot } from '@dominevo/types'
import { Section, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import { whenText } from './mesh-model.js'
import { ActionButton } from './Z2mUi.js'
import { SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface ScanSectionProps {
  readonly snapshot: MeshPageSnapshot
  readonly actionError: string | null
  readonly onStart: () => void
}

export function ScanSection({
  snapshot,
  actionError,
  onStart,
}: ScanSectionProps): React.JSX.Element {
  const t = useZ2mT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const { scan, topology } = snapshot
  const when = whenText(topology.readAt, language)
  const failure = actionError ?? scan.error
  return (
    <Section title={t('z2m.scan.title')}>
      <View style={styles.body}>
        <Text style={[styles.line, { color: colors.foregroundMuted }]}>
          {when === null ? t('z2m.scan.never') : t('z2m.scan.last', { when })}
        </Text>
        <ActionButton
          label={scan.running ? t('z2m.scan.running') : t('z2m.scan.start')}
          icon="refresh"
          tone={topology.readAt === null ? 'primary' : 'neutral'}
          disabled={scan.running}
          onPress={onStart}
        />
        <Text style={[styles.hint, { color: colors.foregroundSubtle }]}>
          {scan.running ? t('z2m.scan.hintRunning') : t('z2m.scan.hint')}
        </Text>
        {scan.result !== null && !scan.running ? (
          <Text style={[styles.hint, { color: colors.foregroundSubtle }]}>
            {t('z2m.scan.result', {
              read: scan.result.readNodes,
              failed: scan.result.failedNodes,
              skipped: scan.result.skippedNodes,
            })}
          </Text>
        ) : null}
        {failure !== null && !scan.running ? (
          <Text style={[styles.hint, { color: colors.danger }]}>
            {t('z2m.scan.failed', { reason: failure })}
          </Text>
        ) : null}
      </View>
    </Section>
  )
}

const styles = StyleSheet.create({
  body: { padding: SPACING.xl, gap: SPACING.md },
  line: { fontSize: TYPOGRAPHY.size.md },
  hint: { fontSize: TYPOGRAPHY.size.sm },
})
