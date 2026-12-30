/**
 * Whether a board with a single control becomes that control without being asked (planning#1462).
 *
 * - `offer`: every form is listed and the operator picks one. A board, a new one included, stays a
 *   container until then.
 * - `by-itself`: a board whose only control opens no way in, and that is nothing else, becomes it.
 *
 * This is the one place that decides. Before it says `by-itself`, two things need an answer: what names
 * the control and cannot be moved (the preview lists it as lost) would go without anybody having read
 * that list, and a board of sensors with a status light on it would become a light.
 */
export type BoardFormPolicy = 'offer' | 'by-itself'

export const BOARD_FORM_POLICY: BoardFormPolicy = 'offer'
