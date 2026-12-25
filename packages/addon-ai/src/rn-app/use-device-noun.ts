/** use-device-noun — "this phone" where it is one, "this device" everywhere else. */
import { Platform, useWindowDimensions } from 'react-native'
import { type ChatText, useChatText } from './use-chat-text.js'

/** The shortest side from which an Android device is a tablet. */
const TABLET_SIDE = 600

function isPhone(shortestSide: number): boolean {
  if (Platform.OS === 'ios') return Platform.isPad !== true && Platform.isMacCatalyst !== true
  return Platform.OS === 'android' && shortestSide < TABLET_SIDE
}

export function useDeviceNoun(): string {
  const text: ChatText = useChatText()
  const { width, height } = useWindowDimensions()
  return text(isPhone(Math.min(width, height)) ? 'chat.device.phone' : 'chat.device.other')
}
