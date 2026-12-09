/**
 * A webhook target sends nothing without its URL, so the form declares it
 * required: the MCP and the admin UI then report a target without one as
 * incomplete instead of ready.
 */
import { describe, expect, it } from 'vitest'
import { webhookDescriptor } from '../adapters/webhook.js'

describe('webhook form', () => {
  it('declares the endpoint url as a required field', () => {
    const fields = webhookDescriptor.configSchema.sections.flatMap((s) => s.fields)
    const url = fields.find((f) => 'key' in f && f.key === 'url')
    expect(url).toMatchObject({ type: 'password', required: true })
  })
})
