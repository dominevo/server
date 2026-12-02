/** Shared shape guard of the draft readers. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type JsonReply =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly issue: string }

/** A model reply as JSON: a code fence around it is tolerated, nothing else. */
export function parseJsonReply(text: string): JsonReply {
  const trimmed = text.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed)
  const body = fenced?.[1] ?? trimmed
  if (body === '') return { ok: false, issue: 'the reply was empty; answer with one JSON object' }
  try {
    const value: unknown = JSON.parse(body)
    return { ok: true, value }
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : 'invalid JSON'
    return { ok: false, issue: `the reply is not valid JSON (${reason})` }
  }
}
