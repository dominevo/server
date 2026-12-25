import { CommandOutcomeUnknownError, HubNotConnectedError } from '@dominevo/sdk'
import { describe, expect, it } from 'vitest'
import { callFailureOf } from '../call-failure'
import { DASHBOARDS_NOT_READY } from '../read-errors'

const answered = (code: string, i18n?: string): Error =>
  Object.assign(new Error('said by the hub'), {
    data: { code, ...(i18n !== undefined && { i18n: { code: i18n } }) },
  })

describe('a failed call', () => {
  it.each([
    [new HubNotConnectedError(), { code: 'not-sent' }],
    [new CommandOutcomeUnknownError(), { code: 'no-answer' }],
    [new Error('socket closed'), { code: 'no-answer' }],
    ['anything', { code: 'no-answer' }],
    [answered('PRECONDITION_FAILED', DASHBOARDS_NOT_READY), { code: 'not-ready' }],
    [answered('FORBIDDEN'), { code: 'no-access' }],
    [answered('CONFLICT'), { code: 'hub-error', message: 'said by the hub' }],
  ])('%s says what happened', (error, failure) => {
    expect(callFailureOf(error)).toEqual(failure)
  })
})
