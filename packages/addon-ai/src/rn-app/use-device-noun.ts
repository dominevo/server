/** use-device-noun — "this phone" where it is one, "this device" everywhere else. */
import { Platform, useWindowDimensions } from 'react-native'
import { type ChatText, useChatText } from './use-chat-text.js'

/** The shortest side from which an Android device is a tablet. */
const TABLET_SIDE = 600

function isPhoneOf(shortestSide: number): boolean {
  if (Platform.OS === 'ios') return Platform.isPad !== true && Platform.isMacCatalyst !== true
  return Platform.OS === 'android' && shortestSide < TABLET_SIDE
}

export function useIsPhone(): boolean {
  const { width, height } = useWindowDimensions()
  return isPhoneOf(Math.min(width, height))
}

export function useDeviceNoun(): string {
  const text: ChatText = useChatText()
  return text(useIsPhone() ? 'chat.device.phone' : 'chat.device.other')
}
