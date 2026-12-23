/**
 * IntercomBody — what sits under the toolbar: not set up, checking, not available here, a list that did not answer, or
 * the list itself with this device's switches. `bodyOf` (intercom-view.ts) chooses; this draws.
 */

import {
  EmptyState,
  KitScreenScroll,
  type KitWalkie,
  Section,
  useKitTheme,
} from '@dominevo/viewer-kit'
import React from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { bodyOf, hasRows } from './intercom-view.js'
import { Row, SCREEN_GUTTER, useKitOpenHostScreen } from './kit-parts.js'
import { OwnSwitches } from './OwnSwitches.js'
import { TargetLists } from './TargetRows.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useIntercomText } from './use-intercom-text.js'

/** The host screen that registers this phone as a personal device. */
const PERSONAL_DEVICE_SETUP = 'personal-device-setup'

export function IntercomBody({ walkie }: { readonly walkie: KitWalkie }): React.JSX.Element {
  const t = useIntercomText()
  const { colors } = useKitTheme()
  const openHostScreen = useKitOpenHostScreen()
  const { targets, talk } = walkie
  const body = bodyOf(walkie)
  if (body === 'not-set-up') {
    return (
      <EmptyState
        testID="intercom-not-set-up"
        icon="smartphone"
        title={t('v2.intercom.notSetUpTitle')}
        body={t('v2.intercom.notSetUpBody')}
        action={{
          label: t('v2.intercom.notSetUpAction'),
          onPress: () => void openHostScreen(PERSONAL_DEVICE_SETUP),
        }}
      />
    )
  }
  if (body === 'checking') {
    return (
      <View style={styles.center} testID="intercom-checking">
        <ActivityIndicator color={colors.foregroundMuted} />
        <Text style={{ color: colors.foregroundMuted, fontSize: TYPOGRAPHY.size.md }}>
          {t('v2.intercom.checking')}
        </Text>
      </View>
    )
  }
  if (body === 'unsupported') {
    return (
      <EmptyState
        testID="intercom-unsupported"
        icon="radio"
        title={t('v2.intercom.unsupportedTitle')}
        body={t('v2.intercom.unsupportedBody')}
      />
    )
  }
  if (body === 'unanswered' || targets.status !== 'answered') {
    return (
      <EmptyState
        testID="intercom-unanswered"
        tone="danger"
        icon="radio"
        title={t('v2.intercom.unansweredTitle')}
        body={t('v2.intercom.unansweredBody')}
        action={{ label: t('v2.intercom.retry'), onPress: walkie.refresh }}
      />
    )
  }
  return (
    <KitScreenScroll contentContainerStyle={styles.content}>
      {talk.phase === 'refused' ? (
        <Section>
          <Row
            testID="intercom-refused"
            icon="radio"
            danger
            label={t('v2.intercom.refusedTitle')}
            description={t('v2.intercom.refusedBody', { name: talk.target.name })}
            onPress={walkie.dismissRefusal}
            last
          />
        </Section>
      ) : null}
      {hasRows(targets) ? (
        <TargetLists groups={targets.groups} devices={targets.devices} walkie={walkie} />
      ) : (
        <EmptyState
          fill={false}
          testID="intercom-empty"
          icon="users"
          title={t('v2.intercom.emptyTitle')}
          body={t('v2.intercom.emptyBody')}
        />
      )}
      <OwnSwitches walkie={walkie} />
      <Text
        style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 }}
      >
        {t('v2.intercom.systemHint')}
      </Text>
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING['3xl'],
    gap: SPACING['2xl'],
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACING.lg },
})
