/** The page of the site: everything is in it, `page/catalogue.js` only shows and hides. */
import { SYSTEMS, type SystemInfo } from './model.js'
import {
  type EntryGroup,
  groupsOf,
  type SiteEntry,
  type SitePicture,
  type SiteStatus,
  type SiteWidget,
} from './site-model.js'

export interface PageInfo {
  /** The day, `2026-12-28`. */
  readonly made: string
  readonly commit: string
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}
export const escapeHtml = (text: string): string =>
  text.replaceAll(/[&<>"]/g, (character) => ESCAPES[character] ?? character)

const hrefOf = (href: string): string =>
  escapeHtml(href.split('/').map(encodeURIComponent).join('/'))

function pictureHtml(picture: SitePicture, only: boolean, alt: string): string {
  const { look, href, width, height } = picture
  // The only one there is stays, whatever the page looks like.
  const shown = only ? 'any' : look
  if (href === null) return `<div class="none" data-look="${shown}">No picture in this run</div>`
  const target = hrefOf(href)
  return `<a class="shot" data-look="${shown}" href="${target}" target="_blank" rel="noopener"><img src="${target}" width="${width}" height="${height}" loading="lazy" alt="${escapeHtml(alt)}"></a>`
}

function statusHtml(status: SiteStatus): string {
  if (status.kind === 'approved') {
    const note = status.note === undefined ? '' : `<p class="note">${escapeHtml(status.note)}</p>`
    return `<p class="status"><span class="badge">Approved, not built yet</span> #${status.issue}, <time>${status.date}</time></p>${note}`
  }
  return status.use === 'placed'
    ? '<p class="status">In the app today, no longer offered</p>'
    : '<p class="status">In the app today</p>'
}

function entryHtml(entry: SiteEntry, widget: SiteWidget): string {
  const { id, name, group, pictures, status, sheet } = entry
  const only = pictures.length === 1
  const look = only && pictures[0]?.look !== 'any' ? `, drawn only in ${pictures[0]?.look}` : ''
  const words = [widget.name, widget.systemName, group, name, id].join(' ').toLowerCase()
  const width = Math.max(0, ...pictures.map((picture) => picture.width))
  return `<figure class="entry${sheet ? ' sheet' : ''}" id="${escapeHtml(id)}" data-words="${escapeHtml(words)}" style="--w:${width}px">
${pictures.map((picture) => pictureHtml(picture, only, `${widget.name}, ${group}, ${name}`)).join('\n')}
<figcaption><a class="name" href="#${escapeHtml(id)}">${escapeHtml(name)}</a>${look}${statusHtml(status)}</figcaption>
</figure>`
}

const groupHtml = (group: EntryGroup, widget: SiteWidget): string => `<div class="group">
<h3>${escapeHtml(group.name)}</h3>
<div class="entries">
${group.entries.map((entry) => entryHtml(entry, widget)).join('\n')}
</div>
</div>`

function foldedHtml(title: string, entries: readonly SiteEntry[], widget: SiteWidget): string {
  if (entries.length === 0) return ''
  return `<details class="folded">
<summary>${title} <span class="count">${entries.length}</span></summary>
${groupsOf(entries)
  .map((group) => groupHtml(group, widget))
  .join('\n')}
</details>`
}

const usedAs = (entry: SiteEntry, use: 'placed' | 'limit'): boolean =>
  entry.status.kind === 'built' && entry.status.use === use

function widgetHtml(widget: SiteWidget): string {
  const limits = widget.entries.filter((entry) => usedAs(entry, 'limit'))
  const placed = widget.entries.filter((entry) => usedAs(entry, 'placed'))
  const variants = widget.entries.filter(
    (entry) => !usedAs(entry, 'limit') && !usedAs(entry, 'placed'),
  )
  return `<section class="widget" data-system="${widget.system}" data-widget="${widget.slug}" hidden>
<h2>${escapeHtml(widget.name)}</h2>
<p class="about">${escapeHtml(widget.systemName)}</p>
${groupsOf(variants)
  .map((group) => groupHtml(group, widget))
  .join('\n')}
${foldedHtml('Limit cases', limits, widget)}
${foldedHtml('On pages made earlier, no longer offered', placed, widget)}
</section>`
}

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

function cardHtml(widget: SiteWidget): string {
  const cover = widget.entries.find(({ status }) => status.kind === 'built') ?? widget.entries[0]
  const drawn = widget.entries.filter(({ status }) => status.kind === 'approved').length
  const pictures = cover?.pictures ?? []
  const images = pictures
    .map(({ look, href }) =>
      href === null
        ? ''
        : `<img data-look="${pictures.length === 1 ? 'any' : look}" src="${hrefOf(href)}" loading="lazy" alt="">`,
    )
    .join('')
  const approved = drawn === 0 ? '' : ` <span class="badge">${drawn} not built yet</span>`
  return `<a class="card" href="#${widget.system}/${widget.slug}">
<span class="cover">${images}</span>
<span class="card-name">${escapeHtml(widget.name)}</span>
<span class="card-count">${plural(widget.entries.length - drawn, 'variant')}${approved}</span>
</a>`
}

function overviewHtml(system: SystemInfo, widgets: readonly SiteWidget[]): string {
  const own = widgets.filter((widget) => widget.system === system.id)
  const inside =
    own.length === 0
      ? `<p class="empty">${escapeHtml(system.whenEmpty ?? 'Nothing here.')}</p>`
      : `<div class="cards">\n${own.map(cardHtml).join('\n')}\n</div>`
  return `<section class="overview" data-system="${system.id}" hidden>
<h2>${escapeHtml(system.name)}</h2>
<p class="about">${escapeHtml(system.about)}</p>
${inside}
</section>`
}

function widgetLinks(widgets: readonly SiteWidget[]): string {
  const bySlug = [...new Map(widgets.map((widget) => [widget.slug, widget])).values()].toSorted(
    (a, b) => a.name.localeCompare(b.name, 'en'),
  )
  return bySlug
    .map(({ slug, name }) => {
      const systems = widgets.filter((widget) => widget.slug === slug).map(({ system }) => system)
      return `<a href="#all/${slug}" data-widget="${slug}" data-systems="${systems.join(' ')}">${escapeHtml(name)}</a>`
    })
    .join('\n')
}

export function pageHtml(widgets: readonly SiteWidget[], info: PageInfo): string {
  const systems = [{ id: 'all', name: 'All' }, ...SYSTEMS]
    .map(({ id, name }) => `<a href="#${id}" data-system="${id}">${escapeHtml(name)}</a>`)
    .join('\n')
  return `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Dominevo design catalogue</title>
<link rel="stylesheet" href="catalogue.css">
<script src="catalogue.js" defer></script>
</head>
<body>
<header class="top">
<h1><a href="#all">Design catalogue</a></h1>
<input id="search" type="search" placeholder="Search widgets, styles, sizes" aria-label="Search">
<button id="theme" type="button">Light</button>
<nav class="systems" aria-label="Systems">
${systems}
</nav>
</header>
<div class="frame">
<nav class="widgets" aria-label="Widgets">
${widgetLinks(widgets)}
</nav>
<main>
<p class="back" hidden><a href="#all">All widgets</a></p>
<p class="empty" id="nothing" hidden>Nothing matches.</p>
${SYSTEMS.map((system) => overviewHtml(system, widgets)).join('\n')}
${widgets.map(widgetHtml).join('\n')}
<footer>Drawn by the code with invented data. Made ${info.made} from ${escapeHtml(info.commit)}.</footer>
</main>
</div>
</body>
</html>
`
}
