import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@dominevo/ui-library'
import {
  COLOR_TOKENS,
  RADIUS_TOKENS,
  SPACING_TOKENS,
  TYPE_TOKENS,
  type RadiusToken,
  type SpacingToken,
} from './tokens-model'

/** The text-size utility of each theme type token (a literal, so Tailwind emits it). */
const TYPE_CLASS: Readonly<Record<string, string>> = {
  xs: 'text-xs',
  caption: 'text-caption',
  label: 'text-label',
  body: 'text-body',
  'body-lg': 'text-body-lg',
  title: 'text-title',
  heading: 'text-heading',
  display: 'text-display',
}

const RADIUS_CLASS: Readonly<Record<string, string>> = {
  sm: 'rounded-sm',
  md: 'rounded-md',
  lg: 'rounded-lg',
  xl: 'rounded-xl',
}

const SPACING_CLASS: Readonly<Record<string, string>> = {
  '1': 'w-1',
  '2': 'w-2',
  '3': 'w-3',
  '4': 'w-4',
  '6': 'w-6',
  '8': 'w-8',
}

/** Utilities the Tokens block spells literally; the coverage spec compares them with the theme. */
export const TOKEN_CLASS_NAMES: readonly string[] = Object.keys(TYPE_CLASS)

function Frame({
  name,
  children,
}: {
  readonly name: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="break-all font-mono text-caption text-foreground-muted">
        {name}
      </figcaption>
      <div
        data-figma-name={name}
        className="flex min-h-14 flex-col justify-center gap-1 rounded-lg border border-border bg-surface p-2"
      >
        {children}
      </div>
    </figure>
  )
}

function RadiusSample({ token }: { readonly token: RadiusToken }): ReactNode {
  return (
    <Frame name={`Token / Radius=${token.name}`}>
      <div
        className={`h-10 w-16 border border-border-strong bg-surface-hover ${RADIUS_CLASS[token.name] ?? ''}`}
      />
      <span className="font-mono text-caption text-foreground-subtle">{token.value}</span>
    </Frame>
  )
}

function SpacingSample({ token }: { readonly token: SpacingToken }): ReactNode {
  return (
    <Frame name={`Token / Spacing=${token.name}`}>
      <div className={`h-4 bg-primary ${SPACING_CLASS[token.name] ?? ''}`} />
      <span className="font-mono text-caption text-foreground-subtle">{token.rem}</span>
    </Frame>
  )
}

export function TokensBlock(): ReactNode {
  const { t } = useTranslation()
  return (
    <section
      data-figma-name="Tokens"
      className="flex flex-col gap-4"
      aria-labelledby="gallery-tokens"
    >
      <h2 id="gallery-tokens" className="text-title font-semibold text-foreground">
        {t('designGallery.tokens.title')}
      </h2>
      <p className="text-body text-foreground-muted">{t('designGallery.tokens.hint')}</p>

      <h3 className="text-label font-semibold uppercase text-foreground-muted">
        {t('designGallery.tokens.colour')}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
        {COLOR_TOKENS.map((token) => (
          <Frame key={token.name} name={`Token / Color=${token.name}`}>
            <div
              className="h-10 rounded-md border border-border"
              // ui-check-ok: the swatch IS the token, drawn by its CSS variable name
              style={{ background: `var(--color-${token.name})` }}
            />
            <span className="font-mono text-caption text-foreground-subtle">
              {token.dark} / {token.light}
            </span>
          </Frame>
        ))}
      </div>

      <h3 className="text-label font-semibold uppercase text-foreground-muted">
        {t('designGallery.tokens.radius')}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
        {RADIUS_TOKENS.map((token) => (
          <RadiusSample key={token.name} token={token} />
        ))}
      </div>

      <h3 className="text-label font-semibold uppercase text-foreground-muted">
        {t('designGallery.tokens.spacing')}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
        {SPACING_TOKENS.map((token) => (
          <SpacingSample key={token.name} token={token} />
        ))}
      </div>

      <h3 className="text-label font-semibold uppercase text-foreground-muted">
        {t('designGallery.tokens.type')}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
        {TYPE_TOKENS.map((token) => (
          <Frame key={token.name} name={`Token / Type=${token.name}`}>
            <span className={`text-foreground ${TYPE_CLASS[token.name] ?? ''}`}>
              {t('designGallery.tokens.typeSample')}
            </span>
            <Badge variant="neutral" size="sm">
              {token.size}
            </Badge>
          </Frame>
        ))}
      </div>
    </section>
  )
}
