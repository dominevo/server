import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearFrameworkStore,
  installFrameworkCatalog,
  type DevicePrincipal,
  type DeviceTransition,
  type TransitionActor,
} from '@dominevo/types'
import {
  actionNamesFromList,
  blockActorsFrom,
  actuationActorLabel,
  actuationFieldLabel,
  actuationDayLabel,
  actuationRow,
  actuationUsers,
  filterActuationsByUser,
  actuationTime,
  actuationExactTime,
  actuationSection,
  mergeActuationPages,
  type ActuationNameBook,
  type ActuationPhrases,
} from '../actuation-model'

const NOW = Date.UTC(2026, 9, 9, 9, 31)

/** The cap vocabulary's Italian is catalog data (D1112): install the shipped files, as the host does. */
function installItalianVocabulary(): void {
  for (const ns of ['caps', 'vocab']) {
    // Specs run with the package directory as the working directory.
    const file = path.resolve(process.cwd(), '../types/i18n', ns, 'it.json')
    installFrameworkCatalog(ns, 'it', JSON.parse(readFileSync(file, 'utf8')))
  }
}

beforeEach(installItalianVocabulary)
afterEach(clearFrameworkStore)

const PHRASES: ActuationPhrases = {
  today: 'Today',
  yesterday: 'Yesterday',
  on: 'On',
  off: 'Off',
  unknown: '—',
  device: 'The device',
  user: 'User',
  automation: 'Automation',
  addon: 'Add-on',
  onBehalf: '{{addon}} · {{principal}}',
  viaAssistant: '{{name}}, through the assistant',
  scheduler: 'Schedule',
  composition: 'Composition',
  node: 'This node',
  ok: 'Done',
  deviceOutcome: 'By the device',
  failed: 'Failed',
  command: 'Command: {{method}}',
  trigger: 'Trigger: {{source}}',
  event: 'Event',
  eventRepeated: '{{event}} ×{{count}}',
  principalNamed: 'By {{name}} · {{method}}',
  principalUser: 'User {{userRef}} · {{method}}',
  unnamedUser: 'User {{userRef}}',
  principalMethod: {
    pin: 'PIN',
    rfid: 'Card',
    fingerprint: 'Fingerprint',
    'finger-vein': 'Finger vein',
    face: 'Face',
    biometric: 'Biometric',
    manual: 'Manual',
    remote: 'Remote',
    auto: 'Automatic',
    schedule: 'Schedule',
    unknown: 'Unknown method',
  },
}

const NO_NAMES: ActuationNameBook = {
  actionName: () => undefined,
  automationName: () => undefined,
  addonName: () => undefined,
  blockActor: () => undefined,
}

const user: TransitionActor = {
  kind: 'user',
  userId: 'u1',
  username: 'Ada',
  credential: 'session',
}

interface RowPatch extends Partial<DeviceTransition> {
  readonly id: string
  readonly at: number
}

function row(patch: RowPatch): DeviceTransition {
  return {
    deviceId: 201,
    capName: 'climate-control',
    field: 'target',
    from: 28,
    to: 22,
    outcome: 'ok',
    actor: user,
    ...patch,
  }
}

describe('actuation field labels and values', () => {
  it('uses the cap vocabulary for the field and the value, and the field name when none exists', () => {
    const target = actuationRow(row({ id: 'a', at: NOW - 3_600_000 }), NOW, 'en', PHRASES, NO_NAMES)
    expect(target.field).toBe('Set temperature')
    expect(target.change).toBe('28°C → 22°C')

    const mode = actuationRow(
      row({
        id: 'b',
        at: NOW,
        field: 'mode',
        from: 'auto',
        to: 'heat',
      }),
      NOW,
      'it',
      PHRASES,
      NO_NAMES,
    )
    expect(mode.field).toBe('Modalità')
    expect(mode.change).toBe('Automatico → Riscaldamento')

    const bare = actuationRow(
      row({
        id: 'c',
        at: NOW,
        capName: 'not-a-cap',
        field: 'customFlag',
        from: 'x',
        to: 'y',
      }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(bare.field).toBe('customFlag')
    expect(bare.change).toBe('x → y')
  })

  it('formats a boolean like the card (on/off) and an unknown side as not reported', () => {
    const power = actuationRow(
      row({
        id: 'p',
        at: NOW,
        capName: 'switch',
        field: 'on',
        from: true,
        to: false,
      }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(actuationFieldLabel('switch', 'on', 'en')).toBe('On')
    expect(power.change).toBe('On → Off')

    const unknown = actuationRow(
      row({ id: 'u', at: NOW, from: null, to: 22 }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(unknown.change).toBe('— → 22°C')
  })
})

describe('actuation actors and outcomes', () => {
  it('shows an addon by its display name, falling back to the id', () => {
    const book: ActuationNameBook = {
      ...NO_NAMES,
      addonName: (id) => (id === 'addon-export-alexa' ? 'Alexa export' : undefined),
    }
    const alexa: TransitionActor = {
      kind: 'addon',
      addonId: 'addon-export-alexa',
    }
    expect(actuationActorLabel(alexa, book, PHRASES)).toBe('Alexa export')
    expect(actuationActorLabel({ kind: 'addon', addonId: 'x-unknown' }, book, PHRASES)).toBe(
      'x-unknown',
    )
  })

  it('appends who an exporter acted for, the name when it has one', () => {
    const book: ActuationNameBook = {
      ...NO_NAMES,
      addonName: () => 'Alexa export',
    }
    const named: TransitionActor = {
      kind: 'addon',
      addonId: 'addon-export-alexa',
      onBehalf: {
        source: 'alexa',
        principalId: 'amzn1.X',
        principalName: 'Ada',
      },
    }
    expect(actuationActorLabel(named, book, PHRASES)).toBe('Alexa export · Ada')
    const anonymous: TransitionActor = {
      kind: 'addon',
      addonId: 'addon-export-alexa',
      onBehalf: { source: 'alexa', principalId: 'amzn1.X' },
    }
    expect(actuationActorLabel(anonymous, book, PHRASES)).toBe('Alexa export · amzn1.X')
  })

  it('names a user, an automation when the name is known, and the device itself', () => {
    expect(actuationActorLabel(user, NO_NAMES, PHRASES)).toBe('Ada')
    expect(actuationActorLabel({ ...user, via: 'assistant' }, NO_NAMES, PHRASES)).toBe(
      'Ada, through the assistant',
    )
    const named: ActuationNameBook = {
      actionName: (id) => (id === 'act-night' ? 'Good night' : undefined),
      automationName: () => undefined,
      addonName: () => undefined,
      blockActor: () => undefined,
    }
    expect(
      actuationActorLabel(
        {
          kind: 'action',
          addonId: 'core-blocks',
          actionId: 'act-night',
          runId: 'run-1',
          automationId: 'auto-1',
        },
        named,
        PHRASES,
      ),
    ).toBe('Good night')
    expect(
      actuationActorLabel(
        {
          kind: 'action',
          addonId: 'core-blocks',
          actionId: 'act-x',
          runId: 'run-2',
        },
        NO_NAMES,
        PHRASES,
      ),
    ).toBe('Automation')
    expect(actuationActorLabel({ kind: 'device' }, NO_NAMES, PHRASES)).toBe('The device')
  })

  it('names the day a row sits under, and keeps the absolute instant for the hover', () => {
    expect(actuationDayLabel(NOW - 30_000, NOW, 'en', PHRASES)).toBe('Today')
    expect(actuationDayLabel(NOW - 86_400_000, NOW, 'en', PHRASES)).toBe('Yesterday')
    const older = actuationDayLabel(NOW - 5 * 86_400_000, NOW, 'en', PHRASES)
    expect(older).not.toBe('Today')
    expect(older).not.toBe('Yesterday')
    const view = actuationRow(row({ id: 't', at: NOW - 5 * 60_000 }), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.dayLabel).toBe('Today')
    expect(view.dayKey).toBe(
      actuationRow(row({ id: 'u', at: NOW }), NOW, 'en', PHRASES, NO_NAMES).dayKey,
    )
    expect(view.absolute).toBe(new Date(NOW - 5 * 60_000).toLocaleString('en'))
  })

  it('keeps the outcome only inside the details', () => {
    const view = actuationRow(
      row({ id: 'f', at: NOW, outcome: 'failed' }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.details.outcome).toBe('Failed')
    expect(Object.keys(view)).not.toContain('outcomeLabel')
    expect(Object.keys(view)).not.toContain('relative')
  })
})

describe('actuation list state', () => {
  it('hides when the capability is absent, and never calls an unanswered read empty', () => {
    expect(actuationSection('absent', { status: 'ok', count: 0, nextCursor: null }).kind).toBe(
      'hidden',
    )
    expect(actuationSection('pending', null).kind).toBe('skeleton')
    expect(actuationSection('unknown', null).kind).toBe('unread')
    expect(actuationSection('present', { status: 'pending' }).kind).toBe('skeleton')
    expect(actuationSection('present', { status: 'error' }).kind).toBe('unread')
    expect(actuationSection('present', { status: 'ok', count: 0, nextCursor: null }).kind).toBe(
      'empty',
    )
    const list = actuationSection('present', {
      status: 'ok',
      count: 2,
      nextCursor: 'c2',
    })
    expect(list).toEqual({ kind: 'list', nextCursor: 'c2' })
  })

  it('pages newest first without mutating the pages it was given', () => {
    const older = row({ id: 'old', at: 1 })
    const newer = row({ id: 'new', at: 2 })
    const page = [older]
    const merged = mergeActuationPages([page, [newer, older]])
    expect(merged.map((r) => r.id)).toEqual(['new', 'old'])
    expect(page).toEqual([older])
  })

  it('reads action names only from entries that actually have them', () => {
    expect(actionNamesFromList(undefined).size).toBe(0)
    expect(
      actionNamesFromList([
        { id: 'a', name: 'Night' },
        { id: 1, name: 'no' },
      ]).get('a'),
    ).toBe('Night')
  })
})

describe('actuation clock and details', () => {
  const at = new Date(2026, 9, 9, 8, 5, 3, 42).getTime()
  const noon = new Date(2026, 9, 9, 12, 0, 0, 0).getTime()

  it('shows HH:MM:SS only: the day is the header above the row', () => {
    expect(actuationTime(at)).toBe('08:05:03')
  })

  it('keeps the milliseconds in the exact time', () => {
    expect(actuationExactTime(at, 'en').endsWith('08:05:03.042')).toBe(true)
  })

  it('carries capability, who, command and the row id into the details', () => {
    const view = actuationRow(
      row({
        id: '201:1:0',
        at,
        command: {
          commandId: 'c1',
          method: 'setTarget',
          args: { value: 22 },
          requestedAt: at,
        },
      }),
      noon,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.time).toBe('08:05:03')
    expect(view.details).toMatchObject({
      capability: 'climate-control',
      actorKind: 'User',
      actorName: 'Ada',
      command: 'setTarget({"value":22})',
      outcome: 'Done',
      rowId: '201:1:0',
    })
  })
})

describe('a core block as the actor', () => {
  const block: TransitionActor = {
    kind: 'addon',
    addonId: 'core-block-11b152f9-a3fe',
  }

  it('says Automation, never the raw runner id, while the block is unresolved', () => {
    expect(actuationActorLabel(block, NO_NAMES, PHRASES)).toBe('Automation')
  })

  it('names a block, and a linked trigger by the device that fires it, linked to its editor', () => {
    const actors = blockActorsFrom(
      [{ id: 'aaa', name: 'Night lights' }],
      [
        {
          blockId: '11b152f9-a3fe',
          name: 'stored name',
          enabled: true,
          updatedAt: 1,
          templateId: 'builtin:linked-trigger',
          values: {
            target: 7,
            action: { actionId: 'switch.on' },
            when: [
              {
                kind: 'device-becomes',
                deviceId: 42,
                cap: 'motion',
                fieldPath: 'detected',
                becomes: true,
              },
            ],
          },
        },
      ],
      (id) => (id === 42 ? 'Hall sensor' : undefined),
      PHRASES.trigger,
    )
    const book: ActuationNameBook = {
      ...NO_NAMES,
      blockActor: (id) => actors.get(id),
    }
    expect(actuationActorLabel(block, book, PHRASES)).toBe('Trigger: Hall sensor')
    expect(actuationActorLabel({ kind: 'addon', addonId: 'core-block-aaa' }, book, PHRASES)).toBe(
      'Night lights',
    )
    const view = actuationRow(row({ id: 'x', at: NOW, actor: block }), NOW, 'en', PHRASES, book)
    expect(view.actorHref).toContain('block=11b152f9-a3fe')
  })

  it('says what a row without a field did: the command and its outcome', () => {
    const view = actuationRow(
      row({
        id: 'c',
        at: NOW,
        capName: 'switch',
        field: '*',
        from: null,
        to: null,
        actor: block,
        command: {
          commandId: 'c',
          method: 'toggle',
          args: {},
          requestedAt: NOW,
        },
      }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.field).toBe('Command: Toggle')
    expect(view.result).toBe('Done')
    const unlabelled = actuationRow(
      row({
        id: 'd',
        at: NOW,
        capName: 'switch',
        field: '*',
        from: null,
        to: null,
        actor: block,
        command: {
          commandId: 'd',
          method: 'noSuchMethod',
          args: {},
          requestedAt: NOW,
        },
      }),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(unlabelled.field).toBe('Command: noSuchMethod')
    const timed = (method: string, args: Readonly<Record<string, unknown>>) =>
      actuationRow(
        row({
          id: 't',
          at: NOW,
          capName: 'timed-run',
          field: '*',
          from: null,
          to: null,
          actor: block,
          command: { commandId: 't', method, args, requestedAt: NOW },
        }),
        NOW,
        'en',
        PHRASES,
        NO_NAMES,
      ).field
    expect(timed('runFor', { duration: 5, unit: 'min' })).toBe('Command: Run for a time')
    expect(timed('turnOnFor', { seconds: 300 })).toBe('Command: Turn on for a time')
    const italian = actuationRow(
      row({
        id: 'e',
        at: NOW,
        capName: 'switch',
        field: '*',
        from: null,
        to: null,
        actor: block,
        command: {
          commandId: 'e',
          method: 'toggle',
          args: {},
          requestedAt: NOW,
        },
      }),
      NOW,
      'it',
      PHRASES,
      NO_NAMES,
    )
    expect(italian.field).toBe('Command: Commuta')
  })
})

describe('a fired event (a button press)', () => {
  const press = (count: number): DeviceTransition =>
    row({
      id: 'f:201:1:1:rotate_left',
      at: NOW - 60_000,
      capName: 'event-emitter',
      field: 'event',
      from: null,
      to: 'rotate_left',
      outcome: 'device',
      actor: { kind: 'device' },
      fire: { eventType: 'rotate_left', lastAt: NOW - 59_000, count },
    })

  it('reads as the event that fired, never as a change from unknown', () => {
    const view = actuationRow(press(1), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.field).toBe('Event')
    expect(view.change).toBe('rotate_left')
    expect(view.details.change).toBe('rotate_left')
    expect(view.actor).toBe('The device')
    expect(view.result).toBeNull()
  })

  it('says how many times a burst fired', () => {
    const view = actuationRow(press(12), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.change).toBe('rotate_left ×12')
    expect(view.details.change).toBe('rotate_left ×12')
  })

  it('names the part of the device that fired', () => {
    const base = press(2)
    const view = actuationRow(
      {
        ...base,
        fire: {
          eventType: 'single',
          sourceId: 'button_2',
          lastAt: base.at,
          count: 2,
        },
      },
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.change).toBe('button_2 · single ×2')
  })

  it('keeps from and to as the change of any other row', () => {
    const view = actuationRow(row({ id: 'a', at: NOW }), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.details.change).toBe('28°C → 22°C')
  })
})

describe('who operated a lock (the device principal)', () => {
  const fired = (principal?: DevicePrincipal): DeviceTransition =>
    row({
      id: 'f:9:1:1:lock-operation',
      at: NOW - 60_000,
      capName: 'event-emitter',
      field: 'event',
      from: null,
      to: 'lock-operation',
      outcome: 'device',
      actor: { kind: 'device' },
      fire: {
        eventType: 'lock-operation',
        lastAt: NOW - 60_000,
        count: 1,
        ...(principal === undefined ? {} : { principal }),
      },
    })
  const who = (over: Partial<DevicePrincipal>): DevicePrincipal => ({
    kind: 'lock-user',
    userRef: '3',
    name: 'Marco',
    method: 'pin',
    source: 'keypad',
    ...over,
  })

  it('names the user and the method', () => {
    const view = actuationRow(fired(who({})), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.actor).toBe('By Marco · PIN')
    expect(view.details.actorName).toBe('By Marco · PIN')
  })

  it('falls back to the slot when the name was not known', () => {
    const view = actuationRow(fired(who({ name: null })), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.actor).toBe('User 3 · PIN')
  })

  it('says only the method when there is neither a name nor a slot', () => {
    const view = actuationRow(
      fired(who({ name: null, userRef: null, method: 'manual' })),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.actor).toBe('Manual')
  })

  it('never prints undefined for a method a newer server sends', () => {
    // A boundary test: the wire may carry a value this client's enum lacks.
    const newer = JSON.parse('{"method":"palm"}') as Pick<DevicePrincipal, 'method'>
    const named = actuationRow(fired(who({ method: newer.method })), NOW, 'en', PHRASES, NO_NAMES)
    expect(named.actor).toBe('By Marco · Unknown method')
    const bare = actuationRow(
      fired(who({ name: null, userRef: null, method: newer.method })),
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(bare.actor).toBe('Unknown method')
  })

  it('reads a device actor that carries the principal the same way', () => {
    const base = fired()
    const view = actuationRow(
      {
        ...base,
        fire: undefined,
        actor: { kind: 'device', principal: who({}) },
      },
      NOW,
      'en',
      PHRASES,
      NO_NAMES,
    )
    expect(view.actor).toBe('By Marco · PIN')
  })

  it('renders a row written before the principal existed as it always did', () => {
    const view = actuationRow(fired(), NOW, 'en', PHRASES, NO_NAMES)
    expect(view.actor).toBe('The device')
  })

  it('names the user on a DERIVED lock-control row too (no fire, a device actor)', () => {
    const derived: DeviceTransition = row({
      id: 'd:9:1:lock-control:state',
      at: NOW - 30_000,
      capName: 'lock-control',
      field: 'state',
      from: 'locked',
      to: 'unlocked',
      outcome: 'device',
      actor: { kind: 'device', principal: who({ name: 'Marco' }) },
    })
    const view = actuationRow(derived, NOW, 'en', PHRASES, NO_NAMES)
    expect(view.actor).toBe('By Marco · PIN')
    expect(view.userName).toBe('Marco')
  })

  describe('the "by user" filter', () => {
    const rowsOf = (...principals: (DevicePrincipal | undefined)[]) =>
      principals.map((principal, i) =>
        actuationRow(
          row({
            id: `d:${i}`,
            at: NOW - i * 1000,
            capName: 'lock-control',
            field: 'state',
            from: 'locked',
            to: 'unlocked',
            outcome: 'device',
            actor: {
              kind: 'device',
              ...(principal === undefined ? {} : { principal }),
            },
          }),
          NOW,
          'en',
          PHRASES,
          NO_NAMES,
        ),
      )

    it('lists each user once, falls back to the slot, and skips rows naming no one', () => {
      const rows = rowsOf(who({}), who({ name: null, userRef: '8' }), who({}), undefined)
      expect(actuationUsers(rows)).toEqual([
        { key: 'Marco', label: 'Marco' },
        { key: '8', label: 'User 8' },
      ])
    })

    it('keeps only the chosen user rows; none chosen keeps all', () => {
      const rows = rowsOf(who({}), who({ name: 'Ada' }), undefined)
      expect(filterActuationsByUser(rows, 'Ada').map((r) => r.userName)).toEqual(['Ada'])
      expect(filterActuationsByUser(rows, null)).toHaveLength(3)
    })
  })
})
