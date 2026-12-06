import { Button, formatLocaleDate, useAddonsGetVersions } from '@dominevo/ui-library'
import { Check, Download, Loader2, Upload, X } from 'lucide-react'
import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { hiddenOlderVersionCount, isDeprecatedVersion, versionsForPicker } from './visible-versions'

interface VersionPickerProps {
  packageName: string
  currentVersion: string
  /**
   * Where the currently-installed copy came from. When `'upload'` or
   * `'local'`, the picker still shows the Install button on the matching
   * npm version row — re-installing from npm is the canonical way to
   * "switch back" from a CLI-pushed / uploaded blob to the registry
   * release of the same number. Registry-sourced rows (npm or absent)
   * also offer Re-install on the current version.
   */
  installSource?: 'npm' | 'local' | 'upload'
  onInstall: (version: string) => void
  onClose: () => void
  /**
   * Selection mode (update flow): when set, clicking a row SELECTS the
   * version (reported via `onSelect`) instead of installing it — the
   * caller's adjacent "Update" button performs the install. `selectedVersion`
   * marks the currently-selected row.
   */
  onSelect?: (version: string) => void
  selectedVersion?: string
  /** Render in flow (inside a dialog) instead of as a popover anchored to its parent. */
  inline?: boolean
}

function positionBelowParent(el: HTMLDivElement | null): void {
  if (!el) return
  const rect = el.parentElement?.getBoundingClientRect()
  if (!rect) return
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top
  if (spaceBelow < 280 && spaceAbove > spaceBelow) {
    el.style.bottom = `${window.innerHeight - rect.top + 4}px`
    el.style.top = 'auto'
  } else {
    el.style.top = `${rect.bottom + 4}px`
    el.style.bottom = 'auto'
  }
  el.style.right = `${window.innerWidth - rect.right}px`
}

export function VersionPicker({
  packageName,
  currentVersion,
  installSource,
  onInstall,
  onClose,
  onSelect,
  selectedVersion,
  inline = false,
}: VersionPickerProps) {
  const { t } = useTranslation()
  const isOverridden = installSource === 'upload' || installSource === 'local'
  const [showOlder, setShowOlder] = useState(false)
  const { data: versions, isLoading, isError } = useAddonsGetVersions({ name: packageName })
  const listed = versions ? versionsForPicker(versions, showOlder) : []
  const hiddenOlder = versions ? hiddenOlderVersionCount(versions) : 0

  return (
    <div
      className={
        inline
          ? 'w-full overflow-hidden rounded-lg border border-border bg-surface'
          : 'fixed z-50 w-72 rounded-lg border border-border bg-surface shadow-xl overflow-hidden'
      }
      ref={inline ? undefined : positionBelowParent}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border">
        <span className="text-caption uppercase tracking-wide text-foreground-subtle font-medium">
          {t('addons.versionPicker.versions', 'Versions')}
        </span>
        <Button
          variant="unstyled"
          type="button"
          onClick={onClose}
          className="text-foreground-subtle hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </Button>
      </div>

      {/* Source banner — visible only when the installed copy bypassed
          the npm registry. The matching-version row below stays
          installable so the operator can swap back to the registry
          release without bumping the version number. */}
      {isOverridden && (
        <div className="flex items-start gap-2 px-3 py-2 border-b border-border bg-info/10 text-caption">
          <Upload className="h-3 w-3 mt-0.5 text-info shrink-0" />
          <div className="text-info">
            <span className="font-semibold">
              {t('addons.versionPicker.inPlace', {
                kind:
                  installSource === 'upload'
                    ? t('addons.versionPicker.uploadedCopy', 'Uploaded copy')
                    : t('addons.versionPicker.localCopy', 'Local copy'),
              })}
            </span>{' '}
            <Trans
              i18nKey="addons.versionPicker.reinstall"
              values={{ version: currentVersion }}
              components={{ mono: <span className="font-mono" /> }}
            />
          </div>
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-6 text-caption text-foreground-subtle">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('addons.versionPicker.loadingVersions', 'Loading versions...')}
        </div>
      )}

      {isError && (
        <div className="px-3 py-4 text-center text-caption text-danger">
          {t('addons.versionPicker.registryError', 'Could not load versions from the registry.')}
        </div>
      )}

      {/* Version list — latest and non-deprecated rows. Older deprecated
          versions stay behind an explicit control so a rollback is still
          possible. */}
      {listed.length > 0 && (
        <div className="max-h-64 overflow-auto divide-y divide-border">
          {listed.map((v) => {
            const isCurrent = v.version === currentVersion
            const isSelected = onSelect !== undefined && v.version === selectedVersion
            const isPreRelease = /-(alpha|beta|rc|dev|canary|next)/i.test(v.version)
            const rowBody = (
              <>
                <span
                  className={`font-mono flex-1 text-left ${isCurrent ? 'text-primary font-semibold' : isPreRelease ? 'text-warning' : 'text-foreground'}`}
                >
                  {v.version}
                </span>
                {isCurrent && (
                  <span className="text-caption rounded-full px-1.5 py-0.5 font-medium bg-primary/10 text-primary">
                    {t('common.current')}
                  </span>
                )}
                {v.distTags.map((tag) => (
                  <span
                    key={tag}
                    className={`text-caption rounded-full px-1.5 py-0.5 font-medium ${
                      tag === 'latest'
                        ? 'bg-success/15 text-success'
                        : tag === 'beta'
                          ? 'bg-warning/15 text-warning'
                          : 'bg-surface-hover text-foreground-subtle'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
                {isDeprecatedVersion(v) && (
                  <span className="text-caption text-danger line-through">
                    {t('common.deprecated')}
                  </span>
                )}
                <span className="text-caption text-foreground-subtle shrink-0">
                  {formatLocaleDate(v.publishedAt)}
                </span>
              </>
            )
            // Selection mode: the whole row is the selection affordance —
            // the caller's Update button performs the install.
            if (onSelect) {
              return (
                <Button
                  variant="unstyled"
                  key={v.version}
                  type="button"
                  aria-label={t('addons.versionPicker.select', 'Select {{version}}', {
                    version: v.version,
                  })}
                  onClick={() => onSelect(v.version)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-caption ${isSelected ? 'bg-primary/5' : 'hover:bg-surface-hover'} transition-colors`}
                >
                  {rowBody}
                  {isSelected ? (
                    <Check className="h-3 w-3 text-primary shrink-0" />
                  ) : (
                    <span className="w-3 shrink-0" />
                  )}
                </Button>
              )
            }
            return (
              <div
                key={v.version}
                className={`flex items-center gap-2 px-3 py-2 text-caption ${isCurrent ? 'bg-primary/5' : 'hover:bg-surface-hover'} transition-colors`}
              >
                {rowBody}
                <Button
                  variant="unstyled"
                  type="button"
                  onClick={() => onInstall(v.version)}
                  className="shrink-0 rounded p-0.5 hover:bg-primary/20 text-foreground-subtle hover:text-primary transition-colors"
                  title={
                    isCurrent
                      ? t(
                          'addons.versionPicker.reInstallFromNpm',
                          'Re-install {{version}} from npm',
                          { version: v.version },
                        )
                      : t('addons.versionPicker.install', 'Install {{version}}', {
                          version: v.version,
                        })
                  }
                >
                  <Download className="h-3 w-3" />
                </Button>
              </div>
            )
          })}
        </div>
      )}

      {!isLoading && !isError && versions && versions.length === 0 && (
        <div className="py-4 text-center text-caption text-foreground-subtle">
          {t('addons.versionPicker.noVersionsFound', 'No versions found')}
        </div>
      )}

      {hiddenOlder > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto w-full justify-start rounded-none border-t border-border px-3 py-2 text-left text-caption font-normal text-foreground-subtle"
          onClick={() => setShowOlder((current) => !current)}
        >
          {showOlder
            ? t('addons.versionPicker.hideOlder', 'Hide older versions')
            : t('addons.versionPicker.showOlder', 'Show older versions ({{count}})', {
                count: hiddenOlder,
              })}
        </Button>
      )}
    </div>
  )
}
