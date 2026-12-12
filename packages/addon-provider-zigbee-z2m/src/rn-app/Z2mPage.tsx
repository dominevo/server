/**
 * Z2mPage — the frame every screen of the app sits in: the page background and the kit toolbar pinned
 * above the content, with the refresh behind `⋯`. A section root is one; so is the state before a
 * network is read.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { ScreenToolbar, useKitTheme } from '@dominevo/viewer-kit'
import { useZ2mT } from './use-z2m-t.js'

export interface Z2mPageProps {
  readonly title: string
  readonly subtitle?: string
  readonly onReload: () => void
  readonly children: React.ReactNode
}

export function Z2mPage({ title, subtitle, onReload, children }: Z2mPageProps): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar
        title={title}
        subtitle={subtitle === undefined || subtitle === '' ? undefined : subtitle}
        actions={[
          {
            id: 'refresh',
            icon: 'refresh',
            label: t('z2m.refresh'),
            onPress: onReload,
            overflow: true,
          },
        ]}
      />
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
})
