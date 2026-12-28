// The design catalogue in the browser. The address says what is shown: `#<system>`, `#<system>/<widget>`,
// or the id of one entry. The search looks inside the chosen system.
const THEME_KEY = 'design-catalogue-theme'
const root = document.documentElement
const search = document.getElementById('search')
const themeButton = document.getElementById('theme')
const nothing = document.getElementById('nothing')
const back = document.querySelector('.back')
const all = (selector, from = document) => [...from.querySelectorAll(selector)]

function setTheme(theme) {
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  const other = theme === 'dark' ? 'light' : 'dark'
  themeButton.textContent = other === 'light' ? 'Light' : 'Dark'
  themeButton.setAttribute('aria-label', `Show in ${other}`)
}

function placeOf(hash) {
  const [system = '', widget = null] = hash.split('/')
  const entry = system === '' ? null : document.getElementById(system)
  if (entry?.classList.contains('entry')) {
    const section = entry.closest('.widget')
    return { system: section.dataset.system, widget: section.dataset.widget, entry }
  }
  const known = document.querySelector(`.systems [data-system="${CSS.escape(system)}"]`) !== null
  return { system: known ? system : 'all', widget, entry: null }
}

const isIn = (system, element) => system === 'all' || element.dataset.system === system

function markLinks({ system, widget }) {
  for (const link of all('.systems a')) {
    link.toggleAttribute('data-on', link.dataset.system === system)
  }
  for (const link of all('.widgets a')) {
    link.hidden = system !== 'all' && !link.dataset.systems.split(' ').includes(system)
    link.href = `#${system}/${link.dataset.widget}`
    link.toggleAttribute('data-on', link.dataset.widget === widget)
  }
}

/** Every entry when nothing is searched, otherwise those with all the words. */
function filterEntries(section, words) {
  for (const entry of all('.entry', section)) {
    entry.hidden = !words.every((word) => entry.dataset.words.includes(word))
  }
  for (const box of all('.group, .folded', section)) {
    box.hidden = box.querySelector('.entry:not([hidden])') === null
  }
  return section.querySelector('.entry:not([hidden])') !== null
}

function show() {
  const place = placeOf(decodeURIComponent(location.hash.slice(1)))
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  const searching = words.length > 0
  markLinks(place)
  let shown = 0
  for (const overview of all('.overview')) {
    overview.hidden = searching || place.widget !== null || !isIn(place.system, overview)
    if (!overview.hidden) shown += 1
  }
  for (const section of all('.widget')) {
    const wanted = place.widget === null ? searching : section.dataset.widget === place.widget
    const found = wanted && isIn(place.system, section) && filterEntries(section, words)
    section.hidden = !found
    if (found) shown += 1
    for (const folded of all('.folded', section)) {
      folded.open = searching || folded.contains(place.entry)
    }
  }
  nothing.hidden = shown > 0
  back.hidden = place.widget === null
  back.firstElementChild.href = `#${place.system}`
  return place
}

function go() {
  const { entry, system } = show()
  const chosen = document.querySelector(`.systems [data-system="${system}"]`)
  chosen.scrollIntoView({ block: 'nearest', inline: 'center' })
  for (const marked of all('.entry[data-on]')) marked.removeAttribute('data-on')
  if (entry === null) return window.scrollTo(0, 0)
  entry.setAttribute('data-on', '')
  entry.scrollIntoView({ block: 'start' })
}

const kept = localStorage.getItem(THEME_KEY)
const preferred = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
setTheme(kept === 'dark' || kept === 'light' ? kept : preferred)
themeButton.addEventListener('click', () => {
  const theme = root.classList.contains('dark') ? 'light' : 'dark'
  localStorage.setItem(THEME_KEY, theme)
  setTheme(theme)
})
search.addEventListener('input', show)
window.addEventListener('hashchange', go)
go()
