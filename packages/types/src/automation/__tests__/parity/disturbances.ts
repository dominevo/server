/** One line of the new implementation, changed: each must make some scenario differ, or the harness is blind there. */
export interface Disturbance {
  /** A file of `automation/run/`. */
  readonly file: string
  /** Text that is in it exactly once. */
  readonly from: string
  readonly to: string
}

export const DISTURBANCES: readonly Disturbance[] = [
  {
    file: 'run-automation.ts',
    from: 'if (this.gate.release())',
    to: 'if (this.gate.release() && false)',
  },
  {
    file: 'run-automation.ts',
    from: "if (trigger['kind'] === 'manual') this",
    to: 'if (false) this',
  },
  { file: 'run-automation.ts', from: 'this.stampUnknown = true', to: 'this.stampUnknown = false' },
  { file: 'run-automation.ts', from: 'this.lastRunStartedAt = startedAt', to: 'void startedAt' },
  {
    file: 'run-automation.ts',
    from: 'for (const token of this.runs) this.pauses.abort(token)\n        break',
    to: 'break',
  },
  { file: 'run-ledger.ts', from: 'const SKIP_FLUSH_MS = 5_000', to: 'const SKIP_FLUSH_MS = 5_001' },
  { file: 'pauses.ts', from: 'Math.min(ms, this.reconcileMs)', to: 'ms' },
  { file: 'pauses.ts', from: 'deviceIds.includes(deviceId)', to: '!deviceIds.includes(deviceId)' },
  { file: 'rule-tree.ts', from: 'was === false && evaluation.pass', to: 'evaluation.pass' },
  { file: 'rule-tree.ts', from: 'if (evaluation.unknown) return', to: '' },
  { file: 'rule-tree.ts', from: "data['confirmed'] ?? data['slice']", to: "data['confirmed']" },
  { file: 'rule-tree.ts', from: 'this.deps.onServiceValues()', to: '' },
  { file: 'triggers.ts', from: 'RECONCILE_MS = 15_000', to: 'RECONCILE_MS = 15_100' },
  { file: 'triggers.ts', from: 'leaf.debounceMs ?? 0', to: '0' },
  {
    file: 'triggers.ts',
    from: "...offeredVars('detection', decision.vars)",
    to: '...decision.vars, className: 1',
  },
  {
    file: 'triggers.ts',
    from: 'if (!answer.ok) return',
    to: 'if (!answer.ok) return watch.observe(null)',
  },
  {
    file: 'triggers.ts',
    from: 'recordSkip(occurrence, `lock trigger filtered',
    to: 'void (occurrence, `lock trigger filtered',
  },
  { file: 'build-steps.ts', from: 'action.enabled === false', to: 'false' },
  { file: 'build-steps.ts', from: "path.split('.').length > 2", to: 'false' },
  { file: 'build-steps.ts', from: '{ continueOnError: true }', to: '{}' },
  { file: 'device-commands.ts', from: 'scope.setTemplateNotes(templated.notes)', to: 'void 0' },
  { file: 'device-commands.ts', from: 'scope.setDeviceId(first)', to: 'void first' },
  { file: 'cron.ts', from: '(value - lo) % step === 0', to: 'true' },
  { file: 'hub-reads.ts', from: 'capName: cap, confirmed: true', to: 'capName: cap' },
]
