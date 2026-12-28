/** What a test of a rule says about its condition on a service value (planning#1662). */
import type { NcTestResult } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n/index'
import { NotificationRuleTestResults } from '../NotificationRuleTestResults'

type Reading = NonNullable<NcTestResult['serviceValue']>

const RESULT: NcTestResult = {
  recordId: 'r1',
  recordKind: 'track',
  deviceId: 4,
  timestamp: 1,
  wouldFire: true,
}
const TRUE: Reading = { verdict: true, whenUnknown: 'skip', passes: true }
const text = (key: string): string => i18n.t(`notificationRules.serviceValue.test.${key}`)

function results(serviceValue: Reading | undefined, isPersonal = false): void {
  render(
    <NotificationRuleTestResults
      delivery="track-end"
      results={[serviceValue === undefined ? RESULT : { ...RESULT, serviceValue }]}
      targetNames={['Phone']}
      isPersonal={isPersonal}
    />,
  )
}

describe('the service value in the results of a test', () => {
  it.each([
    ['it is true', TRUE, [text('true')]],
    ['it is not', { ...TRUE, verdict: false, passes: false }, [text('false')]],
    [
      'nobody knows, and the rule notifies anyway',
      { verdict: null, reason: 'expired', whenUnknown: 'notify', passes: true },
      [i18n.t('automation.serviceIs.unknown.expired'), text('unknownNotify')],
    ],
    [
      'nobody knows, and the rule does not notify',
      { verdict: null, reason: 'not-visible', whenUnknown: 'skip', passes: false },
      [i18n.t('automation.serviceIs.unknown.not-visible'), text('unknownSkip')],
    ],
  ] satisfies readonly [string, Reading, string[]][])('%s', (_name, reading, said) => {
    results(reading)
    const line = screen.getByTestId('rule-test-service-value').textContent
    for (const sentence of said) expect(line).toContain(sentence)
    expect(line).not.toContain(text('asHouse'))
  })

  it('the rule of a person says that it was read for the house', () => {
    results(TRUE, true)
    expect(screen.getByTestId('rule-test-service-value').textContent).toContain(text('asHouse'))
  })

  it('a rule without one says nothing about it', () => {
    results(undefined, true)
    expect(screen.queryByTestId('rule-test-service-value')).toBeNull()
  })
})
