/**
 * How a model is named to the people who may pick it (planning#1665): an opaque id that stands
 * while its profile exists, and the name the administrator gave it, on one line.
 */
import { createHmac } from 'node:crypto'
import { type AiModelRef, modelRefOf } from '@dominevo/types'

const LABEL_MAX = 60

export const AI_ADDON_ID = 'ai'

/** The stored reference of a profile of this addon. */
export const refOf = (profileId: string): AiModelRef => modelRefOf(AI_ADDON_ID, profileId)

/** Keyed by the hub's own salt: it says nothing about the profile, its name or its address. */
export function modelIdOf(ref: AiModelRef, salt: string): string {
  const digest = createHmac('sha256', salt).update(`model:${ref}`).digest('hex')
  return `m-${digest}`.slice(0, 32)
}

export function modelLabelOf(name: string, fallback: string): string {
  const line = name.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()
  return [...(line === '' ? fallback : line)]
    .reduce((label, char) => (label.length + char.length <= LABEL_MAX ? label + char : label), '')
    .trim()
}
