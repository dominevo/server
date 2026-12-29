/** The kit's photos in memory: what the person picks is what a spec says. */
import type { FoundPhoto, KitPhotos, PhotosAdded, PhotoSource } from '../../photo-kit.js'

export const NOTHING: PhotosAdded = { images: [], problems: [] }
export const photosOf = (...ids: readonly string[]): PhotosAdded => ({
  images: ids.map((id) => ({ id, width: 400, height: 300 })),
  problems: [],
})

export class FakePhotos implements KitPhotos {
  sources: readonly PhotoSource[] = ['camera', 'library']
  /** Each time something was picked from. */
  readonly asked: { readonly source: PhotoSource; readonly max: number }[] = []
  readonly kept: string[] = []
  readonly removed: string[] = []
  readonly gone = new Set<string>()
  readonly unread = new Set<string>()
  /** The phone cannot keep these. */
  readonly unkept = new Set<string>()
  /** Where a photo is; the viewer may move it. */
  folder = 'file:///photos'
  settingsOpened = 0
  openSystemSettings: (() => void) | null = () => void (this.settingsOpened += 1)
  private answer: (added: PhotosAdded) => void = () => undefined

  add = (source: PhotoSource, max: number): Promise<PhotosAdded> => {
    this.asked.push({ source, max })
    return new Promise((resolve) => (this.answer = resolve))
  }
  /** What the person picked. */
  picked(added: PhotosAdded): void {
    this.answer(added)
  }
  find = (ids: readonly string[]): Promise<readonly FoundPhoto[]> =>
    Promise.resolve(
      ids.map((id): FoundPhoto => {
        if (this.gone.has(id) || this.removed.includes(id)) return { id, state: 'gone' }
        if (this.unread.has(id)) return { id, state: 'unread' }
        return { id, state: 'here', uri: `${this.folder}/${id}.jpg` }
      }),
    )
  keep = (ids: readonly string[]): Promise<boolean> => {
    this.kept.push(...ids.filter((id) => !this.unkept.has(id)))
    return Promise.resolve(!ids.some((id) => this.unkept.has(id)))
  }
  remove = (ids: readonly string[]): Promise<boolean> => {
    this.removed.push(...ids)
    return Promise.resolve(true)
  }
}
