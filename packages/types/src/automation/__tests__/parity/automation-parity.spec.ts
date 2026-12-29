// @vitest-environment node
/**
 * The previous generator (a copy: `previous-codegen.ts`) against `runAutomation`, over the same
 * scripted events and the same clock. Everything a block DOES is compared, in order and with its
 * time: every call to the hub with its input (the reported traces among them), every log line with
 * its fields, every subscription, every request to the network.
 *
 * It goes when the previous generator's text goes (D1305): delete this folder.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, type Plugin, transform } from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import { generateAutomationBlock } from '../../codegen.js'
import {
  type AutomationRecipe,
  AutomationActionSchema,
  AutomationRunModeSchema,
} from '../../recipe.js'
import { LEAF_DEVICE_ID_FIELD } from '../../when.js'
import { lanesOf, sameDeeds, sameLanes, withoutTimedOffReads } from './compare.js'
import { COVERAGE_RECIPES } from './coverage-recipes.js'
import { DISTURBANCES, type Disturbance } from './disturbances.js'
import { generateAutomationBlock as generatePreviousBlock } from './previous-codegen.js'
import { nodesOf, scenarioOf } from './scenario.js'
import { type BlockFn, type Deed, play, type Played } from './world.js'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const RUN_DIR = path.join(HERE, '..', '..', 'run')
const SEEDS = [1, 2, 3, 4]
const workDir = mkdtempSync(path.join(tmpdir(), 'dominevo-automation-parity-'))
const net: { connect: unknown } = createRequire(import.meta.url)('node:net')

afterAll(() => rmSync(workDir, { recursive: true, force: true }))

/** The recipes every other spec builds a block from, as they were collected on 2026-12-28:
 *  some are what the schema refuses on purpose (an unknown action id), so they are not read through it. */
const SPEC_RECIPES: readonly AutomationRecipe[] = JSON.parse(
  readFileSync(path.join(HERE, 'spec-recipes.json'), 'utf8'),
)
const RECIPES = [...COVERAGE_RECIPES, ...SPEC_RECIPES]

let files = 0
function written(source: string): string {
  files += 1
  const file = path.join(workDir, `m${files}.mjs`)
  writeFileSync(file, source)
  return pathToFileURL(file).href
}

/** The library the blocks import, bundled once; with a disturbance, one line of `run/` reads differently. */
async function library(disturbance?: Disturbance): Promise<string> {
  const plugins: Plugin[] = disturbance === undefined ? [] : [disturbing(disturbance)]
  const out = await build({
    entryPoints: [path.join(HERE, 'parity-shim.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    plugins,
  })
  return written(out.outputFiles[0]?.text ?? '')
}

function disturbing({ file, from, to }: Disturbance): Plugin {
  return {
    name: 'disturb',
    setup(b) {
      const target = path.join(RUN_DIR, file)
      b.onLoad({ filter: /[\\/]run[\\/][^\\/]+\.ts$/ }, (args) => {
        if (args.path !== target) return undefined
        const source = readFileSync(target, 'utf8')
        if (source.split(from).length !== 2) throw new Error(`"${from}" is not once in ${file}`)
        return { contents: source.replace(from, to), loader: 'ts' }
      })
    },
  }
}

/** The previous blocks dial through an import, which lands after as many turns of the event loop as
 *  the machine needs; here the same module is there in one microtask, however loaded the machine is. */
const NET_AT_ONCE = "Promise.resolve(process.getBuiltinModule('node:net'))"

async function load(source: string, libraryUrl: string): Promise<BlockFn> {
  const { code } = await transform(source, { loader: 'ts', format: 'esm' })
  const linked = code
    .replaceAll(/(['"])@dominevo\/types\1/g, JSON.stringify(libraryUrl))
    .replaceAll(/\bimport\((['"])node:net\1\)/g, NET_AT_ONCE)
  const url = written(linked)
  const mod: { default: BlockFn } = await import(/* @vite-ignore */ url)
  return mod.default
}

function playSeed(block: BlockFn, recipe: AutomationRecipe, seed: number): Promise<Played> {
  return play(block, scenarioOf(recipe, seed), net, {
    ledgerDownAtStart: seed % 4 === 0,
  })
}

/** A step's own code reads the same in both, and what a log calls is compared as text. */
const name = 'Parity'
const previous = library()
const current = library()

async function pairOf(recipe: AutomationRecipe): Promise<readonly [BlockFn, BlockFn]> {
  return [
    await load(generatePreviousBlock({ name, recipe }), await previous),
    await load(generateAutomationBlock({ name, recipe }), await current),
  ]
}

const reportsIn = (deeds: readonly Deed[]): number =>
  deeds.filter((d) => d.what === 'coreBlocks.reportAutomationRun').length

describe('what the recipes cover', () => {
  const nodes = RECIPES.flatMap(nodesOf)
  const kinds = new Set(nodes.map((n) => n['kind']))

  it('every leaf of the tree and every group', () => {
    const wanted = [...Object.keys(LEAF_DEVICE_ID_FIELD), 'all', 'any', 'not']
    expect(wanted.filter((kind) => !kinds.has(kind))).toEqual([])
  })

  it('every step kind', () => {
    const accepted = (kind: string): boolean => {
      const issues = AutomationActionSchema.safeParse({ kind }).error?.issues ?? []
      return !issues.some((i) => i.code === 'invalid_union' && i.path[0] === 'kind')
    }
    expect(accepted('no-such-step')).toBe(false)
    const used = new Set(RECIPES.flatMap((r) => nodesOf(r.actions)).map((n) => n['kind']))
    const steps = [
      'wait',
      'command',
      'code',
      'action',
      'notify',
      'probe',
      'http-request',
      'stop',
      'set',
      'wait-until',
      'choose',
      'parallel',
      'repeat',
    ]
    expect(steps.filter((kind) => !accepted(kind) || !used.has(kind))).toEqual([])
  })

  it('every run mode and every kind of loop', () => {
    const modes = AutomationRunModeSchema.options.map((o) => o.shape.mode.value)
    const usedModes = new Set(RECIPES.map((r) => r.runMode?.mode))
    expect(modes.filter((mode) => !usedModes.has(mode))).toEqual([])
    const loops = new Set(nodes.map((n) => n['by']))
    expect(['count', 'while', 'until', 'forEach'].filter((by) => !loops.has(by))).toEqual([])
  })
})

describe('the previous blocks and runAutomation do the same things', () => {
  const totals = { scenarios: 0, interleaved: 0, deeds: 0, reports: 0 }
  afterAll(() => {
    process.stdout.write(
      `parity: ${RECIPES.length} recipes, ${totals.scenarios} scenarios, ${totals.deeds} deeds, ${totals.reports} ledger reports; ${totals.interleaved} scenarios differ only in how a run and a trigger of the same instant interleave\n`,
    )
  })

  it.each(RECIPES.map((recipe, at) => [at, JSON.stringify(recipe).slice(0, 90), recipe] as const))(
    'recipe %i %s',
    async (_at, _text, recipe) => {
      const [before, after] = await pairOf(recipe)
      const holdsForArea = JSON.stringify(recipe).includes('"whenAreaEmpty":true')
      for (const seed of SEEDS) {
        const expected = await playSeed(before, recipe, seed)
        const actual = await playSeed(after, recipe, seed)
        const deeds = withoutTimedOffReads(actual.deeds)
        // a block that holds nothing until an area is empty asks nothing more than before
        if (!holdsForArea) expect(deeds).toHaveLength(actual.deeds.length)
        if (!sameDeeds(deeds, expected.deeds)) {
          totals.interleaved += 1
          expect(lanesOf(deeds)).toEqual(lanesOf(expected.deeds))
        }
        // what the call returns ends everything the call made
        expect(actual).toMatchObject({ timersLeft: 0, subscriptionsLeft: 0 })
        totals.scenarios += 1
        totals.deeds += expected.deeds.length
        totals.reports += reportsIn(expected.deeds)
      }
    },
    60_000,
  )
})

describe('the harness sees a disturbance', () => {
  /** What the previous block did, played once: every disturbance is held against the same record. */
  const records = new Map<string, Promise<readonly Deed[]>>()
  const recordOf = (
    recipe: AutomationRecipe,
    at: number,
    seed: number,
  ): Promise<readonly Deed[]> => {
    const key = `${at}/${seed}`
    const known = records.get(key)
    if (known !== undefined) return known
    const made = (async () => {
      const before = await load(generatePreviousBlock({ name, recipe }), await previous)
      return (await playSeed(before, recipe, seed)).deeds
    })()
    records.set(key, made)
    return made
  }

  it.each(DISTURBANCES.map((d) => [d.file, d.from, d] as const))(
    '%s: %s',
    async (_file, _from, disturbance) => {
      const disturbed = await library(disturbance)
      for (const [at, recipe] of COVERAGE_RECIPES.entries()) {
        const after = await load(generateAutomationBlock({ name, recipe }), disturbed)
        for (const seed of SEEDS) {
          const expected = await recordOf(recipe, at, seed)
          const actual = await playSeed(after, recipe, seed)
          if (!sameLanes(withoutTimedOffReads(actual.deeds), expected)) return
        }
      }
      expect.fail('no scenario noticed')
    },
    120_000,
  )
})
