/**
 * file-kind — how a file opens, decided from its name and size: as text, as media, as a PDF, or not at all, and
 * then why. A name that says nothing is decided from the first bytes. HTML and SVG are always text: shown as what
 * they are, they would run.
 */
import { viewableTypeOf } from '../shared/media-type.js'
import { EDIT_MAX_BYTES, IMAGE_MAX_BYTES, PDF_MAX_BYTES } from './file-limits.js'

export type FileKind =
  | 'text'
  | 'markup'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'program'
  | 'unknown'

/** Why there is nothing to show. */
export type NoPreview =
  | {
      readonly why:
        | 'archive'
        | 'document'
        | 'program'
        /** Its bytes are not text. */
        | 'binary'
        /** This device cannot draw or play the format. */
        | 'format'
        /** The node that reaches the machine only sends whole files, and this one is too long for that. */
        | 'no-parts'
    }
  | {
      readonly why: 'too-large'
      readonly what: 'image' | 'pdf'
      readonly size: number
      readonly limit: number
    }

export type MediaView = 'image' | 'video' | 'audio'

export type PreviewPlan =
  | { readonly view: 'text'; readonly markup: boolean; readonly follow: boolean }
  /** Read the first bytes, then decide. */
  | { readonly view: 'probe' }
  | { readonly view: MediaView }
  | { readonly view: 'pdf' }
  | { readonly view: 'none'; readonly none: NoPreview }

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))

const TEXT = words(`
  txt text log md markdown rst csv tsv json json5 jsonl ndjson yml yaml toml ini conf cfg cnf config env properties
  xml plist sh bash zsh fish ps1 bat cmd py rb pl php lua js mjs cjs jsx ts mts cts tsx css scss less go rs java kt
  kts swift c h cc cpp cxx hpp m mm cs sql graphql proto tf hcl nix service timer socket mount rules list repo patch
  diff srt vtt sub m3u m3u8 cue nfo crt pem pub csr asc lock gitignore dockerignore editorconfig npmrc vue svelte
`)
const MARKUP = words('html htm xhtml svg')
const ARCHIVE = words('zip gz tgz tar bz2 tbz xz txz zst 7z rar lz lz4 lzma cab')
const DOCUMENT = words(
  'doc docx xls xlsx ppt pptx odt ods odp rtf epub mobi pages numbers key psd ai sketch dwg',
)
const PROGRAM = words('exe msi dll so dylib bin iso img dmg pkg deb rpm apk ipa jar class wasm o a')
/** Files known by their whole name. */
const TEXT_NAMES = words(`
  dockerfile makefile readme license licence copying changelog authors hosts fstab passwd group crontab
  .bashrc .bash_profile .bash_history .bash_logout .profile .zshrc .zprofile .vimrc .env .gitignore .gitconfig
  .gitattributes .dockerignore .editorconfig .npmrc .inputrc .htaccess authorized_keys known_hosts
`)

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

function kindOfType(type: string): FileKind {
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  return type.startsWith('audio/') ? 'audio' : 'pdf'
}

export function fileKindOf(name: string): FileKind {
  if (TEXT_NAMES.has(name.toLowerCase())) return 'text'
  // The hub decides with the same list which files it serves as media.
  const type = viewableTypeOf(name)
  if (type !== null) return kindOfType(type)
  const extension = extensionOf(name)
  if (TEXT.has(extension)) return 'text'
  if (MARKUP.has(extension)) return 'markup'
  if (ARCHIVE.has(extension)) return 'archive'
  if (DOCUMENT.has(extension)) return 'document'
  return PROGRAM.has(extension) ? 'program' : 'unknown'
}

const none = (why: 'archive' | 'document' | 'program'): PreviewPlan => ({
  view: 'none',
  none: { why },
})

function within(what: 'image' | 'pdf', size: number, limit: number): PreviewPlan {
  return size > limit
    ? { view: 'none', none: { why: 'too-large', what, size, limit } }
    : { view: what }
}

/** How a file of this name and size opens. */
export function previewPlan(name: string, size: number): PreviewPlan {
  const kind = fileKindOf(name)
  switch (kind) {
    case 'text':
      return { view: 'text', markup: false, follow: extensionOf(name) === 'log' }
    case 'markup':
      return { view: 'text', markup: true, follow: false }
    case 'image':
      return within('image', size, IMAGE_MAX_BYTES)
    case 'pdf':
      return within('pdf', size, PDF_MAX_BYTES)
    case 'video':
    case 'audio':
      return { view: kind }
    case 'archive':
    case 'document':
    case 'program':
      return none(kind)
    case 'unknown':
      return { view: 'probe' }
  }
}

/** Whether a file may be edited, as far as its name and size tell. The hub has the last word when it opens. */
export function canEditByName(name: string, size: number | null): boolean {
  const kind = fileKindOf(name)
  return (kind === 'text' || kind === 'markup') && size !== null && size <= EDIT_MAX_BYTES
}

/** Text has no zero byte. */
export function looksLikeText(head: Uint8Array): boolean {
  return !head.includes(0)
}
