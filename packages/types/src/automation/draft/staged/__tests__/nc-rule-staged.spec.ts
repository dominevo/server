import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DraftSiteSchema } from '../../draft-types.js'
import { aiActionAvailability } from '../ai-availability.js'
import { runNcRuleDraft, type NcRuleSite } from '../nc-rule-stages.js'
import type { StageGenerate, StageGenerateRequest } from '../stage-runner.js'

const INPUT: NcRuleSite = {
  site: DraftSiteSchema.parse(
    JSON.parse(
      readFileSync(
        new URL(
          '../../../../../../../scripts/eval/entity-draft/fixtures/site.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  ),
  targets: [
    { id: 'push:phone', name: 'Phone' },
    { id: 'mail:home', name: 'Email' },
  ],
}

function scripted(replies: readonly (object | string)[]): {
  generate: StageGenerate
  requests: StageGenerateRequest[]
} {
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

const DESCRIPTION =
  'Avvisami sul telefono quando una persona entra nel giardino della telecamera veranda'
const DELIVERY = { delivery: 'immediate', name: 'Persona in giardino', priority: 4 }
const DEVICES = { deviceIds: [20] }
const SUBJECTS = { classes: ['person'], zones: ['Giardino'] }
const TARGETS = { targetIds: ['push:phone'] }
const NO_WINDOW = { windowed: false }

describe('staged notification rule draft', () => {
  it('fills the stages and returns a rule the real schema accepts', async () => {
    const model = scripted([DELIVERY, DEVICES, SUBJECTS, TARGETS, NO_WINDOW])
    const result = await runNcRuleDraft({
      input: INPUT,
      description: DESCRIPTION,
      generate: model.generate,
    })
    expect(result.issues).toEqual([])
    expect(result.valid).toBe(true)
    expect(result.draft).toMatchObject({
      name: 'Persona in giardino',
      delivery: 'immediate',
      priority: 4,
      conditions: { devices: [20], classes: ['person'], zones: { ids: ['Giardino'] } },
      targets: [{ targetId: 'push:phone' }],
    })
    for (const r of model.requests) {
      expect(r.reasoningEffort).toBe('off')
      expect(r.temperature).toBeLessThanOrEqual(0.2)
    }
  })

  it('refuses a zone the picked camera does not have, and repairs that stage', async () => {
    const model = scripted([
      DELIVERY,
      DEVICES,
      { classes: ['person'], zones: ['Vialetto'] },
      SUBJECTS,
      TARGETS,
      NO_WINDOW,
    ])
    const result = await runNcRuleDraft({
      input: INPUT,
      description: DESCRIPTION,
      generate: model.generate,
    })
    expect(result.valid).toBe(true)
    const subjects = result.steps.filter((s) => s.stage === 'subjects')
    expect(subjects.map((s) => s.outcome)).toEqual(['rejected', 'repaired'])
    expect(subjects[0]?.issues.join(' ')).toContain('"zones" must be chosen from')
  })

  it('builds a system-event rule with its scope inside systemEvent and a weekly window', async () => {
    const model = scripted([
      { delivery: 'system-event', name: 'Camera offline', priority: 3 },
      { deviceIds: [20] },
      { kinds: ['device-offline'] },
      { targetIds: ['mail:home'] },
      { windowed: true, days: [1, 2, 3, 4, 5], startHh: 22, startMm: 0, endHh: 6, endMm: 0 },
    ])
    const result = await runNcRuleDraft({
      input: INPUT,
      description:
        'Mandami una mail se la telecamera veranda va offline di notte nei giorni feriali',
      generate: model.generate,
    })
    expect(result.issues).toEqual([])
    expect(result.draft).toMatchObject({
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['device-offline'], deviceIds: [20] } },
      schedule: { windows: [{ days: [1, 2, 3, 4, 5], startMinute: 1320, endMinute: 360 }] },
    })
  })

  it('offers no legacy system-event kind, which matches nothing and so can never fire', async () => {
    const model = scripted([
      { delivery: 'system-event', name: 'Offline', priority: 3 },
      { deviceIds: [20] },
      { kinds: ['camera-offline'] },
      { kinds: ['camera-offline'] },
      { kinds: ['camera-offline'] },
    ])
    const result = await runNcRuleDraft({
      input: INPUT,
      description: 'Mandami una mail se la telecamera veranda va offline',
      generate: model.generate,
    })
    const kindsRequest = model.requests.find((r) => r.prompt.includes('kinds:'))
    expect(kindsRequest?.prompt).toContain('device-offline')
    expect(kindsRequest?.prompt).not.toContain('camera-offline')
    expect(result.valid).toBe(false)
  })

  it('a stage that never repairs yields no draft and the stage in the issue', async () => {
    const bad = { targetIds: ['nope'] }
    const model = scripted([DELIVERY, DEVICES, SUBJECTS, bad, bad, bad])
    const result = await runNcRuleDraft({
      input: INPUT,
      description: DESCRIPTION,
      generate: model.generate,
    })
    expect(result.valid).toBe(false)
    expect(result.draft).toBeNull()
    expect(result.issues[0]).toMatch(/^targets: /)
  })
})

describe('aiActionAvailability', () => {
  const usable = { enabled: true, hasModel: true, supportsVision: false }

  it('an unanswered query is unknown, never unavailable', () => {
    expect(aiActionAvailability(undefined, 'text')).toEqual({ state: 'unknown' })
  })

  it('an ANSWERED empty list is the only "no profile"', () => {
    expect(aiActionAvailability([], 'text')).toEqual({
      state: 'unavailable',
      reason: 'no-llm-profile',
    })
  })

  it('profiles that cannot serve say why', () => {
    expect(aiActionAvailability([{ ...usable, enabled: false }], 'text')).toEqual({
      state: 'unavailable',
      reason: 'no-usable-profile',
    })
    expect(aiActionAvailability([usable], 'vision')).toEqual({
      state: 'unavailable',
      reason: 'no-vision-profile',
    })
  })

  it('a usable profile makes it available', () => {
    expect(aiActionAvailability([usable], 'text')).toEqual({ state: 'available' })
    expect(aiActionAvailability([{ ...usable, supportsVision: true }], 'vision')).toEqual({
      state: 'available',
    })
  })
})
