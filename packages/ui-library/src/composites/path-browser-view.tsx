/**
 * Navigates a {@link PathSource} — drill in, jump to a suggested root, create a folder, type a path —
 * and reports the chosen absolute path. It knows no transport: the node's disk, a file-manager target
 * or a fixture all arrive as a source.
 *
 * Opening the view never reports a path: the stored value stays as it is until the operator navigates
 * or types (the initial listing is seeded from the value, not committed).
 */
import { Folder } from 'lucide-react'
import { type JSX, useCallback, useEffect, useState } from 'react'
import { useUiText } from '../contexts/ui-text'
import {
  joinPath,
  type PathListing,
  type PathSource,
  pathBreadcrumb,
} from '../headless/path-browser-model'
import { formatLocaleFixed } from '../lib/format-locale'
import { Button } from '../primitives/button'
import { Input } from '../primitives/input'

export interface PathBrowserViewProps {
  readonly source: PathSource
  readonly value: string
  readonly onChange: (path: string) => void
  /** Offer "new folder" (when the source can). Default true. */
  readonly allowCreate?: boolean
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback
}

const fmtGb = (bytes: number): string => `${formatLocaleFixed(bytes / 1_000_000_000, 1)} GB` // i18n-ignore: SI unit symbol

export function PathBrowserView({
  source,
  value,
  onChange,
  allowCreate = true,
}: PathBrowserViewProps): JSX.Element {
  const t = useUiText()
  const [chips, setChips] = useState<readonly string[]>([])
  const [current, setCurrent] = useState<string>(value)
  const [result, setResult] = useState<PathListing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newName, setNewName] = useState<string>('')

  // `select` controls whether the browsed path is committed: operator navigation selects it, the
  // initial listing does not — otherwise opening the view would overwrite the stored path with
  // whichever folder it happened to land on.
  const browse = useCallback(
    async (path: string, select: boolean) => {
      setError(null)
      try {
        const listing = await source.browse(path)
        setResult(listing)
        setCurrent(listing.path)
        if (select) onChange(listing.path)
      } catch (e) {
        setError(errorText(e, t('uiLibrary.pathBrowser.browseFailed', 'browse failed')))
      }
    },
    [source, onChange, t],
  )

  useEffect(() => {
    setCurrent(value)
    void (async () => {
      try {
        setChips(await source.roots())
      } catch (e) {
        // The node may not run a browse provider at all: degrade to the manual input.
        setChips([])
        setResult(null)
        setError(
          e instanceof Error && /not available on node/i.test(e.message)
            ? t(
                'uiLibrary.pathBrowser.notBrowsable',
                "This node can't be browsed remotely. Enter the path manually.",
              )
            : errorText(e, t('uiLibrary.pathBrowser.unavailable', 'browse unavailable')),
        )
        return
      }
      await browse(value.startsWith('/') ? value : '/', false)
    })()
    // Re-read when the source changes (another node); `value` seeds only the first listing.
  }, [source]) // eslint-disable-line react-hooks/exhaustive-deps

  const createFolder = async (): Promise<void> => {
    const name = newName.trim()
    if (name === '' || !result || !source.createDir) return
    setError(null)
    try {
      await source.createDir(joinPath(result.path, name))
      setNewName('')
      await browse(result.path, true)
    } catch (e) {
      setError(errorText(e, t('uiLibrary.pathBrowser.createFailed', 'create failed')))
    }
  }

  const crumbs = result ? pathBreadcrumb(result.path) : []
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex flex-wrap gap-1">
        {chips.map((root) => (
          <Button
            key={root}
            variant="outline"
            size="xs"
            className="font-mono"
            onClick={() => void browse(root, true)}
          >
            {root}
          </Button>
        ))}
      </div>
      {/* Manual entry is always available: it is the only way to set a path on a node that cannot be browsed. */}
      <Input
        value={current}
        onChange={(ev) => {
          setCurrent(ev.target.value)
          onChange(ev.target.value)
        }}
        placeholder={t('uiLibrary.pathBrowser.placeholder', '/absolute/path')}
        className="w-full font-mono text-caption"
      />
      {crumbs.length > 0 && (
        <nav
          aria-label={t('uiLibrary.pathBrowser.breadcrumb', 'Current folder')}
          className="flex flex-wrap items-center gap-1"
        >
          {crumbs.map((crumb, index) => (
            <span key={crumb.path} className="flex items-center gap-1">
              {index > 0 && <span className="text-foreground-subtle">/</span>}
              <Button
                variant="ghost"
                size="xs"
                aria-current={index === crumbs.length - 1 ? 'page' : undefined}
                onClick={() => void browse(crumb.path, true)}
              >
                {crumb.label}
              </Button>
            </span>
          ))}
        </nav>
      )}
      {result && result.freeBytes !== null && result.totalBytes !== null && (
        <div className="text-caption text-foreground-subtle">
          {t('uiLibrary.pathBrowser.free', '{{free}} free / {{total}}', {
            free: fmtGb(result.freeBytes),
            total: fmtGb(result.totalBytes),
          })}
        </div>
      )}
      <div className="max-h-40 space-y-0.5 overflow-y-auto">
        {result?.entries.map((entry) => (
          <Button
            key={entry.path}
            variant="ghost"
            size="xs"
            className="w-full justify-start truncate"
            onClick={() => void browse(entry.path, true)}
          >
            <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {entry.name}
          </Button>
        ))}
      </div>
      {allowCreate && source.createDir && (
        <div className="flex gap-1">
          <Input
            value={newName}
            onChange={(ev) => setNewName(ev.target.value)}
            placeholder={t('uiLibrary.pathBrowser.newFolder', 'new folder')}
            className="flex-1 text-xs"
          />
          <Button variant="outline" size="sm" onClick={() => void createFolder()}>
            {t('uiLibrary.pathBrowser.create', 'Create')}
          </Button>
        </div>
      )}
      {error && <div className="text-caption text-danger">{error}</div>}
    </div>
  )
}
