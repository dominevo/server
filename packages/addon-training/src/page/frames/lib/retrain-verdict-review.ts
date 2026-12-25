/**
 * What the operator's answer on a notification does to the box it was about,
 * when the frame opens — pure.
 *
 * - correct            the proposal is pre-confirmed;
 * - correct, untouched the person sent the panel without touching this box: a weaker
 *                      yes, so the proposal stays a plain DRAFT whose note says it;
 * - correct, no macro  the detector's class has no macro here: a flagged DRAFT, the
 *                      stand-in macro is never confirmed on its own;
 * - wrong + a class    a pending reclassification (the box carries the class
 *                      the operator named, its origin keeps the old one, so the
 *                      review reads "cat → dog"); with an imprecise box it is the
 *                      same reclassification on a DRAFT flagged imprecise;
 * - wrong, no class    the proposal stays a draft, flagged to review;
 * - wrong label        the class is kept, the label is flagged;
 * - box imprecise      the proposal stays a DRAFT, flagged: the object is right, the
 *                      geometry is not, so it is never ground truth until redrawn.
 *
 * Nothing here saves or exports anything: a pre-confirmed box is unsaved work
 * (the editor opens dirty), and the operator confirms by saving.
 */
import type { RetrainMacroClass, RetrainVerdict } from '@dominevo/types'
import { translate } from '../../../i18n/index.js'
import type { EditorBoxInput, EditorFlag } from './retrain-editor.js'

function flagOf(
  verdict: EditorFlag['verdict'],
  reason: string,
  suggestedClass?: RetrainMacroClass,
): EditorFlag {
  return {
    verdict,
    reason,
    by: translate('verdictReview.by'),
    ...(suggestedClass !== undefined ? { suggestedClass } : {}),
  }
}

/**
 * The proposal after the operator's answers; a proposal no answer is about is untouched. A frame
 * landed by a review answer carries one answer per subject, and each opens its own box.
 */
export function applyVerdictToDraft(
  draft: EditorBoxInput,
  verdicts: readonly RetrainVerdict[],
): EditorBoxInput {
  const verdict = verdicts.find((v) => draft.origin?.ref === `pipeline:${v.trackId}`)
  if (verdict === undefined) return draft
  switch (verdict.verdict) {
    case 'correct':
      if (draft.macroUnknown === true) {
        const reason = translate('verdictReview.noMacro', { class: draft.label ?? '' })
        return { ...draft, flag: flagOf('uncertain', reason) }
      }
      if (verdict.untouched === true) {
        return { ...draft, note: translate('verdictReview.untouched') }
      }
      return {
        ...draft,
        draft: false,
        flag: flagOf('confirmed', translate('verdictReview.correct')),
      }
    case 'wrong-label':
      return { ...draft, flag: flagOf('uncertain', translate('verdictReview.wrongLabel')) }
    case 'box-off':
      return {
        ...draft,
        draft: true,
        flag: flagOf('box-imprecise', translate('verdictReview.boxOff')),
      }
    case 'wrong': {
      if (verdict.suggestedMacroClass === undefined) {
        return { ...draft, flag: flagOf('wrong-class', translate('verdictReview.wrong')) }
      }
      const { label: _label, subLabel: _subLabel, ...rest } = draft
      const boxOff = verdict.boxOff === true
      return {
        ...rest,
        macroClass: verdict.suggestedMacroClass,
        ...(verdict.suggestedLabel !== undefined ? { label: verdict.suggestedLabel } : {}),
        draft: boxOff,
        flag: flagOf(
          boxOff ? 'box-imprecise' : 'wrong-class',
          translate(boxOff ? 'verdictReview.wrongClassBoxOff' : 'verdictReview.wrongClass', {
            class: verdict.suggestedClass ?? verdict.suggestedMacroClass,
          }),
          verdict.suggestedMacroClass,
        ),
      }
    }
  }
}
