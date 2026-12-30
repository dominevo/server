// @vitest-environment jsdom
/** The hub says why in codes: the page has a sentence for each, in the language it is drawn in. */
import {
  ALL_DEVICE_SETTINGS,
  DEVICE_FORM_CAUSE_CODES,
  DEVICE_FORM_REASON_CODES,
  type DeviceFormReason,
} from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'

vi.mock('@dominevo/ui-library', async () => ({
  ...(await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')),
  useAddonsList: () => ({
    data: [{ manifest: { id: 'voice-export', name: 'Assistente vocale' } }],
  }),
}))

import { useFormNames } from '../form-names'
import { ReasonList } from '../ReasonList'

function Reasons({ reasons }: { readonly reasons: readonly DeviceFormReason[] }) {
  return <ReasonList reasons={reasons} names={useFormNames('relay-bridge')} testId="reasons" />
}
const said = (...reasons: DeviceFormReason[]): string => {
  render(<Reasons reasons={reasons} />)
  return screen.getByTestId('reasons').textContent ?? ''
}

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('why the hub does not make a change', () => {
  it.each(['en', 'it'])('every code has its sentence in %s', async (lng) => {
    await i18n.changeLanguage(lng)
    const codes = [...DEVICE_FORM_REASON_CODES, ...DEVICE_FORM_CAUSE_CODES]
    const without = codes.filter(
      (code) => i18n.getResource(lng, 'translation', `device.forms.reason.${code}`) === undefined,
    )
    expect(without).toEqual([])
  })

  it('is said in Italian, by the names people see, with the words of the addon at the end', async () => {
    await i18n.changeLanguage('it')
    const text = said({
      code: 'thing-stays',
      thing: { kind: 'export', owner: 'voice-export', refId: 'e2', label: 'Pompa del giardino' },
      cause: {
        code: 'owner-refused',
        owner: 'voice-export',
        detail: 'the bridge is not connected',
      },
    })
    expect(text).toBe(
      '“Pompa del giardino” non è tornata alla sua parte ed è ancora su questo dispositivo. ' +
        'Assistente vocale non ha potuto spostarla. (the bridge is not connected)',
    )
  })

  it('an addon whose name is not known is not named by its id', () => {
    expect(said({ code: 'owner-not-ready', owner: 'panel-x' })).toBe('An addon is not ready yet.')
  })

  it('settings nobody could name are said as that', () => {
    const thing = { kind: 'device-link', owner: 'relay-bridge', refId: ALL_DEVICE_SETTINGS }
    const text = said({ code: 'settings-held', thing: { ...thing, label: 'words of the hub' } })
    expect(text).toContain('“All settings made for that form”')
  })

  it('the same reason twice is said once', () => {
    expect(said({ code: 'noted-before' }, { code: 'noted-before' })).toBe(
      i18n.t('device.forms.reason.noted-before'),
    )
  })
})
