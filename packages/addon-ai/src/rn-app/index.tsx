/**
 * Entry of the Chat rn-plugin (planning#1563): the host loads this bundle, checks `hostApi` and mounts the default
 * export. Only the host's modules are imported; the text goes to the shell's assistant (`useKitAi`) and nowhere else.
 *
 * `hostApi` is 29: the first number whose assistant always has `chat`. The app does not ask to be kept while another
 * one is open (`useKitKeepFrame`): leaving it ends the answer and the conversation.
 */
import React from 'react'
import { ChatScreen } from './ChatScreen.js'

export const hostApi = 29

export default function ChatApp(): React.JSX.Element {
  return <ChatScreen />
}
