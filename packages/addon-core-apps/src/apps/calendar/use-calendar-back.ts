/**
 * use-calendar-back — registers the app's answer to the host's Back (`handleBack`): close the pushed page, else return
 * to the first section of the bottom bar, else let the host leave the app.
 */
import { useHostBack } from '@dominevo/viewer-kit'
import { handleBack, type BackTarget } from './calendar-back.js'
import { useCalendarSections } from './calendar-sections-context.js'

/** Reads the app's navigation container when Back is pressed; `null` before it exists. */
export type BackTargetReader = () => BackTarget | null

export function useCalendarBack(readTarget: BackTargetReader): void {
  const sections = useCalendarSections()
  useHostBack(() => handleBack(readTarget(), sections))
}
