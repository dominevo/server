/** A list sent through the notifiers provider with its real adapters, and what left. */
import type {
  Notification,
  NotificationListBlock,
  NotificationListSection,
  RenderedAs,
} from '@dominevo/types'
import { buildNotifierAdapters } from '../../adapters/registry.js'
import type { HttpRequestPlan, HttpResponseLike } from '../../adapters/adapter.js'
import { createNotificationOutputProvider } from '../../provider.js'
import { TargetStore } from '../../target-store.js'
import { makeNotifiersRecords } from '../fake-records.js'

export const BLOCKS_TEXT_SPEC_MORE = '…and {{count}} more'
export const NASTY = 'x < & _u_ *b* `c` [l](u) ~s~\nend'

export const list = (sections: readonly NotificationListSection[]): NotificationListBlock => ({
  kind: 'list',
  sections: [...sections],
})

/** As the hub hands it over; `body` is what a notifier that knows no blocks sends. */
export const messageOf = (
  sections: readonly NotificationListSection[],
  body: 'said' | 'own' = 'said',
): Notification => ({
  body: 'the text every destination got before',
  format: 'text',
  priority: 3,
  blocks: { blocks: [list(sections)], left: 0, more: BLOCKS_TEXT_SPEC_MORE, body },
})

const CONFIGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  telegram: { botToken: 'token', chatId: '1' },
  discord: { webhookUrl: 'https://discord.example.com/hook' },
  whatsapp: {
    idInstance: '1101000001',
    apiTokenInstance: 'token',
    chatId: '39000',
    acknowledgeToS: true,
  },
  pushover: { token: 'token', userKey: 'user' },
  ntfy: { serverUrl: 'https://ntfy.example.com', topic: 'jobs' },
  gotify: { serverUrl: 'https://gotify.example.com', appToken: 'token' },
  zentik: { accessToken: 'token', bucketId: 'bucket' },
  webhook: { url: 'https://example.com/hook' },
  email: { to: 'ann@example.com', smtpAddonId: 'relay' },
}

export interface SentBlocks {
  readonly request?: HttpRequestPlan
  readonly mail?: { readonly text: string; readonly html?: string }
  readonly renderedAs?: RenderedAs
}

export interface SendBlocksOptions {
  readonly config?: Readonly<Record<string, unknown>>
  /** Where the request goes, once it is noted. Absent = nowhere. */
  readonly httpSend?: (plan: HttpRequestPlan) => Promise<HttpResponseLike>
}

export async function sendBlocks(
  kind: string,
  notification: Notification,
  options: SendBlocksOptions = {},
): Promise<SentBlocks> {
  let request: HttpRequestPlan | undefined
  let mail: SentBlocks['mail']
  const adapters = buildNotifierAdapters({
    sendEmail: async ({ text, html }) => {
      mail = { text, ...(html !== undefined ? { html } : {}) }
      return { messageId: 'm' }
    },
  }).map((adapter) => ({
    ...adapter,
    // The credential check of a kind asks its service; nothing here leaves the process.
    ...(adapter.probe !== undefined ? { probe: async () => ({ ok: true, resolvedUrl: '' }) } : {}),
  }))
  const descriptors = adapters.map(({ descriptor }) => descriptor)
  const { records } = await makeNotifiersRecords(descriptors)
  const store = TargetStore.of(records, descriptors)
  await store.upsert({
    id: 't1',
    name: kind,
    kind,
    addonId: 'notifiers',
    enabled: true,
    config: { ...CONFIGS[kind], ...options.config },
  })
  const provider = createNotificationOutputProvider({
    store,
    adapters,
    httpSend: async (plan) => {
      request = plan
      if (options.httpSend !== undefined) return options.httpSend(plan)
      return { ok: true, status: 200, statusText: 'OK', text: async () => '{}' }
    },
  })
  const result = await provider.send({ targetId: 't1', notification })
  if (!result.success) throw new Error(result.error ?? 'not sent')
  return {
    ...(request !== undefined ? { request } : {}),
    ...(mail !== undefined ? { mail } : {}),
    ...(result.renderedAs !== undefined ? { renderedAs: result.renderedAs } : {}),
  }
}

/** The field of the request each service reads the text from. */
const TEXT_KEYS = ['text', 'caption', 'content', 'message', 'body']

export async function textSentTo(kind: string, notification: Notification): Promise<string> {
  const { request, mail } = await sendBlocks(kind, notification)
  if (mail !== undefined) return mail.text
  const body = request?.body
  const fields: [string, unknown][] =
    body?.kind === 'json' && typeof body.value === 'object' && body.value !== null
      ? Object.entries(body.value)
      : body?.kind === 'multipart'
        ? body.parts.flatMap((part): [string, unknown][] =>
            part.kind === 'field' ? [[part.name, part.value]] : [],
          )
        : []
  for (const key of TEXT_KEYS) {
    const value = fields.find(([name]) => name === key)?.[1]
    if (typeof value === 'string') return value
  }
  throw new Error(`no text left for ${kind}: ${JSON.stringify(request)}`)
}
