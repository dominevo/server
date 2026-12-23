/**
 * Intercom: the household walkie-talkie (planning#1305). Groups and devices with a hold-to-talk control per row, a talking
 * view while the floor is held, and this device's own switches (do not disturb, can be called). Listening needs no
 * screen: a wake rings the phone as a call, answering opens the listen. The host's `useKitWalkie` owns the engine, the
 * permissions and the audio claim; this page draws its state.
 */

import { ScreenToolbar, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { IntercomBody } from './IntercomBody.js'
import { useKitWalkie } from './kit-parts.js'
import { TalkingOverlay } from './TalkingOverlay.js'
import { useIntercomText } from './use-intercom-text.js'

export function IntercomScreen(): React.JSX.Element {
  const t = useIntercomText()
  const { colors } = useKitTheme()
  const walkie = useKitWalkie()
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]} testID="intercom-screen">
      <ScreenToolbar title={t('v2.intercom.title')} />
      <IntercomBody walkie={walkie} />
      <TalkingOverlay talk={walkie.talk} />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
})
