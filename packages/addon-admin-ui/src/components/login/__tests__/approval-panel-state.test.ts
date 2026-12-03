import { describe, expect, it, vi } from 'vitest'

vi.mock('@simplewebauthn/browser', () => ({ browserSupportsWebAuthn: () => true }))

import { approvalPanelState, type SecondFactorMethodSelection } from '../second-factor-selection'

const none: SecondFactorMethodSelection = { passkeyMethods: [], widgetMethods: [] }

describe('approvalPanelState', () => {
  it('shows the panel only where the origin hint fires AND the hub has a public endpoint', () => {
    expect(approvalPanelState(['passkey'], none, true)).toBe('panel')
  })
  it("keeps today's hint when there is no public endpoint", () => {
    expect(approvalPanelState(['passkey'], none, false)).toBe('hint')
  })
  it('waits while the hub has not answered', () => {
    expect(approvalPanelState(['passkey'], none, undefined)).toBe('pending')
  })
  it('adds nothing where the hint would not fire (totp fallback, or no passkey factor)', () => {
    expect(approvalPanelState(['passkey', 'totp'], none, true)).toBe('none')
    expect(approvalPanelState(['totp'], none, true)).toBe('none')
  })
})
