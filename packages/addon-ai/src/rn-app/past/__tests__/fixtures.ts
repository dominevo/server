/** Chats of nobody, for the specs of what is kept. */
import type { AnswerEnd, Exchange, PastExchange } from '../../chat-model.js'
import type { HomeChange, HomeLook } from '../../home-looks.js'

export const T0 = new Date(2026, 11, 28, 21, 14).getTime()

export const done = (reach: 'device' | 'hub-local' | 'hub-cloud' = 'hub-local'): AnswerEnd => ({
  kind: 'done',
  reach,
  durationMs: 3200,
  truncated: false,
  droppedTurns: 0,
  service: null,
  model: null,
  homeLeftOut: null,
})

export const said = (question: string, text = 'Certo.', end = done()): PastExchange => ({
  question,
  photos: [],
  askedAt: T0,
  answer: { phase: 'ended', parts: text === '' ? [] : [{ kind: 'markup', text }], end },
  looks: [],
})

export const live = (question: string, more: Partial<Exchange> = {}): Exchange => ({
  ...said(question),
  id: 1,
  runId: 2,
  cards: {},
  ...more,
})

export const look = (more: Partial<HomeLook> = {}): HomeLook => ({
  id: 'l1',
  function: 'home_switch',
  state: 'done',
  about: null,
  block: null,
  more: 0,
  credit: null,
  unread: null,
  proposal: null,
  ...more,
})

export const CHANGE: HomeChange = {
  action: 'turn_off',
  value: null,
  targets: [{ name: 'Lampada', room: 'Studio', kind: 'light', state: 'on', reading: null }],
  unseen: false,
  does: null,
}
