/**
 * The staged-draft benchmark, driven offline. The oracle answers each stage of a
 * notification rule from the case's expected summary, which proves the cases are
 * reachable through the real schema and the semantic compare accepts them; a
 * wrong oracle proves the compare discriminates. No model is called.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { diffDraft } from '../../packages/types/src/automation/draft/compare-draft.ts'
import { validateDraft } from '../../packages/types/src/automation/draft/validate-draft.ts'
import type { StageGenerate } from '../../packages/types/src/automation/draft/staged/stage-runner.ts'
import {
  type DraftCase,
  type DraftEvalContext,
  type NcExpect,
  loadCases,
  loadNcSite,
  loadSite,
  metricsOf,
  renderMarkdown,
  runDraftEval,
} from '../eval/ai-draft/lib.mts'

const site = loadSite()
const nc = loadNcSite(site)
const PropertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()) })

function ncOracle(cases: readonly DraftCase[], tweak?: (e: NcExpect) => NcExpect): StageGenerate {
  return async (request) => {
    const keys = Object.keys(PropertiesSchema.parse(request.jsonSchema).properties)
    const description = z.string().parse(request.prompt.match(/Request: (.*)/)?.[1])
    const found = cases.find((c) => c.description === description)
    if (found === undefined) return { ok: false, message: 'unknown case' }
    const raw = found.expected as NcExpect
    const e = tweak === undefined ? raw : tweak(raw)
    const w = e.window
    const reply = keys.includes('delivery')
      ? { delivery: e.delivery, name: e.name, priority: e.priority }
      : keys.includes('deviceIds')
        ? { deviceIds: e.deviceIds }
        : keys.includes('kinds')
          ? { kinds: e.kinds }
          : keys.includes('classes')
            ? { classes: e.classes, zones: e.zones }
            : keys.includes('targetIds')
              ? { targetIds: e.targetIds }
              : w === null
                ? { windowed: false }
                : { windowed: true, ...w }
    return { ok: true, text: JSON.stringify(reply) }
  }
}

const ncCases = loadCases(['nc-rule'])
const automationCases = loadCases(['automation'])

function context(generate: StageGenerate): DraftEvalContext {
  return { site, nc, generateFor: () => generate }
}

describe('the staged-draft cases', () => {
  it('carry at least 15 per kind, in Italian and English', () => {
    for (const cases of [ncCases, automationCases]) {
      expect(cases.length).toBeGreaterThanOrEqual(15)
      expect(new Set(cases.map((c) => c.lang))).toEqual(new Set(['it', 'en']))
    }
  })

  it('give every automation case an expected entity the real validator accepts', () => {
    for (const c of automationCases) {
      const verdict = validateDraft('automation', c.expected, site)
      expect(verdict.ok, `${c.id}: ${JSON.stringify(verdict)}`).toBe(true)
    }
  })
})

describe('runDraftEval', () => {
  it('scores a rule oracle valid first try and semantically equal on every NC case', async () => {
    const report = await runDraftEval('oracle', context(ncOracle(ncCases)), ncCases)
    const failed = report.results.filter((r) => !r.semanticEqual)
    expect(failed.map((r) => `${r.id}: ${r.issues[0] ?? 'not equal'}`)).toEqual([])
    expect(report.overall).toMatchObject({ validFirst: 1, validAfterRepair: 1, semanticEqual: 1 })
    expect(renderMarkdown(report)).toContain('| **all** | 16 | 100% | 100% | 100% |')
  })

  it('tells a valid-but-wrong draft from a right one (semantic equal is not validity)', async () => {
    const wrong = ncOracle(ncCases, (e) => ({ ...e, targetIds: ['mail:home'] }))
    const report = await runDraftEval('wrong-target', context(wrong), ncCases)
    expect(report.overall.validAfterRepair).toBe(1)
    expect(report.overall.semanticEqual).toBeLessThan(0.3)
  })

  it('names, for every miss, the field, the expected value and the produced one', async () => {
    const wrong = ncOracle(ncCases.slice(0, 1), (e) => ({ ...e, targetIds: ['mail:home'] }))
    const report = await runDraftEval('wrong-target', context(wrong), ncCases.slice(0, 1))
    expect(report.results[0]?.misses).toEqual([
      { field: 'targets', expected: '["push:phone"]', actual: '["mail:home"]' },
    ])
    expect(renderMarkdown(report)).toContain(
      '`targets`: expected ["push:phone"] / got ["mail:home"]',
    )
    expect(renderMarkdown(report)).toContain('## Misses by field')
  })

  it('does not count a priority the description never stated as a miss', async () => {
    const other = ncOracle(ncCases.slice(0, 1), (e) => ({
      ...e,
      priority: e.priority === 5 ? 1 : 5,
    }))
    const report = await runDraftEval('priority', context(other), ncCases.slice(0, 1))
    expect(report.results[0]?.misses).toEqual([])
  })

  it('reports an automation draft field by field, with a stray leading wait', () => {
    const expected = {
      when: { kind: 'manual' },
      actions: [{ kind: 'command', actionId: 'switch.on', target: { kind: 'devices', ids: [17] } }],
    }
    const actual = {
      when: { kind: 'manual' },
      actions: [{ kind: 'wait', seconds: 1 }, expected.actions[0]],
    }
    const fields = diffDraft('automation', actual, expected).map((d) => d.path)
    expect(fields).toEqual(
      expect.arrayContaining(['actions[0].kind', 'actions[0].seconds', 'actions[1]']),
    )
  })

  it('counts a model that never answers as invalid, not as a crash', async () => {
    const dead: StageGenerate = async () => ({ ok: false, message: 'offline' })
    const report = await runDraftEval('dead', context(dead), ncCases.slice(0, 3))
    expect(metricsOf(report.results)).toMatchObject({
      validFirst: 0,
      validAfterRepair: 0,
      semanticEqual: 0,
    })
  })

  it('counts empty (token-limit) replies apart from wrong answers', async () => {
    const empty: StageGenerate = async () => ({ ok: true, text: '', truncated: true })
    const report = await runDraftEval('empty', context(empty), ncCases.slice(0, 2))
    expect(report.overall.emptyReplies).toBeGreaterThan(0)
    expect(report.results[0]?.issues.join(' ')).toContain('cut off at the token limit')
    expect(renderMarkdown(report)).toContain('empty replies')
  })
})
