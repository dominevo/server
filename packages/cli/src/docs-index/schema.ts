/**
 * The public docs index: one entry per docs page, as the docs build emits it
 * (`public/docs-index/v1/index.json`). The shape is versioned by its URL; a
 * breaking change is a new URL. Unknown keys are dropped.
 *
 * `text` is absent in the snapshot this CLI bundles (titles, descriptions and
 * headings only — the full index is several MB); the live index carries it.
 */
import { z } from 'zod'

export const DocsSectionSchema = z.object({
  /** Empty for the text before the first heading. */
  heading: z.string(),
  text: z.string().optional(),
})
export type DocsSection = z.infer<typeof DocsSectionSchema>

export const DocsPageSchema = z.object({
  /** Path under /docs: `network`, `get-started/core-addons`; empty for the docs home. */
  slug: z.string(),
  url: z.string().min(1),
  title: z.string(),
  description: z.string(),
  headings: z.array(z.string()),
  sections: z.array(DocsSectionSchema),
})
export type DocsPage = z.infer<typeof DocsPageSchema>

export const DocsIndexSchema = z.object({
  version: z.literal(1),
  baseUrl: z.string().min(1),
  pages: z.array(DocsPageSchema),
})
export type DocsIndex = z.infer<typeof DocsIndexSchema>
