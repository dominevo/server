import { describe, expect, it } from 'vitest'
import { catalogToolNames, findHandWrittenCatalogTools } from '../check-mcp-hub-tools-from-catalog'

const generated = `export const METHOD_MCP_TOOLS = {
  'deviceManager.setName': {"tool":"configure_rename_device","effect":"write"},
  'pipelineAnalytics.listRecentTracks': {"tool":"recent_tracks","effect":"read"},
}`

describe('check-mcp-hub-tools-from-catalog', () => {
  it('reads the tool names out of the generated map', () => {
    expect(catalogToolNames(generated)).toEqual(['configure_rename_device', 'recent_tracks'])
  })

  it('flags a hand-written tool that shares a catalog name', () => {
    const findings = findHandWrittenCatalogTools(
      ['configure_rename_device'],
      [{ rel: 'packages/cli/src/mcp/x.ts', content: `server.registerTool('configure_rename_device', {})` }],
    )
    expect(findings).toEqual([
      { file: 'packages/cli/src/mcp/x.ts', line: 1, tool: 'configure_rename_device' },
    ])
  })

  it('accepts a comment, an unrelated tool and the api_call policy file', () => {
    expect(
      findHandWrittenCatalogTools(
        ['recent_tracks'],
        [
          { rel: 'packages/cli/src/mcp/x.ts', content: `// 'recent_tracks' is served by the hub\nregisterTool('hub_tools')` },
          { rel: 'packages/develop/src/mcp/api-call-policy.ts', content: `owner: 'recent_tracks'` },
        ],
      ),
    ).toEqual([])
  })
})
