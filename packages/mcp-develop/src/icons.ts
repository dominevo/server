/** The icon tools: `icon_kit`, `check_icon`, `preview_icons`, `install_icon`. Local files only, no hub. */
import * as fs from 'node:fs'
import type { ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import {
  checkIcon,
  ICON_LOOKS,
  ICON_TARGETS,
  iconKit,
  installIcon,
  MAX_PROPOSALS,
  previewIcons,
} from '@dominevo/develop'

/** How the host registers one tool: `registerDevelopTools` filters and annotates by name. */
export type RegisterTool = <Args extends ZodRawShapeCompat>(
  name: string,
  description: string,
  schema: Args,
  cb: ToolCallback<Args>,
  /** Used when the host has no annotation of its own for the name. */
  annotations?: ToolAnnotations,
) => void

const READ_ONLY: ToolAnnotations = { readOnlyHint: true }

const lookSchema = z
  .enum(ICON_LOOKS)
  .optional()
  .describe('family (default): a Dominevo app. brand: an outside brand, which keeps its own look')

function json(value: unknown): { type: 'text'; text: string } {
  return { type: 'text', text: JSON.stringify(value, null, 2) }
}

export function registerIconTools(reg: RegisterTool): void {
  reg(
    'icon_kit',
    'What you need to draw an app icon in the Dominevo family: the rules, the palette, the reusable pieces (gradient, ring behind and in front, dot, highlight, light/dark style) and a skeleton with {{BODY}} where your drawing goes. You draw the SVG; no image provider is used. Read the skill `dominevo-icon` first.',
    {
      ring: z
        .object({
          cy: z.number().min(20).max(56),
          rx: z.number().min(16).max(30),
          ry: z.number().min(4).max(12),
        })
        .partial()
        .optional()
        .describe('Where the ring crosses the body; default cy 44, rx 27, ry 7.8'),
      severalParts: z
        .boolean()
        .optional()
        .describe('The body is several parts: the skeleton shares one gradient across them'),
      examples: z
        .array(z.string())
        .optional()
        .describe('Ids from `family` whose SVG to return; default the dashboards icon'),
    },
    async ({ ring, severalParts, examples }) => ({
      content: [
        json(
          iconKit({
            ...(ring !== undefined ? { ring } : {}),
            severalParts: severalParts === true,
            ...(examples !== undefined ? { examples } : {}),
          }),
        ),
      ],
    }),
    READ_ONLY,
  )

  reg(
    'check_icon',
    'Check an icon SVG: only allow-listed elements and attributes (no script, link, picture, text or entity), size, contrast on light and dark, line width, and the family rules (frame, palette, gradient, dark theme, ring). Writes nothing.',
    { svg: z.string(), look: lookSchema },
    async ({ svg, look }) => ({ content: [json(checkIcon(svg, look))] }),
    READ_ONLY,
  )

  reg(
    'preview_icons',
    'Draw your proposals next to the existing app icons, light and dark, at 112 and 40 px. Returns the sheet as an image and writes it as PNG and HTML in a temporary directory. Without the optional renderer it answers renderer.status `not-available` with how to add it for the way this server runs, and the HTML sheet is still written.',
    {
      proposals: z
        .array(z.object({ label: z.string(), svg: z.string() }))
        .min(1)
        .max(MAX_PROPOSALS),
      look: lookSchema,
      withFamily: z.boolean().optional().describe('Show the existing icons too; default true'),
    },
    async ({ proposals, look, withFamily }) => {
      const result = await previewIcons({
        proposals,
        ...(look !== undefined ? { look } : {}),
        ...(withFamily !== undefined ? { withFamily } : {}),
      })
      if (result.pngFile === null) return { content: [json(result)] }
      const data = fs.readFileSync(result.pngFile).toString('base64')
      return { content: [json(result), { type: 'image', data, mimeType: 'image/png' }] }
    },
  )

  reg(
    'install_icon',
    'WRITES into one addon directory: checks the SVG, saves it under assets/, and points the addon at it (target app: the icon of its app-source declaration; target addon: the manifest entry icon). `connected: false` in the answer means the addon does not use the icon yet: the first next step is the line to write by hand. Never replaces an existing icon without overwrite: true. Use dryRun: true first.',
    {
      addonDir: z
        .string()
        .describe('Absolute path of the addon, the directory of its package.json'),
      svg: z.string(),
      target: z.enum(ICON_TARGETS),
      look: lookSchema,
      asset: z
        .string()
        .optional()
        .describe(
          'assets/<name>.svg; default assets/app-icon.svg (app) or assets/icon.svg (addon)',
        ),
      addonId: z
        .string()
        .optional()
        .describe('target addon: the manifest entry, when the package has several'),
      overwrite: z.boolean().optional(),
      dryRun: z.boolean().optional(),
    },
    async ({ addonDir, svg, target, look, asset, addonId, overwrite, dryRun }) => ({
      content: [
        json(
          installIcon({
            addonDir,
            svg,
            target,
            ...(look !== undefined ? { look } : {}),
            ...(asset !== undefined ? { asset } : {}),
            ...(addonId !== undefined ? { addonId } : {}),
            overwrite: overwrite === true,
            dryRun: dryRun === true,
          }),
        ),
      ],
    }),
  )
}
