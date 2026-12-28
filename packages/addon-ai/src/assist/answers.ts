/** The answer of a model that must be a value: read, cut and checked. Never throws. */
import type { RepairReason } from './prompts.js'

export interface Parsed<T> {
  readonly value: T | null
  readonly reason: RepairReason | null
}

/** The object a model answered with; a code fence or a sentence around it is dropped. */
export function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return parsed
  } catch {
    return undefined
  }
}

/** Cut to `max` UTF-16 units without leaving half of a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  const splitsPair = last >= 0xd800 && last <= 0xdbff
  return text.slice(0, splitsPair ? max - 1 : max)
}

export function parseTranslations(text: string, count: number): Parsed<readonly string[]> {
  const parsed = parseJsonObject(text)
  if (typeof parsed !== 'object' || parsed === null) {
    return { value: null, reason: { violation: 'not-json', path: '' } }
  }
  const list: unknown = 'translations' in parsed ? parsed.translations : undefined
  if (!Array.isArray(list)) {
    return { value: null, reason: { violation: 'translation-shape', path: 'translations' } }
  }
  const texts = list.filter((item): item is string => typeof item === 'string')
  if (texts.length !== list.length) {
    return { value: null, reason: { violation: 'translation-shape', path: 'translations' } }
  }
  if (texts.length !== count) {
    return { value: null, reason: { violation: 'translation-count', path: 'translations' } }
  }
  return { value: texts, reason: null }
}
