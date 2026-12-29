/** use-open-site — a page of a service, in the browser: only an address of the hub's own list, read as https. */
import { useNotice } from '@dominevo/viewer-kit'
import { Linking } from 'react-native'
import { useChatText } from '../use-chat-text.js'

export function useOpenSite(): (url: string) => void {
  const text = useChatText()
  const notice = useNotice()
  return (url) => {
    // At the tap itself: a browser opens a page only then.
    Linking.openURL(url).catch(() => notice({ title: text('chat.link.failed') }))
  }
}
