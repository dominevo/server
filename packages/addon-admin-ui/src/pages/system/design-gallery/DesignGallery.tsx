/**
 * System → Design gallery (`/system/design-gallery`, planning#1208): every
 * ui-library component in its real variants and states, drawn from static
 * fixtures (no hub call), so the page can be captured into Figma and each
 * block turned into a Figma component. Frames carry `data-figma-name`
 * (`Component / Axis=value`), the same text as the visible label.
 */
import { Tabs, TabsList, TabsTrigger } from '@dominevo/ui-library'
import { Palette } from 'lucide-react'
import { type ReactNode, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AdminPage } from '../../../components/AdminPage'
import pending from './gallery-pending.json'
import { GalleryBlock } from './GalleryBlock'
import { GALLERY_ENTRIES } from './registry'
import { TokensBlock } from './TokensBlock'

const THEME_PARAM = 'theme'
const WIDTH_PARAM = 'width'

const THEMES = ['page', 'light', 'dark'] as const
type GalleryTheme = (typeof THEMES)[number]

const WIDTHS = ['desktop', 'tablet', 'phone'] as const
type GalleryWidth = (typeof WIDTHS)[number]

/** The frame's width per switch value (literal classes, so Tailwind emits them). */
const WIDTH_CLASS: Readonly<Record<GalleryWidth, string>> = {
  desktop: 'w-full',
  tablet: 'w-full max-w-[768px]',
  phone: 'w-full max-w-[390px]',
}

/** `light` / `dark` re-theme the subtree (the token blocks are scoped to those classes). */
const THEME_CLASS: Readonly<Record<GalleryTheme, string>> = {
  page: '',
  light: 'light',
  dark: 'dark',
}

function oneOf<T extends string>(all: readonly T[], value: string | null, fallback: T): T {
  return all.find((candidate) => candidate === value) ?? fallback
}

function useSwitch<T extends string>(
  param: string,
  all: readonly T[],
  fallback: T,
): readonly [T, (next: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const value = oneOf(all, searchParams.get(param), fallback)
  const set = useCallback(
    (next: string): void => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          params.set(param, next)
          return params
        },
        { replace: true },
      )
    },
    [param, setSearchParams],
  )
  return [value, set]
}

function Switcher({
  label,
  values,
  value,
  onChange,
  catalogPrefix,
}: {
  readonly label: string
  readonly values: readonly string[]
  readonly value: string
  readonly onChange: (next: string) => void
  readonly catalogPrefix: string
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2">
      <span className="text-label text-foreground-muted">{label}</span>
      <Tabs value={value} onValueChange={onChange} appearance="pills">
        <TabsList>
          {values.map((v) => (
            <TabsTrigger key={v} value={v}>
              {t(`${catalogPrefix}.${v}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}

export function DesignGalleryPage(): ReactNode {
  const { t } = useTranslation()
  const [theme, setTheme] = useSwitch<GalleryTheme>(THEME_PARAM, THEMES, 'page')
  const [width, setWidth] = useSwitch<GalleryWidth>(WIDTH_PARAM, WIDTHS, 'desktop')
  return (
    <AdminPage
      icon={Palette}
      title={t('designGallery.title')}
      subtitle={t('designGallery.subtitle')}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Switcher
            label={t('designGallery.theme.label')}
            values={THEMES}
            value={theme}
            onChange={setTheme}
            catalogPrefix="designGallery.theme"
          />
          <Switcher
            label={t('designGallery.width.label')}
            values={WIDTHS}
            value={width}
            onChange={setWidth}
            catalogPrefix="designGallery.width"
          />
        </div>
        <div
          data-figma-name="Design gallery"
          data-theme-mode={theme}
          className={`flex flex-col gap-4 rounded-lg bg-background p-3 text-foreground ${THEME_CLASS[theme]} ${WIDTH_CLASS[width]}`}
        >
          <TokensBlock />
          {GALLERY_ENTRIES.map((entry) => (
            <GalleryBlock key={entry.component} entry={entry} />
          ))}
          <section data-figma-name="Not yet drawn" className="flex flex-col gap-2">
            <h2 className="text-title font-semibold text-foreground">
              {t('designGallery.pending.title', {
                count: pending.names.length,
              })}
            </h2>
            <p className="text-body text-foreground-muted">{t('designGallery.pending.hint')}</p>
            <p className="break-words font-mono text-caption text-foreground-subtle">
              {pending.names.join(', ')}
            </p>
          </section>
        </div>
      </div>
    </AdminPage>
  )
}
