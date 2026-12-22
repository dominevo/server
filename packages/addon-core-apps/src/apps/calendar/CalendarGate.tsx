/**
 * CalendarGate — the app is for sessions that hold `calendars.view`. What each state shows is `gateView`'s (calendar-gate.ts):
 * a blank page while the hub has not said who this session is, "not for your account" only for a real denial, and an
 * error WITH Retry (`useKitFeatureRetry`) for a read that failed.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, useKitTheme } from '@dominevo/viewer-kit'
import { gateView } from './calendar-gate.js'
import { ErrorState, useKitFeature, useKitFeatureRetry } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'

const CALENDARS_VIEW_FEATURE = 'calendars.view'

export function CalendarGate({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const state = useKitFeature(CALENDARS_VIEW_FEATURE)
  const retry = useKitFeatureRetry()
  const view = gateView(state)
  if (view === 'content') return <>{children}</>
  return (
    <View style={[styles.gate, { backgroundColor: colors.background }]}>
      {view === 'denied' ? <EmptyState icon="lock" title={t('v2.access.notForYourAccount')} /> : null}
      {view === 'error' ? <ErrorState title={t('v2.calendarApp.error.title')} body={t('v2.calendarApp.error.body')} onRetry={retry} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  gate: { flex: 1 },
})
