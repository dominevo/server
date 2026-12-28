/**
 * The streaming test chat, over injected seams.
 *
 * Reads as one straight line: validate the profile → resolve the picture →
 * open the provider stream → forward tokens → done. Every branch that stops
 * short emits ONE `error` event and logs the reason that distinguishes the
 * remedies, and every path writes exactly one usage row.
 *
 * ## The three bounds, and why they are three
 *
 * `connect` (10 s) — THE TCP HANDSHAKE, and nothing beyond it. Short: waiting
 * two minutes to be told a port is closed is a worse answer than ten seconds.
 *
 * `first token` (120 s, configurable) — accepted, but nothing produced yet.
 * This covers the RESPONSE HEADERS as well as the tokens: on the LM Studio /
 * llama-server wire the status line is what the server writes once the model
 * has finished loading, so the headers are part of the load, not part of the
 * connect. Putting them under the connect bound is precisely the bug this
 * shape replaces — a cold qwen3-vl reported as `unavailable: the endpoint did
 * not accept the connection within 10s`, twice, against an endpoint that was
 * up and working. The headers and the first token share ONE budget rather than
 * getting one each, because the page promises the operator a single number.
 *
 * `idle` (60 s) — tokens started and stopped. The model already proved it was
 * loaded, so the generous bound no longer applies and a stall is a stall.
 *
 * None of these is a transport timeout. The transport (`ctx.dataPlane`) is a
 * pipe the hub holds open; the only clocks in the generation path are the ones
 * this module sets, and each of them produces a sentence naming what happened.
 */

import type {
  IScopedLogger,
  LlmErrorCode,
  LlmGenerateResult,
  LlmProfile,
  MediaFileKind,
} from '@dominevo/types'
import { abilityIsOn } from '@dominevo/types'
import { httpConnectionOf, missingHeaderOf } from '../kinds/http-connection.js'
import {
  type OpenStreamOpts,
  type OpenStreamOutcome,
  runModelStream,
  type StreamChunk,
  withDeadline,
} from '../stream/model-stream.js'
import type { UsageRowInput } from '../usage/usage-port.js'
import {
  TEST_CHAT_CONNECT_TIMEOUT_MS,
  TEST_CHAT_CONSUMER,
  TEST_CHAT_IDLE_TIMEOUT_MS,
  TEST_CHAT_MIN_VISION_INPUT_TOKENS,
  type TestChatAttachment,
  type TestChatEvent,
  type TestChatRequest,
} from './contract.js'
import {
  type MediaDeps,
  renderTranscript,
  resolveImage,
  type SnapshotImage,
  type TrackMediaRow,
  type VisionImage,
} from './media.js'

export interface StreamRequest {
  readonly profile: LlmProfile
  readonly system?: string
  readonly prompt: string
  readonly images?: readonly VisionImage[]
  readonly maxTokens?: number
  readonly temperature?: number
}

export interface TestChatStreamDeps extends MediaDeps {
  readonly getProfile: (profileId: string) => Promise<LlmProfile | null>
  /** Why a stored secret of the profile just read cannot be used; `null` = usable. */
  readonly lockedReason: (profileId: string) => string | null
  readonly openStream: (request: StreamRequest, opts: OpenStreamOpts) => Promise<OpenStreamOutcome>
  /** The non-streaming fallback — the `llm` provider's own dispatch. */
  readonly generateOnce: (request: StreamRequest) => Promise<LlmGenerateResult>
  readonly recordUsage: (row: UsageRowInput) => Promise<void>
  readonly logger: IScopedLogger
  readonly now: () => number
}

export type EmitEvent = (event: TestChatEvent) => void

interface Ending {
  readonly code: LlmErrorCode
  readonly message: string
}

export async function runTestChatStream(
  deps: TestChatStreamDeps,
  request: TestChatRequest,
  emit: EmitEvent,
  signal: AbortSignal,
): Promise<void> {
  const startedAt = deps.now()
  // Tags every line about this run so a per-camera question is answerable.
  const tags =
    request.attachment?.kind === 'snapshot' ? { deviceId: request.attachment.deviceId } : undefined
  const withTags = <T extends Record<string, unknown>>(
    meta: T,
  ): { tags?: { deviceId: number }; meta: T } => (tags !== undefined ? { tags, meta } : { meta })

  let profileForUsage: LlmProfile | null = null
  let imageCount = 0
  let finished = false

  const finish = async (
    ending: Ending | null,
    counts: { readonly inputTokens: number; readonly outputTokens: number },
  ): Promise<void> => {
    if (finished) return
    finished = true
    const latencyMs = deps.now() - startedAt
    // ONE row per run, ok or not — the provider's discipline, and the only
    // durable trace a test call leaves.
    await deps
      .recordUsage({
        ts: startedAt,
        consumer: TEST_CHAT_CONSUMER,
        ...(profileForUsage !== null
          ? {
              profileId: profileForUsage.id,
              kind: profileForUsage.kind,
              model: profileForUsage.model,
            }
          : {}),
        inputTokens: counts.inputTokens,
        outputTokens: counts.outputTokens,
        latencyMs,
        ok: ending === null,
        ...(ending !== null ? { errorCode: ending.code } : {}),
        imageCount,
      })
      .catch(() => undefined)
    if (ending !== null) emit({ kind: 'error', code: ending.code, message: ending.message })
  }

  const fail = async (ending: Ending, logMessage: string, meta: Record<string, unknown> = {}) => {
    deps.logger.warn(logMessage, withTags({ profileId: request.profileId, ...meta }))
    await finish(ending, { inputTokens: 0, outputTokens: 0 })
  }

  if (signal.aborted) {
    deps.logger.info('ai test chat: client had already left before the run started', withTags({}))
    return
  }

  // ── 1. the profile ────────────────────────────────────────────────
  const profile = await deps.getProfile(request.profileId)
  if (profile === null || !profile.enabled) {
    await fail(
      { code: 'no-profile', message: `profile "${request.profileId}" not found or disabled` },
      'ai test chat: profile missing or disabled — turn dropped',
    )
    return
  }
  profileForUsage = profile

  // Never dial without a stored credential: the vendor would answer a refusal
  // that hides the real cause, or answer as somebody else.
  const lock =
    deps.lockedReason(profile.id) ?? missingHeaderOf(httpConnectionOf(profile))?.message ?? null
  if (lock !== null) {
    await fail(
      {
        code: 'unavailable',
        message: `a secret of profile "${profile.name}" is in the keychain and cannot be read (${lock}); unlock it on System -> Secrets`,
      },
      'ai test chat: profile secret unavailable — turn dropped',
      { reason: lock },
    )
    return
  }

  // ── 2. the picture, before anything expensive (D54) ───────────────
  let attachment: TestChatAttachment | null = null
  let images: readonly VisionImage[] | undefined

  if (request.attachment !== undefined) {
    // THE CHEAP QUESTION FIRST — refuse before dialling a camera.
    if (!abilityIsOn(profile.abilities, 'pictures')) {
      await fail(
        { code: 'bad-request', message: `profile "${profile.name}" is not vision-capable` },
        'ai test chat: profile is not vision-capable — image turn refused',
        { model: profile.model },
      )
      return
    }
    emit({ kind: 'status', phase: 'resolving-image' })
    const outcome = await resolveImage(deps, request.attachment)
    if (!outcome.ok) {
      // A requested picture that cannot be resolved ENDS the run. It must never
      // degrade into a text-only answer — that shipped once and produced a
      // confident reply to a question about an image nobody sent.
      await fail(
        outcome.failure,
        'ai test chat: attachment could not be resolved — vision turn refused',
        { attachmentKind: request.attachment.kind },
      )
      return
    }
    attachment = {
      ...outcome.resolved.attachment,
      thumbnailBase64: Buffer.from(outcome.resolved.image.bytes).toString('base64'),
    }
    images = [outcome.resolved.image]
    imageCount = 1
  }

  if (signal.aborted) {
    deps.logger.info('ai test chat: client aborted before the provider was called', withTags({}))
    return
  }

  const streamRequest: StreamRequest = {
    profile,
    prompt: renderTranscript(request.messages),
    ...(request.system !== undefined ? { system: request.system } : {}),
    ...(images !== undefined ? { images } : {}),
    ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
  }

  // ── 3. open the provider stream ───────────────────────────────────
  //
  // `connecting` really is the socket now, and it lasts milliseconds on a LAN.
  // The MINUTES are spent in the phase after it — waiting for a model to load
  // — and the page has to be told the moment that boundary is crossed, because
  // an unlabelled wait is the silence that made this look like a hang.
  emit({ kind: 'status', phase: 'connecting' })
  const announce = (streamed: boolean): void =>
    emit({
      kind: 'meta',
      profileName: profile.name,
      model: profile.model,
      mediaSent: attachment,
      streamed,
      firstTokenTimeoutMs: request.firstTokenTimeoutMs,
    })

  const warnIfPictureLikelyMissing = (inputTokens: number): void => {
    if (attachment === null || inputTokens <= 0) return
    if (inputTokens >= TEST_CHAT_MIN_VISION_INPUT_TOKENS) return
    deps.logger.warn(
      'ai test chat: image turn billed like a text turn — the picture may not have reached the model',
      withTags({
        profileId: profile.id,
        model: profile.model,
        inputTokens,
        expectedAtLeast: TEST_CHAT_MIN_VISION_INPUT_TOKENS,
        attachmentBytes: attachment.sizeBytes,
      }),
    )
  }

  const failFirstToken = (): Promise<void> =>
    fail(
      {
        code: 'timeout',
        message: `the model produced no output within ${String(
          Math.round(request.firstTokenTimeoutMs / 1000),
        )}s — a cold load can take minutes; warm the model or raise the first-token timeout`,
      },
      'ai test chat: no first token before the bound — model probably still loading',
      { firstTokenTimeoutMs: request.firstTokenTimeoutMs },
    )

  const succeed = async (counts: {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly truncated: boolean
  }): Promise<void> => {
    warnIfPictureLikelyMissing(counts.inputTokens)
    emit({
      kind: 'done',
      inputTokens: counts.inputTokens,
      outputTokens: counts.outputTokens,
      latencyMs: deps.now() - startedAt,
      truncated: counts.truncated,
    })
    await finish(null, counts)
  }

  const ended = await runModelStream(
    { open: (opts) => deps.openStream(streamRequest, opts), now: deps.now },
    {
      connectTimeoutMs: TEST_CHAT_CONNECT_TIMEOUT_MS,
      firstTokenTimeoutMs: request.firstTokenTimeoutMs,
      idleTimeoutMs: TEST_CHAT_IDLE_TIMEOUT_MS,
    },
    {
      onConnected: () => emit({ kind: 'status', phase: 'first-token-wait' }),
      onOpen: () => {
        announce(true)
        // Announced by `onConnected` already, before the headers; repeated only for the paths that
        // never got there (a profile whose URL could not be probed). A repeated line costs nothing.
        emit({ kind: 'status', phase: 'first-token-wait' })
      },
      // A first token IS the "model loaded" signal — say so, once.
      onFirstToken: () => emit({ kind: 'status', phase: 'streaming' }),
      onText: (text) => emit({ kind: 'token', text }),
    },
    signal,
  )

  switch (ended.kind) {
    case 'done':
      return succeed(ended)
    case 'stopped':
      // This caller's `onText` never asks to stop.
      return
    case 'aborted':
      deps.logger.info('ai test chat: client aborted mid-stream — provider call torn down', {
        ...withTags({ sawFirstToken: ended.sawFirstToken }),
      })
      return
    case 'connect-timeout':
      return fail(
        {
          code: 'unavailable',
          message: `the endpoint did not accept the connection within ${String(
            Math.round(ended.timeoutMs / 1000),
          )}s — check that the provider is running and the base URL is right`,
        },
        'ai test chat: provider endpoint unreachable (connect timeout) — turn dropped',
        { baseUrl: httpConnectionOf(profile).baseUrl ?? '', connectTimeoutMs: ended.timeoutMs },
      )
    case 'network':
      return fail(
        { code: 'unavailable', message: `the endpoint could not be reached: ${ended.message}` },
        'ai test chat: provider endpoint unreachable (network error) — turn dropped',
        { baseUrl: httpConnectionOf(profile).baseUrl ?? '', error: ended.message },
      )
    case 'provider-error':
      return fail(
        { code: ended.code, message: ended.message },
        'ai test chat: provider refused the request — turn dropped',
        { code: ended.code, error: ended.message },
      )
    case 'first-token-timeout':
      // Accepted, then nothing: a model still loading, and emphatically NOT `unavailable`.
      return failFirstToken()
    case 'idle-timeout':
      return fail(
        {
          code: 'timeout',
          message: `the answer stopped mid-stream — no further output for ${String(
            Math.round(ended.timeoutMs / 1000),
          )}s`,
        },
        'ai test chat: stream stalled after the first token — turn cut short',
        { idleTimeoutMs: ended.timeoutMs },
      )
    case 'empty':
      // The stream closed cleanly having said nothing. Not a timeout — a refusal
      // or an empty completion, and it must not read as an empty bubble.
      return fail(
        {
          code: 'adapter-error',
          message: 'the provider closed the stream without producing any output',
        },
        'ai test chat: provider closed an empty stream — turn dropped',
        {},
      )
    case 'unsupported':
      break
  }

  // ── 4. the non-streaming fallback ─────────────────────────────────
  announce(false)
  emit({ kind: 'status', phase: 'first-token-wait' })
  const raced = await withDeadline(deps.generateOnce(streamRequest), ended.remainingFirstTokenMs)
  if (signal.aborted) {
    deps.logger.info('ai test chat: client aborted mid-generation', withTags({}))
    return
  }
  if (raced.timedOut) return failFirstToken()
  const result = raced.value
  if (!result.ok) {
    return fail(
      { code: result.code, message: result.message },
      'ai test chat: provider returned an error — turn dropped',
      { code: result.code, error: result.message },
    )
  }
  emit({ kind: 'token', text: result.text })
  await succeed({ ...result.usage, truncated: result.truncated })
}

export type {
  MediaFileKind,
  OpenStreamOpts,
  OpenStreamOutcome,
  SnapshotImage,
  StreamChunk,
  TrackMediaRow,
}
