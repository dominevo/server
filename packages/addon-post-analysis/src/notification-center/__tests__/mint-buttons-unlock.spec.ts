/**
 * The resolve loop of `mintButtons` with a confirm button between two plain
 * ones: drafts stay one per button (the unlock token lives apart), so every
 * URL lands on its own button, and the unlock grant is background-only.
 */

import { NcRuleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcActionGrant } from '../action-token.js'
import { mintButtons, type MintButtonsHost } from '../mint-buttons.js'

const rule = NcRuleSchema.parse({
  id: 'r1',
  name: 'Gate',
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['addon-event'] } },
  targets: [{ targetId: 't1' }],
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
  actions: {
    buttons: [
      { id: 'first', label: 'First', actionId: 'act' },
      { id: 'gate', label: 'Open gate', actionId: 'act', confirm: true },
      { id: 'last', label: 'Last', actionId: 'act' },
    ],
  },
})

describe('mintButtons with a confirm button between two plain ones', () => {
  it('keeps every URL on its own button and mints a background-only unlock grant', async () => {
    const puts: NcActionGrant[] = []
    const host: MintButtonsHost = {
      rules: { get: () => rule },
      actionRunner: {},
      actionCatalog: { knownIds: () => new Set(['act']) },
      actionTokens: { put: (g: NcActionGrant) => puts.push(g) },
      deps: {
        dispatcher: {},
        mintActionUrl: ({ id }) => Promise.resolve(`url://${id}`),
      },
      logger: makeSilentLogger(),
      now: () => 1_000,
      alarmPanel: null,
      addonEventKinds: { get: () => undefined },
      actionStepsOf: () => undefined,
      texts: { text: () => 'x' },
      snoozeButtonLabel: () => 'x',
    }
    const out = await mintButtons(host, {
      ruleId: 'r1',
      ruleName: 'Gate',
      deviceId: 7,
      targetId: 't1',
    })
    expect(out.map((b) => b.id)).toEqual(['first', 'gate', 'last'])
    const idOf = (url: string | undefined): string => (url ?? '').replace('url://', '')
    const grantFor = (url: string | undefined): NcActionGrant | undefined =>
      puts.find((g) => g.id === idOf(url))
    for (const b of out) {
      const g = grantFor(b.url)
      expect(g?.kind === 'run-action' ? g.actionId : undefined).toBe(b.id)
    }
    const gate = out[1]
    expect(gate?.unlock).toBeDefined()
    const direct = grantFor(gate?.unlock?.url)
    expect(direct).toMatchObject({
      kind: 'run-action',
      actionId: 'gate',
      backgroundOnly: true,
    })
    expect(direct).not.toHaveProperty('confirm')
    expect(grantFor(gate?.url)).toMatchObject({ confirm: true })
    expect(out[0]?.unlock).toBeUndefined()
    expect(out[2]?.unlock).toBeUndefined()
    expect(new Set(puts.map((g) => g.id)).size).toBe(4)
  })
})
