/**
 * `docs_search` / `docs_read`: the official public docs, read-only and hub-less.
 * An assistant grounds its advice on these pages instead of improvising, and
 * cites the page url it read.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { bundledDocsOnly, type DocsIndexProvider } from '../docs-index/provider.js'
import { readDocs, searchDocs, SEARCH_MAX_LIMIT } from '../docs-index/search.js'
import type { McpContext, ToolTextResult } from './context.js'
import { text } from './tool-result.js'

export const DOCS_SEARCH_TOOL = 'docs_search'
export const DOCS_READ_TOOL = 'docs_read'
export const DOCS_HOME_URL = 'https://dominevo.app/docs'

export const docsIndexOf = (ctx: McpContext): DocsIndexProvider => ctx.docsIndex ?? bundledDocsOnly

export const DocsSearchArgsShape = {
  query: z.string().min(2).describe('What to look for, in the words an operator would use.'),
  limit: z.number().int().min(1).max(SEARCH_MAX_LIMIT).optional(),
}
export const DocsReadArgsShape = {
  slug: z.string().min(1).describe('A page slug from docs_search, e.g. "network", or its url.'),
  heading: z.string().min(1).optional().describe('Read only the section with this heading.'),
}

export function registerDocsTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    DOCS_SEARCH_TOOL,
    'Read-only, no hub, no login. Search the OFFICIAL public Dominevo docs (dominevo.app/docs) and get the ranked pages and sections with their url. Use it BEFORE advising on how something works or how to set it up, then read the page with docs_read and cite its url. `source` says whether the live site or the snapshot bundled in this CLI answered; the snapshot searches titles, descriptions and headings only.',
    DocsSearchArgsShape,
    async ({ query, limit }): Promise<ToolTextResult> => {
      const resolved = await docsIndexOf(ctx)()
      return text(
        searchDocs({
          index: resolved.index,
          source: resolved.source,
          note: resolved.note,
          query,
          ...(limit === undefined ? {} : { limit }),
        }),
      )
    },
  )
  server.tool(
    DOCS_READ_TOOL,
    'Read-only, no hub, no login. Read one page of the OFFICIAL public Dominevo docs by slug (from docs_search), whole or one section by heading. Returns the text, the page url to cite, and `source` (live or bundled); the bundled snapshot has no page text, only the outline, and says so.',
    DocsReadArgsShape,
    async ({ slug, heading }): Promise<ToolTextResult> => {
      const resolved = await docsIndexOf(ctx)()
      return text(
        readDocs({
          index: resolved.index,
          source: resolved.source,
          note: resolved.note,
          slug,
          ...(heading === undefined ? {} : { heading }),
        }),
      )
    },
  )
}
