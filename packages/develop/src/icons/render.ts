/**
 * The optional renderer. `sharp` is an optional peer: the `dominevo` CLI normally
 * has it already, through `@dominevo/server`; a bare install of this package does
 * not, and then a preview is the HTML sheet alone.
 */
import { fileURLToPath } from 'node:url'
import { contrastRatio, hexToRgb } from './contrast.js'
import { MIN_COLOUR_CONTRAST } from './check.js'
import { rendererInstallHint } from './render-install.js'

export const RENDERER_PACKAGE = 'sharp'

type SharpFactory = typeof import('sharp')['default']
export type RendererImport = () => Promise<{ readonly default: SharpFactory }>

export interface IconLayer {
  readonly svg: string
  readonly left: number
  readonly top: number
}

export interface IconRenderer {
  /** Draws `base`, then every layer on it. All inputs are SVGs this package printed. */
  readonly compose: (base: string, layers: readonly IconLayer[]) => Promise<Buffer>
  /** The share of the canvas, 0 to 1, that stands out from a background. */
  readonly visibleShare: (svg: string, background: string) => Promise<number>
}

export type RendererLoad =
  | { readonly status: 'available'; readonly package: string; readonly renderer: IconRenderer }
  | {
      readonly status: 'not-available'
      readonly package: string
      readonly install: string
      readonly reason: string
    }

function createRenderer(sharp: SharpFactory): IconRenderer {
  return {
    compose: async (base, layers) => {
      const drawn = await Promise.all(
        layers.map(async ({ svg, left, top }) => ({
          input: await sharp(Buffer.from(svg)).png().toBuffer(),
          left,
          top,
        })),
      )
      return sharp(Buffer.from(base)).composite(drawn).png().toBuffer()
    },
    visibleShare: async (svg, background) => {
      const { data, info } = await sharp(Buffer.from(svg))
        .flatten({ background })
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true })
      const behind = hexToRgb(background)
      let visible = 0
      for (let at = 0; at + 2 < data.length; at += info.channels) {
        const pixel = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0] as const
        if (contrastRatio(pixel, behind) >= MIN_COLOUR_CONTRAST) visible += 1
      }
      return visible / (info.width * info.height)
    },
  }
}

export async function loadIconRenderer(
  importRenderer: RendererImport = () => import('sharp'),
): Promise<RendererLoad> {
  try {
    const { default: sharp } = await importRenderer()
    return { status: 'available', package: RENDERER_PACKAGE, renderer: createRenderer(sharp) }
  } catch (cause) {
    return {
      status: 'not-available',
      package: RENDERER_PACKAGE,
      install: rendererInstallHint(fileURLToPath(import.meta.url)),
      reason: cause instanceof Error ? (cause.message.split('\n')[0] ?? '') : 'it did not load',
    }
  }
}
