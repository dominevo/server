/** The files named after a video (subtitles, description, pictures): they move with it. */
import { lstat, readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { VIDEO_EXTENSIONS } from '../folder-walker.js'

const COMPANION_EXTENSIONS: ReadonlySet<string> = new Set([
  '.srt',
  '.ass',
  '.ssa',
  '.vtt',
  '.sub',
  '.idx',
  '.nfo',
  '.jpg',
  '.jpeg',
  '.png',
])
const PICTURE_SUFFIXES: readonly string[] = ['-thumb.', '-poster.', '-fanart.']

export interface Companion {
  readonly path: string
  readonly name: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  /** The video files it is named after: it moves only when all of them do. */
  readonly videos: readonly string[]
}

const stemOf = (name: string): string => name.slice(0, name.length - extname(name).length)

/** The longest video name `file` is named after, lower-cased; `null` for a file of the folder. */
function ownerOf(file: string, stems: readonly string[]): string | null {
  const lower = file.toLowerCase()
  const owners = stems.filter(
    (stem) =>
      lower.startsWith(`${stem}.`) ||
      PICTURE_SUFFIXES.some((suffix) => lower.startsWith(`${stem}${suffix}`)),
  )
  return owners.toSorted((a, b) => b.length - a.length)[0] ?? null
}

/** The companions of every video of one folder; `null` for a folder that cannot be listed. */
export async function companionsIn(folder: string): Promise<readonly Companion[] | null> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch {
    return null
  }
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
  const videos = files
    .map((entry) => entry.name)
    .filter((name) => VIDEO_EXTENSIONS.has(extname(name).toLowerCase()))
  const stems = [...new Set(videos.map((name) => stemOf(name).toLowerCase()))]
  const out: Companion[] = []
  for (const { name } of files) {
    if (!COMPANION_EXTENSIONS.has(extname(name).toLowerCase())) continue
    const owner = ownerOf(name, stems)
    if (owner === null) continue
    const path = join(folder, name)
    try {
      const found = await lstat(path)
      out.push({
        path,
        name: basename(path),
        sizeBytes: found.size,
        mtimeMs: Math.floor(found.mtimeMs),
        videos: videos
          .filter((video) => stemOf(video).toLowerCase() === owner)
          .map((video) => join(folder, video)),
      })
    } catch {
      // Gone since the listing.
    }
  }
  return out
}
