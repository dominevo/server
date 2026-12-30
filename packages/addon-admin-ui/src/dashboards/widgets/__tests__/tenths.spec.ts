import { expect, it } from 'vitest'
import { tenths } from '../../model/tenths'

it('writes one decimal at most, as the language does', () => {
  expect(tenths(20.94, 'it')).toBe('20,9')
  expect(tenths(20.96, 'en')).toBe('21')
  expect(tenths(0.1 + 0.2, 'en')).toBe('0.3')
})
