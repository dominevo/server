/**
 * The API explorer prefill audit: EVERY capability method the catalogue serves
 * gets an editor input that is not `null`, and that input is accepted by the
 * method's own Zod input parser. The schema is built exactly the way the hub's
 * `apiCatalog.inputSchema` builds it (`z.toJSONSchema`, `io: 'input'`).
 *
 * Core (non-cap) routers are not walked here: they need the hub's services.
 */

import type { CapabilityDefinition } from '@dominevo/types'
import * as capsModule from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { formSeed } from '../api-input-fields'

function isCapabilityDefinition(value: unknown): value is CapabilityDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'methods' in value &&
    typeof value.methods === 'object' &&
    value.methods !== null &&
    'mode' in value
  )
}

/**
 * Methods whose input JSON cannot carry what the parser wants: raw bytes and
 * `Date` have no JSON form (a byte payload travels through `ctx.peerBytes`).
 * The editor still opens on the rest of the input.
 */
const NOT_JSON_REPRESENTABLE: ReadonlySet<string> = new Set([
  'audio-analyzer.analyseChunk',
  'audio-analyzer.classify',
  'audio-codec.pushEncodedFrame',
  'audio-codec.pushPcm',
  'embedding-encoder.encode',
  'llm.generateVision',
  'log-destination.write',
  'pipeline-executor.cacheFrameInPool',
  'storage.write',
  'storage.writeChunk',
  'storage-provider.write',
  'storage-provider.writeChunk',
])

/**
 * Methods whose parser has a cross-field `.refine` (or a catalogue the schema
 * cannot enumerate): the JSON Schema cannot say which value passes, so the
 * skeleton cannot be derived from it. The message names the rule.
 */
const REFINED: ReadonlySet<string> = new Set([
  'core-blocks.create',
  'core-blocks.compile',
  'recording-export.createExport',
  'remote.sendCommand',
  // The key is a remote role (a catalogue or custom:<key>), checked by a refine.
  'media-player.sendKey',
  'remote.holdStart',
  'storage-migration.plan',
  'storage-migration.start',
  'tags.setStyle',
  // An artifact id has a fixed pattern a skeleton cannot invent.
  'artifacts.giveUp',
  'ir-transmitter.send',
  'media-library.follow',
  // At least one of maxAge / showUnrated is given (a refine); the seed names neither.
  'media-library.setAgeLimit',
  // The window must be ordered and at most the raw history tier, checked by refines.
  'personal-device-app.listStays',
  // An iPhone (the default platform) needs its APNs token, checked by a refine.
  'personal-device-app.registerPush',
  'pipeline-orchestrator.setAgentReachableHost',
  // The PIN is a 4-10 digit pattern; an empty string does not pass it.
  'lock-credentials.setCredential',
  'lock-guest-access.createGuestAccess',
  // The crop side is an exclusive minimum (above 0); the seed 0 does not pass it.
  'artifacts.derive',
  // The artifact id is a pattern; an empty string does not pass it.
  'notification-groups.setImage',
  // The grid preset id is a `grp_` pattern; an empty string does not pass it.
  'device-tiles.getGridPreset',
  'device-tiles.deleteGridPreset',
  // Only `ask-again` may name no destination (a refine); the seed names none for another answer.
  'ai-assist.answerHomeConsent',
  // Exactly one of groupId / magicCode names the group (a refine); the seed names neither.
  'notification-groups.post',
  // At least one device to link or to unlink (a refine); the seed names none.
  'device-manager.previewLinkDevices',
  'device-manager.linkDevices',
  // Exactly one of ids / groupId / all is named (a refine); the seed names none.
  'notification-own-history.markOwnRead',
  // Exactly one of id / ref names the entry (a refine); the seed names neither.
  'notification-own-history.getOwnEntry',
  // A language tag is a pattern (`it`, `de-AT`); an empty string does not pass it.
  'ai-assist.generate',
  'ai-assist.translate',
  // stepId goes with kind step (a refine); the seed names the kind and no step.
  'notification-answers.deliver',
  // At least one ref and a non-empty id are named; the seed names neither.
  'notification-send.keepContent',
  // The id of an offline copy is a pattern; an empty string does not pass it.
  'media-library.openOfflineCopy',
  'media-library.dropOfflineCopy',
  'media-transcode.makeOffline',
  'media-transcode.removeOffline',
])

interface AuditResult {
  readonly methods: number
  readonly withInput: number
  readonly failing: readonly string[]
  readonly nullSkeleton: readonly string[]
}

function audit(): AuditResult {
  const failing: string[] = []
  const nullSkeleton: string[] = []
  let methods = 0
  let withInput = 0
  const seen = new Set<string>()
  for (const [key, value] of Object.entries(capsModule)) {
    if (!key.endsWith('Capability') || !isCapabilityDefinition(value)) continue
    if (seen.has(value.name)) continue
    seen.add(value.name)
    for (const [name, def] of Object.entries(value.methods)) {
      methods += 1
      const path = `${value.name}.${name}`
      const input: z.ZodType = def.input
      const schema: Readonly<Record<string, unknown>> = z.toJSONSchema(input, {
        io: 'input',
        unrepresentable: 'any',
      })
      const seed = formSeed(schema)
      // A void input is "no input": the editor starts empty and sends nothing.
      if (seed !== undefined) withInput += 1
      if (seed === null && !input.safeParse(null).success) nullSkeleton.push(path)
      if (!input.safeParse(seed).success) failing.push(path)
    }
  }
  return { methods, withInput, failing, nullSkeleton }
}

describe('API explorer prefill audit', () => {
  const result = audit()

  it('walks every capability method', () => {
    expect(result.methods).toBeGreaterThan(1000)
    expect(result.withInput).toBeGreaterThan(500)
  })

  it('no method with an input opens on null', () => {
    expect(result.nullSkeleton).toEqual([])
  })

  it('every method opens on an input its own parser accepts, bar the named exceptions', () => {
    const exceptions = new Set([...NOT_JSON_REPRESENTABLE, ...REFINED])
    expect(result.failing.filter((p) => !exceptions.has(p))).toEqual([])
    // An exception that now passes is a stale entry: drop it.
    expect([...exceptions].filter((p) => !result.failing.includes(p))).toEqual([])
  })
})
