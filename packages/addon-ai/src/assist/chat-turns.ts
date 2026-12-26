/** The turns of a chat as a model can take them (planning#1563). */
import type { ChatTurn } from './chat-contract.js'

const BETWEEN = '\n\n'

/**
 * Turns of one role that follow each other, as one turn. After an answer that was stopped, failed
 * or never began, the app sends the next question right after the last one, and the template of
 * some local models refuses a conversation that does not alternate: every later try would fail too.
 */
export function joinedTurns(turns: readonly ChatTurn[]): ChatTurn[] {
  return turns.reduce<ChatTurn[]>((joined, turn) => {
    const last = joined.at(-1)
    if (last === undefined || last.role !== turn.role) return [...joined, turn]
    const images = [...(last.images ?? []), ...(turn.images ?? [])]
    return [
      ...joined.slice(0, -1),
      {
        role: turn.role,
        text: `${last.text}${BETWEEN}${turn.text}`,
        ...(images.length > 0 ? { images } : {}),
      },
    ]
  }, [])
}
