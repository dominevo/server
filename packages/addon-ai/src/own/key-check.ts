/**
 * Does this key work? (planning#1699) Asked by listing the models of the account, which costs the
 * person nothing. The answer is one word: what the service wrote stays in `service-answer.ts`.
 */
import { forgetKnownSecret, knownSecretCount, registerKnownSecret } from '@dominevo/types'
import type { LlmModelInfo } from '@dominevo/types'
import { listHttpModels } from '../client/list-models.js'
import { type HttpKind, isHttpKind } from '../kinds/http-connection.js'
import { type ServiceVerdict, serviceFetch } from './service-answer.js'
import type { OwnService } from './services.js'

export type KeyCheck =
  | { readonly kind: 'works'; readonly models: readonly LlmModelInfo[] }
  | { readonly kind: 'key-refused' }
  | { readonly kind: 'quota-over'; readonly until: number | null }
  | { readonly kind: 'not-reached' }

export interface KeyCheckDeps {
  readonly now: () => number
  readonly fetchImpl?: typeof fetch
}

const CHECK_TIMEOUT_MS = 15_000

/** Never `openai-compatible`: that wire also knocks at the places a server of the house has. */
function listKindOf({ type }: OwnService): HttpKind {
  return type.wire !== 'openai' && isHttpKind(type.kind) ? type.kind : 'openai'
}

/** While it is tried, a log line that held it would be scrubbed like any stored secret. */
async function whileKnown<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = knownSecretCount()
  registerKnownSecret(key, 'own-key-being-tried')
  const added = knownSecretCount() > before
  try {
    return await work()
  } finally {
    if (added) forgetKnownSecret(key)
  }
}

export function checkKey(service: OwnService, key: string, deps: KeyCheckDeps): Promise<KeyCheck> {
  const said: ServiceVerdict[] = []
  const send = serviceFetch({
    baseUrl: service.baseUrl,
    now: deps.now,
    refused: (verdict) => said.push(verdict),
    ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
  })
  const refusal = (): KeyCheck => {
    const last = said.at(-1)
    if (last?.kind === 'key') return { kind: 'key-refused' }
    if (last?.kind === 'quota') return { kind: 'quota-over', until: last.until }
    return { kind: 'not-reached' }
  }
  return whileKnown(key, async () => {
    if (service.keyPath !== undefined) {
      const answered = await answers(send, `${service.baseUrl}${service.keyPath}`, key)
      if (!answered) return refusal()
    }
    const conn = { baseUrl: service.baseUrl, apiKey: key }
    const listed = await listHttpModels(listKindOf(service), conn, {
      timeoutMs: CHECK_TIMEOUT_MS,
      fetchImpl: send,
    })
    return listed.ok ? { kind: 'works', models: listed.models } : refusal()
  })
}

/** Whether the service takes the key at a place that needs one. */
async function answers(send: typeof fetch, url: string, key: string): Promise<boolean> {
  try {
    const response = await send(url, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    await response.body?.cancel()
    return response.ok
  } catch {
    return false
  }
}
