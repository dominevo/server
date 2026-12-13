import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { figmaName, type GalleryEntry } from './gallery-model'

/**
 * One component as a frame: its name as the heading, and every variant as a
 * labelled frame whose `data-figma-name` is the same `Component / Axis=value`
 * string the label shows.
 */
export function GalleryBlock({ entry }: { readonly entry: GalleryEntry }): ReactNode {
  const { t } = useTranslation()
  const headingId = `gallery-${entry.component}`
  const grid = entry.wide
    ? 'grid grid-cols-1 gap-3'
    : 'grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3'
  return (
    <section
      id={headingId}
      data-figma-name={entry.component}
      aria-labelledby={`${headingId}-title`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-background p-3"
    >
      <h2 id={`${headingId}-title`} className="text-title font-semibold text-foreground">
        {entry.component}
      </h2>
      {entry.limit ? (
        <p className="text-caption text-foreground-subtle">
          {t('designGallery.limit', { reason: entry.limit })}
        </p>
      ) : null}
      <div className={grid}>
        {entry.variants.map((variant) => {
          const name = figmaName(entry.component, variant.name)
          return (
            <figure key={variant.name} className="flex min-w-0 flex-col gap-1.5">
              <figcaption className="break-all font-mono text-caption text-foreground-muted">
                {name}
              </figcaption>
              <div
                data-figma-name={name}
                className="min-w-0 rounded-md border border-dashed border-border-subtle bg-background p-3"
              >
                {variant.render()}
              </div>
            </figure>
          )
        })}
      </div>
    </section>
  )
}
