import * as develop from '@dominevo/develop'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apiCall } from '../mcp/api-tools.js'
import { adoptCameras } from '../mcp/configure-camera-adopt.js'
import { configureCameraProbe } from '../mcp/configure-camera-probe.js'
import { runGatedAdmin } from '../mcp/configure-support.js'
import type { McpContext } from '../mcp/context.js'
import { opsUpdateApply } from '../mcp/ops-update-apply.js'
import { supportBenchmarkRun } from '../mcp/support-benchmark.js'
import { defaultSupportDeps } from '../mcp/support-deps.js'
import { supportDraftIssue, supportDraftPr } from '../mcp/support-draft.js'
import { supportNodeBenchmarkStart } from '../mcp/support-node-benchmark.js'
import { gatedHub, signedInAs } from './configure-fixtures.js'

vi.mock('@dominevo/develop', async (original) => ({
  ...(await original<typeof develop>()),
  runGated: vi.fn(async () => ({ status: 'refused', reason: 'observed' })),
}))

const CALLER = 'https://hub.example.test anna'

const DRAFT = { kind: 'other', title: 't', summary: 's' } as const

const ENTRIES: ReadonlyArray<readonly [string, (ctx: McpContext) => Promise<unknown>]> = [
  [
    'api_call',
    (ctx) =>
      apiCall(ctx, { path: 'tags.setStyle', input: { name: 'a', style: 'bold', order: 1 } }, 't'),
  ],
  ['camera adoption', (ctx) => adoptCameras(ctx, { candidateIds: [] }, 't')],
  [
    'manual camera probe',
    (ctx) =>
      configureCameraProbe(ctx, { manual: { addonId: 'a' }, secretDrops: [{ dropId: 'd' }] }, 't'),
  ],
  ['the administrator helper', (ctx) => runGatedAdmin(ctx, () => SPEC, {}, 't')],
  ['update apply', (ctx) => opsUpdateApply(ctx, {}, 't')],
  [
    'benchmark run',
    (ctx) => supportBenchmarkRun(ctx, defaultSupportDeps, { nodeId: 'a', deviceKey: 'cpu' }, 't'),
  ],
  ['node benchmark', (ctx) => supportNodeBenchmarkStart(ctx, { nodeId: 'a' }, 't')],
  ['issue draft', (ctx) => supportDraftIssue(ctx, defaultSupportDeps, DRAFT, 't')],
  ['pull request draft', (ctx) => supportDraftPr(ctx, DRAFT, 't')],
]

const SPEC: develop.GatedToolSpec<object> = {
  tool: 'demo',
  dryRun: async () => ({ confirmable: false, describe: {} }),
  execute: async () => null,
}

describe('who a confirmation belongs to', () => {
  beforeEach(() => vi.mocked(develop.runGated).mockClear())

  it.each(ENTRIES)('%s passes the hub and the login to the gate', async (_name, call) => {
    await call(await signedInAs(gatedHub({}).ctx, { username: 'anna' }))
    const args = vi.mocked(develop.runGated).mock.calls[0]
    expect(args?.[4]).toBe(CALLER)
  })
})
