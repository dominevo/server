/** Recipes written so that every trigger, state leaf, step kind and run mode is met at least once. */
import {
  type AutomationAction,
  type AutomationRecipe,
  AutomationRecipeSchema,
  type AutomationRunMode,
} from '../../recipe.js'
import type { AutomationEventLeaf, AutomationStateLeaf, AutomationWhen } from '../../when.js'

type CommandStep = Extract<AutomationAction, { kind: 'command' }>

const press = (label: string): CommandStep => ({
  kind: 'command',
  target: { kind: 'devices', ids: [616] },
  actionId: 'button.press',
  args: { label },
})
const MOTION: AutomationWhen = {
  kind: 'device-event',
  id: 'motion',
  category: 'motion.on-motion-changed',
}
const DOOR: AutomationWhen = {
  kind: 'device-is',
  deviceId: 7,
  cap: 'contact',
  fieldPath: 'open',
  operator: 'eq',
  value: true,
}
const HELD_DOOR: AutomationWhen = { ...DOOR, for: { ms: 30_000, mode: 'held' } }

const TRIGGERS: readonly AutomationEventLeaf[] = [
  { kind: 'device-becomes', deviceId: 7, cap: 'contact', fieldPath: 'open', becomes: true },
  {
    kind: 'device-becomes',
    deviceId: 7,
    cap: 'power-meter',
    fieldPath: 'watts',
    operator: 'between',
    value: [100, 200],
    debounceMs: 300,
  },
  {
    kind: 'device-becomes',
    deviceId: 7,
    cap: 'contact',
    fieldPath: 'open',
    becomes: true,
    for: { ms: 20_000, mode: 'held' },
  },
  {
    kind: 'device-becomes',
    deviceId: 7,
    cap: 'cover',
    fieldPath: 'position',
    for: { ms: 5_000, mode: 'stable' },
  },
  {
    kind: 'device-becomes',
    deviceId: 9,
    cap: 'lock-control',
    fieldPath: 'state',
    becomes: 'unlocked',
    principal: { users: [{ name: 'Alice' }] },
  },
  { kind: 'device-event', category: 'doorbell.on-pressed', deviceId: 7 },
  { kind: 'device-fired', deviceId: 7, eventIds: ['press'] },
  { kind: 'device-fault-raised', deviceId: 7, codes: ['unreachable'] },
  { kind: 'device-fault-raised', deviceId: 7, codes: [] },
  { kind: 'schedule', cron: '*/2 * * * *' },
  { kind: 'schedule', cron: '0-30/5,45 8-18 * * 1-5' },
  { kind: 'schedule', at: { kind: 'clock', hh: 10, mm: 3 }, days: ['mon', 'tue'] },
  { kind: 'interval', minutes: 2 },
  { kind: 'manual' },
  {
    kind: 'detection',
    subjects: [{ macro: 'animal' }],
    deviceIds: [7],
    minScore: 0.5,
    zones: ['drive'],
  },
  { kind: 'stationary', deviceIds: [7], phase: 'appeared', zones: ['drive'] },
  { kind: 'audio', deviceId: 7, labels: ['scream'], minScore: 0.5, loudDbfs: -20 },
]

/** A paused run wakes at a new service value, not at the next tick. */
const SERVICE: AutomationStateLeaf = {
  kind: 'service-is',
  ref: { service: 'weather', value: 'chance' },
  operator: 'gt',
  value: 50,
}

const STATES: readonly AutomationStateLeaf[] = [
  { ...DOOR, kind: 'device-is' },
  { ...DOOR, kind: 'device-is', for: { ms: 30_000, mode: 'held' } },
  { kind: 'device-fault-is', deviceId: 7, codes: [] },
  SERVICE,
  { kind: 'stationary-present', deviceId: 7, minCount: 1 },
  {
    kind: 'expression',
    expr: 'outdoor < 5',
    bindings: {
      outdoor: {
        kind: 'global',
        sourceStableId: 'acme:out',
        addonId: 'acme',
        cap: 'sensor',
        fieldPath: 'value',
      },
    },
    for: { ms: 10_000, mode: 'held' },
  },
  {
    kind: 'time-is',
    between: { from: { kind: 'clock', hh: 10, mm: 1 }, to: { kind: 'clock', hh: 10, mm: 5 } },
  },
]

const REACH = { timeoutSeconds: 5, retryUntilSeconds: 20 } as const

const STEP_LISTS: readonly (readonly AutomationAction[])[] = [
  [{ kind: 'wait', seconds: 10 }, press('after the wait')],
  [
    { kind: 'wait', seconds: 2, if: DOOR, else: [press('door closed')] },
    { ...press('guarded'), if: HELD_DOOR },
  ],
  [
    {
      kind: 'command',
      target: { kind: 'domain' },
      actionId: 'switch.on',
      continueOnError: true,
    },
    press('{{vars.deviceId}} {{vars.missing}}'),
  ],
  [{ kind: 'command', target: { kind: 'var', name: 'deviceId' }, actionId: 'button.press' }],
  [
    {
      kind: 'command',
      target: { kind: 'devices', ids: [20, 21, 22] },
      actionId: 'switch.on',
      // started by no area: held for the fixed time, as the previous block held every one of them
      onFor: { seconds: 30, whenAreaEmpty: true },
    },
  ],
  [press('{{ state(7, "contact.open") }} {{vars.kind}}'), press('last')],
  [{ kind: 'action', actionId: 'scene', variables: { from: '{{vars.kind}}' } }, press('then')],
  [
    {
      kind: 'notify',
      targetId: 'phone',
      title: 'T',
      body: 'B {{vars.kind}}',
      buttons: [{ label: 'Open', deviceId: 616, actionId: 'button.press' }],
      continueOnError: true,
    },
    press('then'),
  ],
  [{ kind: 'probe', host: 'nas.example.com', port: 22, saveAs: 'nas', ...REACH }, press('up')],
  [
    {
      kind: 'http-request',
      method: 'POST',
      url: 'https://example.com/{{vars.kind}}',
      headers: { 'x-key': 'k' },
      body: 'b',
      expect: { on: 'json', fieldPath: 'value', operator: 'gt', value: 1 },
      saveAs: 'page',
      continueOnError: true,
      ...REACH,
    },
    press('{{vars.page.status}}'),
  ],
  [
    { kind: 'set', vars: { room: 'hall', from: '{{vars.kind}}' } },
    press('{{vars.room}} {{vars.from}}'),
    { kind: 'stop', reason: 'done in {{vars.room}}', outcome: 'ok' },
    press('never'),
  ],
  [
    { kind: 'wait-until', when: DOOR, timeoutS: 45, onTimeout: 'continue' },
    press('door open'),
    { kind: 'wait-until', when: HELD_DOOR, timeoutS: 60, onTimeout: 'stop' },
    press('door still open'),
  ],
  [
    {
      kind: 'choose',
      branches: [
        {
          if: { kind: 'triggered-by', leafIds: ['motion'] },
          steps: [press('motion'), { kind: 'set', vars: { room: 'garden' } }],
        },
        { if: DOOR, steps: [{ kind: 'wait', seconds: 3 }, press('door')] },
      ],
      else: [
        {
          kind: 'repeat',
          loop: { by: 'forEach', target: { kind: 'devices', ids: [31, 32] } },
          steps: [press('neither {{vars.item}}')],
        },
      ],
    },
    press('{{vars.room}}'),
  ],
  [
    {
      kind: 'parallel',
      steps: [{ kind: 'wait', seconds: 4 }, press('together'), press('beside')],
    },
    press('after both'),
  ],
  [
    {
      kind: 'repeat',
      loop: { by: 'until', when: DOOR, maxIterations: 4, waitS: 5 },
      steps: [press('knock')],
    },
    { kind: 'repeat', loop: { by: 'count', count: 3 }, steps: [press('x'), press('y')] },
    {
      kind: 'repeat',
      loop: { by: 'while', when: DOOR, maxIterations: 3, waitS: 1 },
      steps: [press('while open')],
    },
  ],
  [
    {
      kind: 'code',
      code: "vars['n'] = Number(vars['n'] ?? 0) + 1\nctx.logger.info('code ran', { n: vars['n'] })\nawait ctx.api.switch.setState.mutate({ deviceId: 20, on: true })",
    },
    press('{{vars.n}}'),
    { kind: 'code', code: "if (vars['kind'] !== 'manual') throw new Error('not by hand')" },
    press('by hand'),
  ],
  [
    { kind: 'wait-until', when: SERVICE, timeoutS: 120, onTimeout: 'continue' },
    press('rain'),
    { kind: 'wait-until', when: { kind: 'not', child: SERVICE }, timeoutS: 120, onTimeout: 'stop' },
    press('dry'),
  ],
  [
    {
      kind: 'repeat',
      loop: { by: 'forEach', target: { kind: 'devices', ids: [41, 42] } },
      steps: [
        {
          kind: 'repeat',
          loop: { by: 'forEach', target: { kind: 'devices', ids: [31, 32] } },
          steps: [press('inner {{vars.item}}')],
        },
        press('outer {{vars.item}}'),
      ],
    },
    press('last {{vars.item}}'),
  ],
  [{ ...press('off'), enabled: false }, press('on')],
]

const RUN_MODES: readonly AutomationRunMode[] = [
  { mode: 'single' },
  { mode: 'restart' },
  { mode: 'queued', max: 2 },
  { mode: 'parallel', max: 2 },
  { mode: 'cooldown', minutes: 1 },
]

const anyOf = (...children: AutomationWhen[]): AutomationWhen => ({ kind: 'any', children })

const WRITTEN: readonly AutomationRecipe[] = [
  ...TRIGGERS.map((when) => ({ when, actions: [press('{{vars.kind}} {{vars.deviceId}}')] })),
  ...TRIGGERS.map((leaf) => ({
    when: { kind: 'all' as const, children: [leaf, { kind: 'not' as const, child: DOOR }] },
    actions: [press('gated')],
  })),
  ...STATES.map((when) => ({ when, actions: [press('state')] })),
  ...STATES.map((state) => ({
    when: { kind: 'all' as const, children: [MOTION, state] },
    actions: [press('gated by a state'), { ...press('guarded'), if: state }],
  })),
  ...STEP_LISTS.map((actions) => ({
    when: anyOf(MOTION, { kind: 'manual' }),
    actions: [...actions],
  })),
  ...RUN_MODES.map((runMode) => ({
    when: anyOf(MOTION, { kind: 'manual' }),
    runMode,
    keepTraces: 5,
    actions: [press('start'), { kind: 'wait' as const, seconds: 8 }, press('end')],
  })),
]

/** Read back through the schema: what is stored is what it accepts. */
export const COVERAGE_RECIPES: readonly AutomationRecipe[] = WRITTEN.map((recipe) =>
  AutomationRecipeSchema.parse(recipe),
)
