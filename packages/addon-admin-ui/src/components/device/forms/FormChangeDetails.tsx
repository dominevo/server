/** What a change of form would do, drawn from the hub's preview. Everything unknown is said as unknown. */
import { ErrorBox } from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormChangeView } from './device-form-model'
import { FormSection, ReferenceList, StayList } from './FormReferences'
import type { FormNames } from './form-names'

export interface FormChangeDetailsProps {
  readonly view: FormChangeView
  readonly deviceName: string
  /** The name of the form asked for. */
  readonly target: string
  readonly names: FormNames
}

export function FormChangeDetails({
  view,
  deviceName,
  target,
  names,
}: FormChangeDetailsProps): ReactElement {
  const { t } = useTranslation()
  const { creates, absorbs } = view
  const nothingMoves = view.toPart.length + view.toDevice.length + view.joined.length === 0
  const loses = absorbs || view.settingsLost.length > 0
  return (
    <div className="space-y-4" data-testid="device-form-details">
      {view.unread.length > 0 && (
        <ErrorBox
          variant="warning"
          title={t('device.forms.unread.title')}
          message={
            <>
              <p>{t('device.forms.unread.message')}</p>
              <ul data-testid="device-form-unread" className="mt-1 list-disc pl-4">
                {view.unread.map((owner) => (
                  <li key={owner}>{names.addonName(owner)}</li>
                ))}
              </ul>
            </>
          }
        />
      )}
      {view.noRecord && <ErrorBox variant="warning" message={t('device.forms.noRecord')} />}
      <FormSection title={t('device.forms.what.title')} testId="device-form-what">
        <ul className="list-disc space-y-1 pl-4 text-xs text-foreground-muted">
          {creates !== null && (
            <>
              <li>{t('device.forms.what.creates', { part: creates })}</li>
              <li>{t('device.forms.what.keeps', { device: deviceName, part: creates })}</li>
            </>
          )}
          {absorbs && (
            <li>{t('device.forms.what.absorbs', { part: target, device: deviceName })}</li>
          )}
        </ul>
      </FormSection>
      {creates !== null && view.toPart.length > 0 && (
        <FormSection
          title={t('device.forms.moves.toPart', { part: creates, count: view.toPart.length })}
          testId="device-form-to-part"
        >
          <ReferenceList rows={view.toPart} names={names} />
        </FormSection>
      )}
      {view.toDevice.length > 0 && (
        <FormSection
          title={t('device.forms.moves.toDevice', {
            device: deviceName,
            count: view.toDevice.length,
          })}
          testId="device-form-to-device"
        >
          <ReferenceList rows={view.toDevice} names={names} />
        </FormSection>
      )}
      {view.joined.length > 0 && (
        <FormSection
          title={t('device.forms.moves.joined', { count: view.joined.length })}
          testId="device-form-joined"
        >
          <ReferenceList rows={view.joined} names={names} />
        </FormSection>
      )}
      {nothingMoves && (
        <p className="text-xs text-foreground-subtle" data-testid="device-form-nothing-moves">
          {t(view.unread.length > 0 ? 'device.forms.moves.noneKnown' : 'device.forms.moves.none')}
        </p>
      )}
      {view.stays.length > 0 && (
        <FormSection
          title={t('device.forms.stays.title', { device: deviceName, count: view.stays.length })}
          testId="device-form-stays"
        >
          <StayList stays={view.stays} names={names} />
        </FormSection>
      )}
      {loses && (
        <FormSection title={t('device.forms.lost.title')} testId="device-form-lost">
          <ul className="list-disc space-y-1 pl-4 text-xs text-foreground">
            {absorbs && <li>{t('device.forms.lost.history', { part: target })}</li>}
            {view.settingsLost.map((owner) => (
              <li key={owner}>
                {t('device.forms.lost.settings', { addon: names.addonName(owner) })}
              </li>
            ))}
          </ul>
          {view.lostWithPart.length > 0 && (
            <div data-testid="device-form-lost-things" className="space-y-1.5">
              <p className="text-xs text-foreground">
                {t('device.forms.lost.things', { part: target, device: deviceName })}
              </p>
              <ReferenceList rows={view.lostWithPart} names={names} />
            </div>
          )}
        </FormSection>
      )}
      {view.newIdentity.length > 0 && (
        <FormSection
          title={t('device.forms.identity.title')}
          hint={t('device.forms.identity.hint')}
          testId="device-form-identity"
        >
          <ul className="list-disc space-y-1 pl-4 text-xs text-foreground">
            {view.newIdentity.map(({ owner, label }) => (
              <li key={`${owner}:${label}`}>
                {names.addonName(owner)}: {label}
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  )
}
