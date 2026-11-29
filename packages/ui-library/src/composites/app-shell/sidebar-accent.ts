/**
 * Sidebar section accents. The colours are theme tokens (`--color-section-*`
 * in `dominevo-theme.css`); the class strings are spelled out in full so
 * Tailwind sees them. Which section uses which accent is decided once, by
 * the host (admin-ui `lib/nav-accent.ts`).
 */
export type SidebarAccent = 'devices' | 'detection' | 'cluster' | 'admin' | 'addons'

export interface SidebarAccentClasses {
  /** Tinted chip behind a section-header icon. */
  readonly chip: string
  /** Icon tint of the active item. */
  readonly icon: string
  /** Thin left bar of the active item (pseudo-element background). */
  readonly bar: string
}

export const SIDEBAR_ACCENT_CLASSES: Readonly<Record<SidebarAccent, SidebarAccentClasses>> = {
  devices: {
    chip: 'bg-section-devices/15 text-section-devices',
    icon: 'text-section-devices',
    bar: 'before:bg-section-devices',
  },
  detection: {
    chip: 'bg-section-detection/15 text-section-detection',
    icon: 'text-section-detection',
    bar: 'before:bg-section-detection',
  },
  cluster: {
    chip: 'bg-section-cluster/15 text-section-cluster',
    icon: 'text-section-cluster',
    bar: 'before:bg-section-cluster',
  },
  admin: {
    chip: 'bg-section-admin/15 text-section-admin',
    icon: 'text-section-admin',
    bar: 'before:bg-section-admin',
  },
  addons: {
    chip: 'bg-section-addons/15 text-section-addons',
    icon: 'text-section-addons',
    bar: 'before:bg-section-addons',
  },
}
