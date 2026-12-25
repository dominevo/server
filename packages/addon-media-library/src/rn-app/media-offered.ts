/**
 * media-offered — the sections this viewer has room for. The kit says how many its bar takes
 * (`KIT_MAX_APP_SECTIONS`, host API 26); one that does not say takes four, and the app then has no
 * Catalogue: a section dropped by the bar would be a page nobody can leave or reach.
 */
import * as ViewerKit from '@dominevo/viewer-kit'
import { sectionsWithin, type MediaSection, type MediaSectionSpec } from './media-routes.js'

export function offeredSections(): readonly MediaSectionSpec[] {
  return sectionsWithin(ViewerKit.KIT_MAX_APP_SECTIONS)
}

/** `section`, or Home where this viewer has no room for it (a link to it, a section remembered). */
export function offeredSection(section: MediaSection): MediaSection {
  return offeredSections().some((spec) => spec.id === section) ? section : 'home'
}
