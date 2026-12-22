/**
 * Every MCP tool that WRITES tells the assistant to show the preview to the user and wait for
 * their yes before confirming (planning#1455, operator 2026-12-22). The words come from the
 * method's description, so a new write tool cannot forget them.
 */
import { describe, expect, it } from 'vitest'
import { METHOD_DESCRIPTIONS } from '../../generated/method-descriptions.js'
import { METHOD_MCP_TOOLS } from '../../generated/method-mcp-tools.js'

const writes = Object.entries(METHOD_MCP_TOOLS).filter(([, decl]) => decl.effect === 'write')

describe('write tools', () => {
  it('exist', () => {
    expect(writes.length).toBeGreaterThan(0)
  })

  it.each(writes)('%s says: show the preview, wait for their yes', (path) => {
    expect(METHOD_DESCRIPTIONS[path]).toMatch(
      /show the preview to the user and wait for their yes before confirming/i,
    )
  })
})
