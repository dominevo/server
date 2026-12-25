import { NotificationRaiseInputSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { RaiseWithSubject } from '../raise-subject.js'

describe('the subject of a raise, until the capability has the field', () => {
  it('is dropped by the present schema without a refusal: remove raise-subject.ts when this fails', () => {
    const input: RaiseWithSubject = {
      occurrenceKey: 'ready:v1:movie:1:0123456789abcdef',
      recipients: [{ kind: 'target', targetId: 't' }],
      title: 'x',
      body: '',
      subject: { ids: ['folder:m:1'] },
    }
    const parsed = NotificationRaiseInputSchema.safeParse(input)
    expect(parsed.success).toBe(true)
    expect(parsed.data).not.toHaveProperty('subject')
  })
})
