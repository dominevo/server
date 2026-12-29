/** home-names — the services online, by name, each once. Pure. */
import type { HomeDestination } from './home-looks.js'
import type { ChatText } from './use-chat-text.js'

export function namesOf(text: ChatText, services: readonly HomeDestination[]): string {
  const names = services.map(({ provider }) => provider ?? text('chat.home.online'))
  return [...new Set(names)].join(', ')
}
