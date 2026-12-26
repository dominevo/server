/**
 * What the access and automation caps add to a hero (D1023): a lock, an alarm
 * panel, an automation, a script and a media player's do-not-disturb. Every
 * contribution is typed against the cap's own status schema; a slice that does
 * not parse reads as "not answered" and the state is `unknown`, never `off`
 * (D315/D393). Nothing is guessed: with an unknown state the actions the cap
 * offers are offered separately.
 */
import {
  AlarmPanelStatusSchema,
  type AlarmArmMode,
  type AlarmState,
} from '../../capabilities/alarm-panel.cap.js'
import { AutomationControlStatusSchema } from '../../capabilities/automation-control.cap.js'
import { DoNotDisturbStatusSchema } from '../../capabilities/do-not-disturb.cap.js'
import { LockControlStatusSchema, type LockState } from '../../capabilities/lock-control.cap.js'
import { ScriptRunnerStatusSchema } from '../../capabilities/script-runner.cap.js'
import { DeviceFeature } from '../device-type.js'
import {
  action,
  asAction,
  contribution,
  elapsedText,
  fact,
  joinText,
  reading,
  row,
  type HeroContribution,
} from './hero-contribution-kit.js'
import type { HeroAction, HeroControl } from './hero-model.js'
import type { HeroState } from './hero-state.js'
import {
  type Draft,
  type HeroPhrase,
  NOT_REPORTED_PHRASE,
  heroPhrase,
  heroValue,
} from './hero-draft.js'
// ── lock-control ───────────────────────────────────────────────────────────

interface LockWords {
  readonly state: HeroState
  readonly title: HeroPhrase
  readonly door: 'open' | 'closed' | null
}

const LOCK_WORDS: Readonly<Record<LockState, LockWords>> = {
  locked: {
    state: 'on',
    title: heroPhrase('access.lockWords.locked.title', 'Locked'),
    door: 'closed',
  },
  unlocked: {
    state: 'standby',
    title: heroPhrase('access.lockWords.unlocked.title', 'Unlocked'),
    door: 'open',
  },
  locking: {
    state: 'running',
    title: heroPhrase('access.lockWords.locking.title', 'Locking'),
    door: 'closed',
  },
  unlocking: {
    state: 'running',
    title: heroPhrase('access.lockWords.unlocking.title', 'Unlocking'),
    door: 'open',
  },
  jammed: {
    state: 'alert',
    title: heroPhrase('access.lockWords.jammed.title', 'Jammed'),
    door: null,
  },
  'door-open': {
    state: 'standby',
    title: heroPhrase('access.lockWords.doorOpen.title', 'Door open'),
    door: 'open',
  },
}

const lockAction = (primary: boolean): Draft<HeroAction> =>
  action(
    'lock.lock',
    heroPhrase('access.lockAction', 'Lock'),
    'lock',
    'lock-control',
    'lock',
    {},
    primary ? 'primary' : 'normal',
  )

const unlockAction = (primary: boolean): Draft<HeroAction> =>
  action(
    'lock.unlock',
    heroPhrase('access.unlockAction', 'Unlock'),
    'lock-open',
    'lock-control',
    'unlock',
    {},
    primary ? 'primary' : 'normal',
    'unlock',
  )

function lockControls(state: LockState | null, latch: boolean): Draft<HeroControl>[] {
  const open = asAction(
    action(
      'lock.open',
      heroPhrase('access.lockControls.open', 'Open latch'),
      'door-open',
      'lock-control',
      'open',
      {},
      'normal',
      'unlock',
    ),
  )
  switch (state) {
    case 'locked':
      return [asAction(unlockAction(true)), ...(latch ? [open] : [])]
    case 'unlocked':
      return [asAction(lockAction(true)), ...(latch ? [open] : [])]
    case 'jammed':
      return [asAction(unlockAction(false)), asAction(lockAction(false))]
    case null:
      return [asAction(lockAction(false)), asAction(unlockAction(false))]
    // locking / unlocking: the bolt is moving. door-open: a lock() is refused.
    default:
      return []
  }
}

const LOCK_TILE_STATE: Readonly<Record<LockState, string>> = {
  locked: 'locked',
  unlocked: 'unlocked',
  locking: 'moving',
  unlocking: 'moving',
  jammed: 'jammed',
  'door-open': 'unlocked',
}

const lockContribution = contribution('lock-control', LockControlStatusSchema, (slice, ctx) => {
  const state = slice?.state ?? null
  const words = state === null ? null : LOCK_WORDS[state]
  const since = slice === undefined ? null : elapsedText(slice.lastChangedAt, ctx.now)
  const title = words?.title ?? NOT_REPORTED_PHRASE
  return {
    reading: reading('lock-control', words?.state ?? 'unknown', false, words?.title),
    ...(state === null ? {} : { tileState: { kind: 'lock', state: LOCK_TILE_STATE[state] } }),
    ...(state === 'unlocking' ? { icon: 'lock-open' as const } : {}),
    rows: [
      row(
        'lock',
        state === 'locked' || state === 'locking' ? 'lock' : 'lock-open',
        joinText([title, since]),
        lockControls(state, ctx.features.includes(DeviceFeature.LockOpen)),
      ),
    ],
    ...(since === null || words === null
      ? {}
      : { facts: [fact('since', 'clock', since, 'muted')] }),
    ...(words === null
      ? {}
      : {
          tiles: {
            left: [
              {
                id: 'lock.state',
                label: heroPhrase('access.lock.tiles.left.door', 'Door'),
                value: title,
              },
              ...(since === null
                ? []
                : [
                    {
                      id: 'since',
                      label: heroPhrase('access.lock.tiles.left.since', 'Since'),
                      value: since,
                    },
                  ]),
            ],
          },
        }),
    ...(words?.door == null ? {} : { scene: { mode: words.door } }),
  }
})

// ── alarm-panel ────────────────────────────────────────────────────────────

interface AlarmWords {
  readonly state: HeroState
  readonly title: HeroPhrase
}

const ALARM_WORDS: Readonly<Record<AlarmState, AlarmWords>> = {
  disarmed: { state: 'off', title: heroPhrase('access.alarmWords.disarmed.title', 'Disarmed') },
  armed_home: { state: 'on', title: heroPhrase('access.alarmWords.armedHome.title', 'Armed home') },
  armed_away: { state: 'on', title: heroPhrase('access.alarmWords.armedAway.title', 'Armed away') },
  armed_night: {
    state: 'on',
    title: heroPhrase('access.alarmWords.armedNight.title', 'Armed night'),
  },
  armed_vacation: {
    state: 'on',
    title: heroPhrase('access.alarmWords.armedVacation.title', 'Armed vacation'),
  },
  armed_custom_bypass: {
    state: 'on',
    title: heroPhrase('access.alarmWords.armedCustomBypass.title', 'Armed with bypass'),
  },
  arming: { state: 'standby', title: heroPhrase('access.alarmWords.arming.title', 'Arming') },
  disarming: {
    state: 'standby',
    title: heroPhrase('access.alarmWords.disarming.title', 'Disarming'),
  },
  pending: {
    state: 'standby',
    title: heroPhrase('access.alarmWords.pending.title', 'Entry delay'),
  },
  triggered: {
    state: 'alert',
    title: heroPhrase('access.alarmWords.triggered.title', 'Triggered'),
  },
}

const ARM_LABELS: Readonly<Record<AlarmArmMode, HeroPhrase>> = {
  home: heroPhrase('access.armLabels.home', 'Arm home'),
  away: heroPhrase('access.armLabels.away', 'Arm away'),
  night: heroPhrase('access.armLabels.night', 'Arm night'),
  vacation: heroPhrase('access.armLabels.vacation', 'Arm vacation'),
  custom_bypass: heroPhrase('access.armLabels.customBypass', 'Arm with bypass'),
}

const ALARM_MODES: readonly AlarmArmMode[] = ['home', 'away', 'night', 'vacation', 'custom_bypass']

function alarmControls(
  state: AlarmState | null,
  modes: readonly AlarmArmMode[],
  codeRequired: boolean,
): Draft<HeroControl>[] {
  // A hero button carries no secret: a panel that asks for a code is driven from its own page.
  if (codeRequired) return []
  const disarm = asAction(
    action(
      'alarm.disarm',
      heroPhrase('access.alarmControls.disarm', 'Disarm'),
      'shield-off',
      'alarm-panel',
      'disarm',
      {},
      'primary',
    ),
  )
  const arm = (primaryFirst: boolean): Draft<HeroControl>[] =>
    modes.map((mode, i) =>
      asAction(
        action(
          `alarm.arm.${mode}`,
          ARM_LABELS[mode],
          'shield-check',
          'alarm-panel',
          'arm',
          { mode },
          primaryFirst && i === 0 ? 'primary' : 'normal',
        ),
      ),
    )
  switch (state) {
    case 'disarmed':
      return arm(true)
    case 'arming':
    case 'disarming':
      return []
    // Unread: whether the panel wants a code is unknown too, so nothing is offered.
    case null:
      return []
    // armed, entry delay, triggered: the way out is disarming.
    default:
      return [disarm]
  }
}

const ALARM_TILE_STATE: Readonly<Record<AlarmState, string>> = {
  disarmed: 'disarmed',
  armed_home: 'armed_home',
  armed_away: 'armed_away',
  armed_night: 'armed_night',
  armed_vacation: 'armed_away',
  armed_custom_bypass: 'armed_away',
  arming: 'arming',
  disarming: 'arming',
  pending: 'arming',
  triggered: 'triggered',
}

const alarmContribution = contribution('alarm-panel', AlarmPanelStatusSchema, (slice, ctx) => {
  const state = slice?.state ?? null
  const words = state === null ? null : ALARM_WORDS[state]
  const since = slice === undefined ? null : elapsedText(slice.lastChangedAt, ctx.now)
  const modes = slice === undefined ? ALARM_MODES : slice.availableModes
  return {
    reading: reading('alarm-panel', words?.state ?? 'unknown', false, words?.title),
    ...(state === null ? {} : { tileState: { kind: 'alarm', state: ALARM_TILE_STATE[state] } }),
    rows: [
      row(
        'alarm',
        state === 'triggered'
          ? 'shield-alert'
          : state === 'disarmed'
            ? 'shield-off'
            : 'shield-check',
        joinText([words?.title ?? NOT_REPORTED_PHRASE, since]),
        // Unknown (`null`) is treated as "a code is needed": a hero action carries no secret.
        alarmControls(state, modes, slice?.codeRequired !== false),
      ),
    ],
    ...(since === null || words === null
      ? {}
      : { facts: [fact('since', 'clock', since, state === 'triggered' ? 'danger' : 'muted')] }),
    ...(words === null
      ? {}
      : {
          tiles: {
            left: [
              {
                id: 'mode',
                label: heroPhrase('access.alarm.tiles.left.label.else', 'Mode'),
                value: words.title,
              },
            ],
            ...(since === null
              ? {}
              : {
                  right: [
                    {
                      id: 'since',
                      label: heroPhrase('access.alarm.tiles.right.label.else', 'Since'),
                      value: since,
                    },
                  ],
                }),
          },
        }),
  }
})

// ── automation-control ─────────────────────────────────────────────────────

const automationContribution = contribution(
  'automation-control',
  AutomationControlStatusSchema,
  (slice, ctx) => {
    const failed = slice?.lastError != null
    const state: HeroState =
      slice === undefined
        ? 'unknown'
        : failed
          ? 'alert'
          : slice.isRunning
            ? 'running'
            : slice.enabled
              ? 'on'
              : 'off'
    const title =
      slice === undefined
        ? undefined
        : failed
          ? heroPhrase('access.automation.title.failed', 'Failed')
          : slice.isRunning
            ? heroPhrase('access.automation.title.isRunning', 'Running')
            : slice.enabled
              ? heroPhrase('access.automation.title.enabled', 'Enabled')
              : heroPhrase('access.automation.title.else', 'Disabled')
    const last = slice === undefined ? null : elapsedText(slice.lastTriggeredAt, ctx.now)
    const run = action(
      'automation.run',
      heroPhrase('access.automation.run', 'Run now'),
      'play',
      'automation-control',
      'trigger',
      {},
      'primary',
    )
    const toggle: Draft<HeroControl> = {
      kind: 'toggle',
      id: 'automation.enabled',
      label: heroPhrase('access.automation.toggle.label', 'Enabled'),
      on: slice?.enabled ?? null,
      turnOn: action(
        'automation.enable',
        heroPhrase('access.automation.toggle.turnOn', 'Enable'),
        'play',
        'automation-control',
        'enable',
      ),
      turnOff: action(
        'automation.disable',
        heroPhrase('access.automation.toggle.turnOff', 'Disable'),
        'square',
        'automation-control',
        'disable',
      ),
    }
    return {
      reading: reading('automation-control', state, false, title),
      ...(slice === undefined
        ? {}
        : {
            tileState: {
              kind: 'action',
              state: failed ? 'failed' : slice.isRunning ? 'running' : 'ready',
            },
          }),
      rows: [
        row(
          'automation',
          'workflow',
          joinText([
            title ?? NOT_REPORTED_PHRASE,
            last === null
              ? null
              : heroPhrase('access.automation.rows.else', 'Ran {last}', { last: last }),
            slice?.lastError == null ? null : heroValue(slice.lastError),
          ]),
          [asAction(run), toggle],
        ),
      ],
      ...(last === null
        ? {}
        : { facts: [fact('last-run', 'clock', last, failed ? 'danger' : 'muted')] }),
    }
  },
)

// ── script-runner ──────────────────────────────────────────────────────────

const scriptContribution = contribution('script-runner', ScriptRunnerStatusSchema, (slice, ctx) => {
  const failed = slice?.lastRunSuccess === false
  const state: HeroState =
    slice === undefined ? 'unknown' : slice.isRunning ? 'running' : failed ? 'alert' : 'idle'
  const title =
    slice === undefined
      ? undefined
      : slice.isRunning
        ? heroPhrase('access.script.title.isRunning', 'Running')
        : failed
          ? heroPhrase('access.script.title.failed', 'Failed')
          : heroPhrase('access.script.title.else', 'Ready')
  const last = slice === undefined ? null : elapsedText(slice.lastRunAt, ctx.now)
  const control =
    slice?.isRunning === true
      ? action(
          'script.stop',
          heroPhrase('access.script.control.isRunning', 'Stop'),
          'square',
          'script-runner',
          'stop',
          {},
          'primary',
        )
      : action(
          'script.run',
          heroPhrase('access.script.control.else', 'Run'),
          'play',
          'script-runner',
          'run',
          {},
          'primary',
        )
  return {
    reading: reading('script-runner', state, false, title),
    ...(slice === undefined
      ? {}
      : {
          tileState: {
            kind: 'action',
            state: slice.isRunning ? 'running' : failed ? 'failed' : 'ready',
          },
        }),
    rows: [
      row(
        'script',
        'scroll-text',
        joinText([
          title ?? NOT_REPORTED_PHRASE,
          last === null
            ? null
            : heroPhrase('access.script.rows.else', 'Ran {last}', { last: last }),
          slice?.lastError == null ? null : heroValue(slice.lastError),
        ]),
        [asAction(control)],
      ),
    ],
    ...(last === null
      ? {}
      : { facts: [fact('last-run', 'clock', last, failed ? 'danger' : 'muted')] }),
  }
})

// ── do-not-disturb ─────────────────────────────────────────────────────────

const doNotDisturbContribution = contribution(
  'do-not-disturb',
  DoNotDisturbStatusSchema,
  (slice) => {
    const on = slice?.enabled ?? null
    return {
      rows: [
        row(
          'do-not-disturb',
          'bell-off',
          on === null
            ? NOT_REPORTED_PHRASE
            : on
              ? heroPhrase('access.doNotDisturb.rows.on', 'Do not disturb on')
              : heroPhrase('access.doNotDisturb.rows.else', 'Do not disturb off'),
          [
            {
              kind: 'toggle',
              id: 'do-not-disturb.toggle',
              label: heroPhrase('access.doNotDisturb.rows.label', 'Do not disturb'),
              on,
              turnOn: action(
                'do-not-disturb.on',
                heroPhrase('access.doNotDisturb.rows.turnOn', 'Turn on'),
                'bell-off',
                'do-not-disturb',
                'setEnabled',
                { enabled: true },
              ),
              turnOff: action(
                'do-not-disturb.off',
                heroPhrase('access.doNotDisturb.rows.turnOff', 'Turn off'),
                'bell',
                'do-not-disturb',
                'setEnabled',
                { enabled: false },
              ),
            },
          ],
        ),
      ],
    }
  },
)

export const ACCESS_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  'lock-control': lockContribution,
  'alarm-panel': alarmContribution,
  'automation-control': automationContribution,
  'script-runner': scriptContribution,
  'do-not-disturb': doNotDisturbContribution,
}
