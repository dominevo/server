/**
 * Routing spec for the `ai-actions` system-collection cap (#375, #747).
 *
 * Two addons own one action each (core-blocks: the automation draft;
 * pipeline-analytics: the notification-rule draft). `listActions` is an array
 * method and fans out across both; `runAction` is a single-object method, which
 * the collection router sends to ONE provider by the `addonId` of its input. The
 * call for the SECOND provider's action must reach it — never the first of the
 * fan-out, which has no such action and would refuse it.
 */
import type { AiActionDescriptor, AiActionResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { concatCollection } from '../../api/trpc/cap-mount-helpers.js'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

interface AiActionsTestProvider {
  listActions: (input: unknown) => Promise<readonly AiActionDescriptor[]>
  runAction: (input: { actionId: string }) => Promise<AiActionResult>
}

function descriptor(addonId: string, id: string): AiActionDescriptor {
  return {
    id,
    addonId,
    name: id,
    description: id,
    appliesTo: [],
    requires: { llm: 'text' },
    inputKind: 'description',
    output: { entityKind: 'automation', editorRoute: '/x' },
    availability: { state: 'available' },
  }
}

/** A provider that owns ONE action and refuses any other, like the real one. */
function owner(
  addonId: string,
  actionId: string,
): { provider: AiActionsTestProvider; ran: string[] } {
  const ran: string[] = []
  const provider: AiActionsTestProvider = {
    listActions: async () => [descriptor(addonId, actionId)],
    runAction: async (input) => {
      if (input.actionId !== actionId) {
        throw new Error(`ai-actions: no action "${input.actionId}" on this provider`)
      }
      ran.push(input.actionId)
      return { draft: { by: addonId }, valid: true, issues: [], steps: [] }
    },
  }
  return { provider, ran }
}

function makeSelector(): {
  select: (addonId?: string) => object | null
  first: ReturnType<typeof owner>
  second: ReturnType<typeof owner>
} {
  const first = owner('core-blocks', 'automation.draft')
  const second = owner('pipeline-analytics', 'notification-rule.draft')
  const byAddonId: Record<string, object> = {
    'core-blocks': first.provider,
    'pipeline-analytics': second.provider,
  }
  const providers: readonly AiActionsTestProvider[] = [first.provider, second.provider]
  const select = (addonId?: string): object | null => {
    if (addonId !== undefined) return byAddonId[addonId] ?? null
    return { ...providers[0], listActions: concatCollection(providers, 'listActions') }
  }
  return { select, first, second }
}

describe('ai-actions cap — runAction routing', () => {
  it("routes the SECOND provider's action to that provider, not the first of the fan-out", async () => {
    const { select, first, second } = makeSelector()
    const router = buildCapRouterForTest('ai-actions', (_ctx, addonId) => select(addonId))

    const outcome = await invokeProcedure(router, 'runAction', makeCtx('admin'), {
      addonId: 'pipeline-analytics',
      actionId: 'notification-rule.draft',
      input: { description: 'tell me about people' },
    })

    expect(outcome.ok).toBe(true)
    expect(second.ran).toEqual(['notification-rule.draft'])
    expect(first.ran).toEqual([])
  })

  it('a call that names no addonId is refused by the input schema, never sent to the first provider', async () => {
    const { select, second } = makeSelector()
    const router = buildCapRouterForTest('ai-actions', (_ctx, addonId) => select(addonId))

    const outcome = await invokeProcedure(router, 'runAction', makeCtx('admin'), {
      actionId: 'notification-rule.draft',
      input: { description: 'tell me about people' },
    })

    expect(outcome.ok).toBe(false)
    expect(second.ran).toEqual([])
  })

  it('listActions fans out across both providers', async () => {
    const { select } = makeSelector()
    const router = buildCapRouterForTest('ai-actions', (_ctx, addonId) => select(addonId))

    const outcome = await invokeProcedure(router, 'listActions', makeCtx('admin'), {})

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value).toHaveLength(2)
  })
})
