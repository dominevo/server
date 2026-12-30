/** When a word was said, and whether it may still go. */
import { expect, it } from 'vitest'
import { SpeechClock } from '../speech-clock'
import { UNCONFIRMED_MAX_MS, UNHEARD_MAX_MS, VoiceWindow, WAITING_MAX_BYTES } from '../voice-window'

it('what was said while the page was busy is as old as it is', () => {
  const clock = new SpeechClock()
  for (let now = 10; now <= 500; now += 10) expect(clock.heard(10, now)).toBe(now)
  // Nothing for 400 ms, and then all of it at once.
  const spoken = Array.from({ length: 40 }, () => clock.heard(10, 900))
  expect(spoken[0]).toBe(510)
  expect(spoken.at(-1)).toBe(900)
})

it('a microphone that stood still is not behind for ever', () => {
  const clock = new SpeechClock()
  for (let now = 10; now <= 500; now += 10) clock.heard(10, now)
  let behind = 0
  for (let now = 1_510; now <= 4_000; now += 10) behind = now - clock.heard(10, now)
  expect(behind).toBe(0)
})

it('a frame does not wait: neither behind what the browser holds nor behind what the hub owes', () => {
  const window = new VoiceWindow()
  expect(window.mayGo(0, 0)).toBe(true)
  expect(window.mayGo(0, WAITING_MAX_BYTES + 1)).toBe(false)
  for (let seq = 0; seq < 25; seq += 1) {
    expect(window.mayGo(seq * 40, 0)).toBe(true)
    window.sent(seq, seq * 40)
  }
  expect(window.mayGo(UNCONFIRMED_MAX_MS + 1, 0)).toBe(false)
  window.confirmed(3)
  expect(window.mayGo(UNCONFIRMED_MAX_MS + 1, 0)).toBe(true)
})

it('asks once a second whether a link that said nothing is back', () => {
  const window = new VoiceWindow()
  let sent = 0
  for (let now = 0; now < 10_000; now += 40) {
    if (!window.mayGo(now, 0)) continue
    window.sent(sent, now)
    sent += 1
  }
  // One second of voice, and then one frame for each second.
  expect(sent).toBeLessThanOrEqual(26 + 9)
  expect(sent).toBeGreaterThanOrEqual(26 + 7)
  window.confirmed(sent - 1)
  expect(window.mayGo(10_000, 0)).toBe(true)
})

it('a link is dead after so much voice without a word, not after so much time', () => {
  const window = new VoiceWindow()
  for (let now = 0; now <= UNHEARD_MAX_MS; now += 40) expect(window.isUnheard(now)).toBe(false)
  expect(window.isUnheard(UNHEARD_MAX_MS + 40)).toBe(true)
  window.confirmed(0)
  // The page stood still, or nothing was said: the hub had nothing to confirm.
  expect(window.isUnheard(60_000)).toBe(false)
  expect(window.isUnheard(60_000)).toBe(false)
})
