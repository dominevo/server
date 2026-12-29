import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DraftSiteSchema, type DraftSite } from '../../draft-types.js'
import { runAutomationDraft } from '../automation-stages.js'
import {
  MAX_STAGE_REPAIRS,
  STAGE_SAMPLING,
  type StageGenerate,
  type StageGenerateRequest,
} from '../stage-runner.js'
import { SHORTLIST_MAX, shortlistDevices } from '../slot-kit.js'

const SITE: DraftSite = DraftSiteSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../../../../../scripts/eval/entity-draft/fixtures/site.json', import.meta.url),
      'utf8',
    ),
  ),
)

interface Scripted {
  readonly generate: StageGenerate
  readonly requests: StageGenerateRequest[]
}

/** A model that answers from a queue, one reply per call, and records every request. */
function scripted(replies: readonly (object | string)[]): Scripted {
  const requests: StageGenerateRequest[] = []
  let next = 0
  const generate: StageGenerate = async (request) => {
    requests.push(request)
    const reply = replies[next]
    next += 1
    if (reply === undefined) return { ok: false, message: 'script exhausted' }
    return { ok: true, text: typeof reply === 'string' ? reply : JSON.stringify(reply) }
  }
  return { generate, requests }
}

const DOORBELL = 'Quando suona il campanello accendi la luce della veranda'
const INTENT = { triggerFamily: 'device-event', conditionFamily: 'none' }
const DEVICES = { triggerDeviceId: 21, targetDeviceIds: [17], targetDomain: null }
const TRIGGER = { category: 'doorbell.onPressed' }
const ACTIONS = { steps: [{ kind: 'command', actionId: 'switch.on', deviceIds: [17] }] }
const EXPECTED = {
  when: { kind: 'device-event', category: 'doorbell.onPressed', deviceId: 21 },
  actions: [{ kind: 'command', actionId: 'switch.on', target: { kind: 'devices', ids: [17] } }],
}

describe('staged automation draft', () => {
  it('fills every stage once and returns a valid draft with a trace', async () => {
    const model = scripted([INTENT, DEVICES, TRIGGER, ACTIONS])
    const result = await runAutomationDraft({
      site: SITE,
      description: DOORBELL,
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    expect(result.issues).toEqual([])
    expect(result.draft).toMatchObject(EXPECTED)
    expect(result.steps.map((s) => [s.stage, s.attempt, s.outcome])).toEqual([
      ['intent', 0, 'accepted'],
      ['devices', 0, 'accepted'],
      ['trigger', 0, 'accepted'],
      ['actions', 0, 'accepted'],
    ])
  })

  it('"for five minutes" is the turn-off option of the turn-on, and of no other action', async () => {
    const step = { ...ACTIONS.steps[0], offAfterSeconds: 300 }
    const model = scripted([
      INTENT,
      DEVICES,
      TRIGGER,
      { steps: [{ ...step, actionId: 'switch.off' }] },
      { steps: [step] },
    ])
    const result = await runAutomationDraft({
      site: SITE,
      description: `${DOORBELL} per cinque minuti`,
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    expect(result.draft).toMatchObject({
      actions: [{ actionId: 'switch.on', onFor: { seconds: 300 } }],
    })
    expect(result.steps.at(-1)).toMatchObject({ stage: 'actions', attempt: 1 })
  })

  it('asks every stage with no reasoning, near-greedy sampling and a small budget', async () => {
    const model = scripted([INTENT, DEVICES, TRIGGER, ACTIONS])
    await runAutomationDraft({ site: SITE, description: DOORBELL, generate: model.generate })
    expect(model.requests).toHaveLength(4)
    for (const request of model.requests) {
      expect(request.reasoningEffort).toBe('off')
      expect(request.temperature).toBeLessThanOrEqual(0.2)
      expect(request.maxTokens).toBeLessThanOrEqual(512)
      expect(request.jsonSchema).toMatchObject({ type: 'object' })
    }
    expect(STAGE_SAMPLING.reasoningEffort).toBe('off')
  })

  it('repairs ONE stage that answered outside the offered list, naming the reason', async () => {
    const model = scripted([INTENT, DEVICES, { category: 'doorbell.onRang' }, TRIGGER, ACTIONS])
    const result = await runAutomationDraft({
      site: SITE,
      description: DOORBELL,
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    const trigger = result.steps.filter((s) => s.stage === 'trigger')
    expect(trigger.map((s) => s.outcome)).toEqual(['rejected', 'repaired'])
    expect(trigger[0]?.issues.join(' ')).toContain('"category" must be one of')
    expect(model.requests[3]?.prompt).toContain('The JSON was refused')
    expect(model.requests[3]?.prompt).toContain('"category" must be one of')
    expect(model.requests).toHaveLength(5)
  })

  it('gives up on a stage that never repairs: no draft, the stage named in the issues', async () => {
    const bad = { category: 'nonsense' }
    const model = scripted([INTENT, DEVICES, bad, bad, bad, ACTIONS])
    const result = await runAutomationDraft({
      site: SITE,
      description: DOORBELL,
      generate: model.generate,
    })
    expect(result.valid).toBe(false)
    expect(result.draft).toBeNull()
    expect(result.issues[0]).toMatch(/^trigger: /)
    expect(result.steps.filter((s) => s.stage === 'trigger')).toHaveLength(MAX_STAGE_REPAIRS + 1)
    expect(model.requests).toHaveLength(2 + MAX_STAGE_REPAIRS + 1)
  })

  it('treats an unparsable reply and a failed call as a refusal of that stage', async () => {
    const model = scripted(['not json at all', INTENT, DEVICES, TRIGGER, ACTIONS])
    const result = await runAutomationDraft({
      site: SITE,
      description: DOORBELL,
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    expect(result.steps[0]).toMatchObject({ stage: 'intent', outcome: 'rejected' })
    expect(result.steps[1]).toMatchObject({ stage: 'intent', outcome: 'repaired' })
  })

  it('assembles a condition and a time trigger in code', async () => {
    const model = scripted([
      { triggerFamily: 'schedule', conditionFamily: 'time-window' },
      { targetDeviceIds: [], targetDomain: 'cover' },
      { at: 'clock', hh: 22, mm: 30 },
      { preset: 'night' },
      { steps: [{ kind: 'command', actionId: 'cover.close' }] },
    ])
    const result = await runAutomationDraft({
      site: SITE,
      description: 'Alle 22:30 di notte chiudi tutte le tapparelle',
      generate: model.generate,
    })
    expect(result.issues).toEqual([])
    expect(result.draft).toMatchObject({
      when: {
        kind: 'all',
        children: [
          { kind: 'schedule', at: { kind: 'clock', hh: 22, mm: 30 } },
          { kind: 'time-is', preset: 'night' },
        ],
      },
      actions: [
        {
          kind: 'command',
          actionId: 'cover.close',
          target: { kind: 'domain', deviceType: 'cover' },
        },
      ],
    })
  })

  it('on a validator refusal re-asks only the blamed stage, then accepts the repair', async () => {
    // A sun-based window on a site without a location is refused by the validator AFTER assembly.
    const noLocation: DraftSite = { ...SITE, location: null }
    const model = scripted([
      { triggerFamily: 'schedule', conditionFamily: 'time-window' },
      { targetDeviceIds: [17], targetDomain: null },
      { at: 'clock', hh: 20, mm: 0 },
      { preset: 'night' },
      { steps: [{ kind: 'command', actionId: 'switch.on', deviceIds: [17] }] },
      { preset: null, fromHh: 19, fromMm: 0, toHh: 6, toMm: 0 },
    ])
    const result = await runAutomationDraft({
      site: noLocation,
      description: 'Alle 20 di notte accendi la luce della veranda',
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    expect(result.steps.map((s) => s.stage)).toEqual([
      'intent',
      'devices',
      'trigger',
      'condition',
      'actions',
      'condition',
    ])
    expect(result.steps[5]).toMatchObject({ attempt: 1, outcome: 'repaired' })
    expect(model.requests[5]?.prompt).toContain('The JSON was refused')
    expect(model.requests[5]?.prompt).toContain('needs the site location')
  })

  it('keeps the entity and its issues when the repair rounds run out', async () => {
    const noLocation: DraftSite = { ...SITE, location: null }
    const night = { preset: 'night' }
    const model = scripted([
      { triggerFamily: 'schedule', conditionFamily: 'time-window' },
      { targetDeviceIds: [17], targetDomain: null },
      { at: 'clock', hh: 20, mm: 0 },
      night,
      { steps: [{ kind: 'command', actionId: 'switch.on', deviceIds: [17] }] },
      night,
      night,
    ])
    const result = await runAutomationDraft({
      site: noLocation,
      description: 'Alle 20 di notte accendi la luce della veranda',
      generate: model.generate,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.join(' ')).toContain('needs the site location')
    expect(result.draft).not.toBeNull()
    expect(model.requests).toHaveLength(5 + MAX_STAGE_REPAIRS)
  })
})

describe('shortlistDevices', () => {
  it('is deterministic and bounded', () => {
    const a = shortlistDevices(SITE, DOORBELL)
    const b = shortlistDevices(SITE, DOORBELL)
    expect(a.map((d) => d.id)).toEqual(b.map((d) => d.id))
    expect(a.length).toBeLessThanOrEqual(SHORTLIST_MAX)
    expect(a.map((d) => d.id)).toEqual(expect.arrayContaining([21, 17]))
  })

  it('never offers more than the cap, however large the site', () => {
    const [first] = SITE.devices
    if (first === undefined) throw new Error('fixture has no device')
    const many: DraftSite = {
      ...SITE,
      devices: Array.from({ length: 80 }, (_, i) => ({
        ...first,
        id: 1000 + i,
        stableId: `s${i}`,
        name: `Luce ${i}`,
      })),
    }
    expect(shortlistDevices(many, 'accendi la luce').length).toBe(SHORTLIST_MAX)
  })

  it('pads a description that names nothing, in id order', () => {
    const list = shortlistDevices(SITE, 'zzzz qqqq')
    expect(list.length).toBeGreaterThanOrEqual(6)
    expect(list.slice(0, 6).map((d) => d.id)).toEqual([1, 2, 3, 4, 5, 6])
  })
})
