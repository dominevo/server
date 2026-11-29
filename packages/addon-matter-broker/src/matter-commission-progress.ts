/**
 * Commissioning progress the admin UI polls, plus the named failures a share
 * code can produce. Pure — no matter.js import.
 *
 * Phases follow the on-network share path as it really runs: discover the
 * device, establish PASE, check its attestation, hand it the network and
 * operational credentials, open the CASE session, interview it (the first full
 * read), then adopt it. A missing or malformed code never becomes a later phase.
 */

export const CommissionPhase = {
  Idle: 'idle',
  Discovering: 'discovering',
  Pase: 'pase',
  Attestation: 'attestation',
  Network: 'network',
  /** Kept for the generic "commissioning" stretch no named step covers. */
  Commissioning: 'commissioning',
  Case: 'case',
  Interview: 'interview',
  Adopting: 'adopting',
  Done: 'done',
  Failed: 'failed',
} as const

export type CommissionPhase = (typeof CommissionPhase)[keyof typeof CommissionPhase]

export const CommissionFailureCode = {
  CodeExpired: 'code-expired',
  DeviceNotFound: 'device-not-found',
  WrongCode: 'wrong-code',
  InvalidCode: 'invalid-code',
  AlreadyCommissioned: 'already-commissioned',
  FabricFull: 'fabric-full',
  InterviewTimeout: 'interview-timeout',
  AdoptionFailed: 'adoption-failed',
  Unknown: 'unknown',
} as const

export type CommissionFailureCode =
  (typeof CommissionFailureCode)[keyof typeof CommissionFailureCode]

export interface CommissionProgress {
  readonly phase: CommissionPhase
  readonly failure: CommissionFailureCode | null
  readonly message: string | null
}

export const IDLE_COMMISSION_PROGRESS: CommissionProgress = {
  phase: CommissionPhase.Idle,
  failure: null,
  message: null,
}

/**
 * The progress phase a matter.js commissioning step belongs to, or null for a step
 * that is not worth a line of its own (failsafe arming, regulatory data, clock sync).
 */
export function phaseForCommissioningStep(stepName: string): CommissionPhase | null {
  if (stepName.startsWith('OperationalCredentials.DeviceAttestation')) {
    return CommissionPhase.Attestation
  }
  if (stepName.startsWith('NetworkCommissioning.')) return CommissionPhase.Network
  if (stepName.startsWith('OperationalCredentials.Certificates')) return CommissionPhase.Network
  if (stepName === 'Reconnect') return CommissionPhase.Case
  return null
}

/** Stable prefix the UI matches. The human text follows the colon. */
export function commissionFailureMessage(code: CommissionFailureCode, detail: string): string {
  return `matter-commission:${code}: ${detail}`
}

/**
 * Map a controller or matter.js error onto a named failure. Order matters:
 * an expired commissioning window is not "device not found", and a rejected
 * passcode is not a network miss.
 */
export function classifyCommissionError(message: string): CommissionFailureCode {
  const text = message.toLowerCase()
  if (text.includes('invalid pairing code') || text.includes('11 or 21')) {
    return CommissionFailureCode.InvalidCode
  }
  if (text.includes('already commissioned') || text.includes('can not be reused')) {
    return CommissionFailureCode.AlreadyCommissioned
  }
  if (
    text.includes('exceed supported fabrics') ||
    text.includes('fabric table full') ||
    text.includes('maximum commissioned fabrics') ||
    text.includes('table full')
  ) {
    return CommissionFailureCode.FabricFull
  }
  if (text.includes('interview did not complete')) return CommissionFailureCode.InterviewTimeout
  if (text.includes('adoption failed')) return CommissionFailureCode.AdoptionFailed
  if (
    text.includes('expired') ||
    text.includes('commissioning window') ||
    text.includes('window closed')
  ) {
    return CommissionFailureCode.CodeExpired
  }
  if (
    text.includes('passcode') ||
    text.includes('wrong code') ||
    text.includes('pase') ||
    text.includes('key confirmation') ||
    text.includes('authentication failed') ||
    text.includes('status 0x7e') ||
    text.includes('invalid code')
  ) {
    return CommissionFailureCode.WrongCode
  }
  if (
    text.includes('not found') ||
    text.includes('no device') ||
    text.includes('no commissionable') ||
    text.includes('discovery') ||
    text.includes('timed out') ||
    text.includes('timeout') ||
    text.includes('unreachable')
  ) {
    return CommissionFailureCode.DeviceNotFound
  }
  return CommissionFailureCode.Unknown
}
