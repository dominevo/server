/**
 * `ui:shots` entry — the admin-ui `main.tsx` (the `/sso-complete` landing page
 * included, so an OAuth outcome can be shot) plus the harness switches read from
 * the URL:
 *   ?fx=<area,area|all>   fixture areas (scripts/ui/shots/fixtures/)
 *   ?theme=light|dark     the theme provider's stored mode
 * Both are kept in sessionStorage so in-app navigation keeps them.
 */
import * as Sdk from '@dominevo/sdk'
import * as Types from '@dominevo/types'
import * as UiLibrary from '@dominevo/ui-library'
import { createRoot } from 'react-dom/client'

declare global {
  interface Window {
    __dominevoUiLibrary: typeof UiLibrary
    __dominevoSdk: typeof Sdk
    __dominevoTypes: typeof Types
  }
}
window.__dominevoUiLibrary = UiLibrary
window.__dominevoSdk = Sdk
window.__dominevoTypes = Types

const params = new URLSearchParams(window.location.search)
for (const key of ['fx', 'theme'] as const) {
  const v = params.get(key)
  if (v) sessionStorage.setItem(`ui-shots:${key}`, v)
}
localStorage.setItem('dominevo-theme-mode', sessionStorage.getItem('ui-shots:theme') ?? 'light')
localStorage.setItem('dominevo:sidebar-collapsed-groups', '[]')

// After the storage writes: the theme provider and the sidebar read them at import.
await import('./harness.css')
await import('@admin/i18n')
// The same boot as `main.tsx`: the names of values and kinds come from these catalogs.
const { bootFrameworkCatalogs } = await import('@admin/i18n/framework-catalogs')
await bootFrameworkCatalogs()
const { App } = await import('@admin/App')
const { mountSsoComplete } = await import('@admin/pages/SsoComplete')
const root = document.getElementById('root')
if (root === null) throw new Error('ui:shots: #root missing')
if (window.location.pathname === '/sso-complete') {
  mountSsoComplete(createRoot(root))
} else if (window.location.pathname.startsWith('/bosch-signin')) {
  const { BoschFormsPreview } = await import('./bosch-forms')
  createRoot(root).render(<BoschFormsPreview />)
} else if (window.location.pathname.startsWith('/phone-tables-preview')) {
  const { PhoneTablesPreview } = await import('./phone-tables-preview')
  createRoot(root).render(<PhoneTablesPreview />)
} else if (window.location.pathname.startsWith('/ffmpeg-params-preview')) {
  const { FfmpegParamsPreview } = await import('./ffmpeg-params-preview')
  createRoot(root).render(<FfmpegParamsPreview />)
} else if (window.location.pathname.startsWith('/battery-details-preview')) {
  const { BatteryDetailsPreview } = await import('./battery-details-preview')
  createRoot(root).render(<BatteryDetailsPreview />)
} else if (window.location.pathname.startsWith('/form-save-bar-preview')) {
  const { FormSaveBarPreview } = await import('./form-save-bar-preview')
  createRoot(root).render(<FormSaveBarPreview />)
} else if (window.location.pathname.startsWith('/boot-probe-banner-preview')) {
  const { BootProbeBannerPreview } = await import('./boot-probe-banner-preview')
  createRoot(root).render(<BootProbeBannerPreview />)
} else if (window.location.pathname.startsWith('/climate-scenes-preview')) {
  const { ClimateScenesPreview } = await import('./climate-scenes-preview')
  createRoot(root).render(<ClimateScenesPreview />)
} else if (window.location.pathname.startsWith('/hero-scenes-preview')) {
  const { HeroScenesPreview } = await import('./hero-scenes-preview')
  createRoot(root).render(<HeroScenesPreview />)
} else if (window.location.pathname.startsWith('/hero-476-preview')) {
  const { Hero476Preview } = await import('./hero-476-preview')
  createRoot(root).render(<Hero476Preview />)
} else if (window.location.pathname.startsWith('/selector-gallery-preview')) {
  const { SelectorGalleryPreview } = await import('./selector-gallery-preview')
  createRoot(root).render(<SelectorGalleryPreview />)
} else if (window.location.pathname.startsWith('/selector-w4-preview')) {
  const { SelectorW4Preview } = await import('./selector-w4-preview')
  createRoot(root).render(<SelectorW4Preview />)
} else if (window.location.pathname.startsWith('/select-primitives-preview')) {
  const { SelectPrimitivesPreview } = await import('./select-primitives-preview')
  createRoot(root).render(<SelectPrimitivesPreview />)
} else if (window.location.pathname.startsWith('/selector-w7b-preview')) {
  const { SelectorW7bPreview } = await import('./selector-w7b-preview')
  createRoot(root).render(<SelectorW7bPreview />)
} else if (window.location.pathname.startsWith('/model-selector-preview')) {
  const { ModelSelectorPreview } = await import('./model-selector-preview')
  createRoot(root).render(<ModelSelectorPreview />)
} else if (window.location.pathname.startsWith('/command-picker-preview')) {
  const { CommandPickerPreview } = await import('./command-picker-preview')
  createRoot(root).render(<CommandPickerPreview />)
} else if (window.location.pathname.startsWith('/device-value-picker-preview')) {
  const { DeviceValuePickerPreview } = await import('./device-value-picker-preview')
  createRoot(root).render(<DeviceValuePickerPreview />)
} else if (window.location.pathname.startsWith('/device-card-preview')) {
  const { DeviceCardPreview } = await import('./device-card-preview')
  createRoot(root).render(<DeviceCardPreview />)
} else if (window.location.pathname.startsWith('/angle-range-arc-preview')) {
  const { AngleRangeArcPreview } = await import('./angle-range-arc-preview')
  createRoot(root).render(<AngleRangeArcPreview />)
} else if (window.location.pathname.startsWith('/device-module-preview')) {
  const { DeviceModulePreview } = await import('./device-module-preview')
  createRoot(root).render(<DeviceModulePreview />)
} else if (window.location.pathname.startsWith('/grid-canvas-preview')) {
  const { GridCanvasPreview } = await import('./grid-canvas-preview')
  createRoot(root).render(<GridCanvasPreview />)
} else {
  createRoot(root).render(<App />)
}
