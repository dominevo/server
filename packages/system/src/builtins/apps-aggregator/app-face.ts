/**
 * The face of an addon's app on a notification (planning#1607): read from what the addon declares
 * as its app, never from a list of ids. Its image is kept in the artifact store, one per app, and
 * made again only when the icon in the package changed.
 */
import {
  type AppDeclaration,
  type ArtifactImageRef,
  type CatalogLang,
  type CatalogLookup,
  DEFAULT_CATALOG_LANG,
  errMsg,
  FACE_DEFAULT_COLOR,
  HexColorSchema,
  type IScopedLogger,
  type NotificationFace,
  NotificationGlyphSchema,
} from '@dominevo/types'
import { createHash } from 'node:crypto'

export interface AppFaceDeps {
  readonly logger: IScopedLogger
  /** The apps that addon itself declares, whichever of them the shell lists under another addon. */
  readonly appsOf: (addonId: string) => Promise<readonly AppDeclaration[]>
  /** The colour the addon's manifest names, if any. */
  readonly colorOf: (addonId: string) => Promise<string | undefined>
  readonly lookup: (language: CatalogLang) => CatalogLookup
  /** The bytes of a file the addon ships, or `null` when the hub does not hold it. */
  readonly readAsset: (addonId: string, asset: string) => Promise<Buffer | null>
  readonly render: (icon: Buffer) => Promise<Buffer>
  /** Keep the image as THE one of that app, dropping the one before. */
  readonly keep: (record: string, png: Buffer) => Promise<ArtifactImageRef>
}

export interface AppFaceQuery {
  readonly addonId: string
  readonly appId?: string | undefined
  readonly language?: CatalogLang | undefined
}

interface KeptImage {
  readonly iconHash: string
  readonly image: ArtifactImageRef
}

/** The app the notification is about: the one it opens, else the first the shell would show. */
function pickApp(
  apps: readonly AppDeclaration[],
  appId: string | undefined,
): AppDeclaration | undefined {
  const last = Number.MAX_SAFE_INTEGER
  return (
    apps.find((app) => app.id === appId) ??
    apps.toSorted((a, b) => (a.order ?? last) - (b.order ?? last))[0]
  )
}

/**
 * The id the phone files the notifications under: a UUID, the only shape it takes, and the same one
 * for an app on every hub and after every restart.
 */
export function appFaceId(appId: string): string {
  const hex = createHash('sha256').update(`app-face:${appId}`).digest('hex')
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}

export class AppFaces {
  private readonly images = new Map<string, KeptImage>()
  /** One image being made per app: a burst of notifications asks once. */
  private readonly making = new Map<string, Promise<ArtifactImageRef | undefined>>()

  constructor(private readonly deps: AppFaceDeps) {}

  async faceOf(query: AppFaceQuery): Promise<NotificationFace | null> {
    const { addonId } = query
    const app = pickApp(await this.deps.appsOf(addonId), query.appId)
    if (app === undefined) return null
    const glyph =
      app.icon.kind === 'glyph' ? NotificationGlyphSchema.safeParse(app.icon.name) : undefined
    const image =
      app.icon.kind === 'image' ? await this.imageOf(addonId, app.id, app.icon.asset) : undefined
    const color = HexColorSchema.safeParse(await this.deps.colorOf(addonId))
    return {
      id: appFaceId(app.id),
      name: this.nameOf(app, query.language ?? DEFAULT_CATALOG_LANG),
      ...(glyph?.success === true ? { glyph: glyph.data } : {}),
      ...(image === undefined ? {} : { image }),
      color: color.success ? color.data : FACE_DEFAULT_COLOR,
    }
  }

  /** The label as the shell translates it: `<namespace>:<key>`, else its English. */
  private nameOf(app: AppDeclaration, language: CatalogLang): string {
    const { key, fallback } = app.label
    const at = key.indexOf(':')
    const said =
      at === -1 ? undefined : this.deps.lookup(language)(key.slice(0, at), key.slice(at + 1))
    return (
      [said, fallback, app.id].find((name) => name !== undefined && name.trim() !== '') ?? app.id
    )
  }

  private imageOf(
    addonId: string,
    appId: string,
    asset: string,
  ): Promise<ArtifactImageRef | undefined> {
    const record = `${addonId}/${appId}`
    const running = this.making.get(record)
    if (running !== undefined) return running
    const made = this.make(addonId, asset, record).finally(() => this.making.delete(record))
    this.making.set(record, made)
    return made
  }

  /** The kept image of an icon that did not change, else a new one. A face without it still names the app. */
  private async make(
    addonId: string,
    asset: string,
    record: string,
  ): Promise<ArtifactImageRef | undefined> {
    const without = (reason: string): undefined => {
      this.deps.logger.warn('app face without its image', {
        meta: { app: record, asset, reason },
      })
      return undefined
    }
    try {
      const icon = await this.deps.readAsset(addonId, asset)
      if (icon === null) return without('the hub does not hold the file')
      const iconHash = createHash('sha256').update(icon).digest('hex')
      const kept = this.images.get(record)
      if (kept?.iconHash === iconHash) return kept.image
      const image = await this.deps.keep(record, await this.deps.render(icon))
      this.images.set(record, { iconHash, image })
      return image
    } catch (err) {
      return without(errMsg(err))
    }
  }
}
