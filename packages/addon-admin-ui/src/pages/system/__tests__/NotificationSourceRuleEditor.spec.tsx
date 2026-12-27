/** @vitest-environment jsdom */
/** The editor of a rule an app offers (planning#1504). */
import type { AppRule, AppRuleSources, RuleChangeResult, SourceRule } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const RULE: AppRule & SourceRule = {
  id: 'r1',
  addonId: 'calendars',
  kindId: 'digest',
  name: 'Morning',
  enabled: true,
  ownerUserId: 'u2',
  config: { greeting: 'Hello', days: 2, secret: 'kept' },
  rev: 4,
  targets: { kind: 'own-devices' },
  createdAt: 1,
  updatedAt: 1,
}

function sourcesAnswer(cardinality: 'many' | 'one-per-person' = 'many'): AppRuleSources {
  return {
    sources: [
      {
        addonId: 'calendars',
        status: 'ok',
        kinds: [
          {
            kindId: 'digest',
            label: 'Calendar digest',
            icon: 'calendar',
            level: 'personal',
            cardinality,
            form: {
              sections: [
                {
                  id: 'main',
                  title: 'Main',
                  fields: [{ type: 'text', key: 'greeting', label: 'Greeting' }],
                },
              ],
            },
            defaults: { greeting: 'Hi' },
            canTest: true,
            canCreate: true,
          },
        ],
      },
    ],
    targetOptions: [],
  }
}

const st = vi.hoisted(() => ({
  listSources: vi.fn(),
  save: vi.fn(),
  test: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        appRules: {
          listSources: { query: st.listSources },
          save: { mutate: st.save },
          test: { mutate: st.test },
        },
      },
    }),
  }
})

import { NotificationSourceRuleEditor } from '../NotificationSourceRuleEditor'

const onSaved = vi.fn()

function renderEditor(rule: AppRule | null): void {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NotificationSourceRuleEditor rule={rule} onSaved={onSaved} onCancel={() => undefined} />
    </QueryClientProvider>,
  )
}

async function greeting(): Promise<HTMLElement> {
  return screen.findByDisplayValue(/Hello|Hi/)
}

function answerSave(result: RuleChangeResult): void {
  st.save.mockResolvedValueOnce(result)
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false
  }
  vi.clearAllMocks()
  st.listSources.mockResolvedValue(sourcesAnswer())
})
afterEach(cleanup)

describe('NotificationSourceRuleEditor', () => {
  it("reads the choices of the rule's owner, not the administrator's", async () => {
    renderEditor(RULE)
    await greeting()
    expect(st.listSources).toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: 'u2' }))
  })

  it.each([
    ['the short text where there is no other', { description: 'Short' }, 'Short'],
    ['the full text alone', { description: 'Short', help: 'In full' }, 'In full'],
  ])('explains the kind by %s', async (_what, texts, shown) => {
    const answer = sourcesAnswer()
    st.listSources.mockResolvedValue({
      ...answer,
      sources: answer.sources.map((source) => ({
        ...source,
        kinds: source.kinds.map((kind) => ({ ...kind, ...texts })),
      })),
    })
    renderEditor(RULE)
    await greeting()
    expect(screen.queryAllByText(/^(Short|In full)$/).map((e) => e.textContent)).toEqual([shown])
  })

  it('saves only what changed, over the version it read', async () => {
    answerSave({ status: 'saved', rule: RULE })
    renderEditor(RULE)
    fireEvent.change(await greeting(), { target: { value: 'Good day' } })
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(st.save).toHaveBeenCalledWith({
      addonId: 'calendars',
      kindId: 'digest',
      id: 'r1',
      ifRev: 4,
      name: 'Morning',
      enabled: true,
      config: { greeting: 'Good day' },
      locale: 'en',
    })
  })

  describe('keep in front (planning#1636)', () => {
    const withDefault = (keepInFrontMin: 0 | 2): AppRuleSources => {
      const answer = sourcesAnswer()
      return {
        ...answer,
        sources: answer.sources.map((source) => ({
          ...source,
          kinds: source.kinds.map((kind) => ({ ...kind, defaultDelivery: { keepInFrontMin } })),
        })),
      }
    }
    const row = async (): Promise<HTMLElement> => screen.findByTestId('keep-in-front')

    it('shows the default of the kind and does not write it', async () => {
      st.listSources.mockResolvedValue(withDefault(2))
      answerSave({ status: 'saved', rule: RULE })
      renderEditor(RULE)
      expect(await row()).toHaveProperty('value', '2')
      fireEvent.click(screen.getByTestId('source-rule-save'))
      await waitFor(() => expect(onSaved).toHaveBeenCalled())
      expect(st.save.mock.calls[0]?.[0]).not.toHaveProperty('delivery')
    })

    it('shows what the rule says and saves a pick, also over a newer version', async () => {
      st.listSources.mockResolvedValue(withDefault(0))
      answerSave({
        status: 'conflict',
        rule: { ...RULE, rev: 5, delivery: { keepInFrontMin: 1 } },
      })
      answerSave({ status: 'saved', rule: RULE })
      renderEditor({ ...RULE, delivery: { keepInFrontMin: 5 } })
      expect(await row()).toHaveProperty('value', '5')
      fireEvent.click(await row())
      fireEvent.click(screen.getByRole('option', { name: 'Off' }))
      fireEvent.click(screen.getByTestId('source-rule-save'))
      await waitFor(() => expect(screen.getByText(/changed by someone else/)).toBeTruthy())
      fireEvent.click(screen.getByTestId('source-rule-save'))
      await waitFor(() => expect(onSaved).toHaveBeenCalled())
      expect(st.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ ifRev: 5, delivery: { keepInFrontMin: 0 } }),
      )
    })

    it('is not offered by a hub that does not know it', async () => {
      renderEditor(RULE)
      await greeting()
      expect(screen.queryByTestId('keep-in-front')).toBeNull()
    })
  })

  it('a conflict keeps the changes over the newer version and saves with its rev', async () => {
    answerSave({
      status: 'conflict',
      rule: { ...RULE, rev: 5, config: { greeting: 'Theirs', days: 9 } },
    })
    answerSave({ status: 'saved', rule: RULE })
    renderEditor(RULE)
    fireEvent.change(await greeting(), { target: { value: 'Mine' } })
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(screen.getByText(/changed by someone else/)).toBeTruthy())
    expect(onSaved).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    // `days` is the other person's change: not sent back as the old value.
    expect(st.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ifRev: 5, config: { greeting: 'Mine' } }),
    )
  })

  it('after a conflict it says of a target only what the newer rule says', async () => {
    const answer = sourcesAnswer()
    const [source] = answer.sources
    const [kind] = source?.kinds ?? []
    if (source === undefined || kind === undefined) throw new Error('no kind')
    const [section] = kind.form.sections
    if (section === undefined) throw new Error('no section')
    const to = { type: 'notification-target-multiselect', key: 'to', label: 'Send to' } as const
    const form = { sections: [{ ...section, fields: [...section.fields, to] }] }
    st.listSources.mockResolvedValue({
      ...answer,
      sources: [{ ...source, kinds: [{ ...kind, form }] }],
    })
    const sends = {
      ...RULE,
      config: { greeting: 'Hello', to: ['old'] },
      targets: { kind: 'ids' as const, ids: ['old'] },
    }
    answerSave({ status: 'conflict', rule: { ...sends, rev: 5 } })
    renderEditor({ ...sends, knownTargets: [] })
    expect(await screen.findByText('old (not available)')).toBeTruthy()
    fireEvent.click(screen.getByTestId('source-rule-save'))
    expect(await screen.findByText('old (cannot be checked right now)')).toBeTruthy()
    expect(screen.queryByText('old (not available)')).toBeNull()
  })

  it('an invalid value is said at its field, a refusal at the top; both keep the dialog', async () => {
    answerSave({ status: 'invalid', issues: [{ path: 'greeting', message: 'Too long' }] })
    answerSave({ status: 'refused', code: 'x', message: 'Not allowed' })
    renderEditor(RULE)
    await greeting()
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(screen.getByText('Too long')).toBeTruthy())
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(screen.getByText('Not allowed')).toBeTruthy())
    expect(screen.queryByText('Too long')).toBeNull()
    expect(onSaved).not.toHaveBeenCalled()
  })

  /** The digest with its send times and more targets than fit as chips. */
  function withAdminFields(): AppRuleSources {
    const answer = sourcesAnswer()
    const [source] = answer.sources
    if (source?.status !== 'ok') throw new Error('fixture')
    const [kind] = source.kinds
    if (kind === undefined) throw new Error('fixture')
    const form: typeof kind.form = {
      sections: [
        {
          id: 'when',
          title: 'When',
          fields: [
            { type: 'text', key: 'greeting', label: 'Greeting' },
            { type: 'schedule', key: 'schedule', label: 'Send at', mode: 'times' },
            { type: 'notification-target-multiselect', key: 'targetIds', label: 'Send to' },
          ],
        },
      ],
    }
    return {
      sources: [{ ...source, kinds: [{ ...kind, form }] }],
      targetOptions: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, label: `Phone ${i}` })),
    }
  }

  it('draws the send times of a rule, and a change of them is saved', async () => {
    st.listSources.mockResolvedValue(withAdminFields())
    answerSave({ status: 'saved', rule: RULE })
    // The end of the one-minute window is when it sends.
    const windows = [{ days: [1, 2], startMinute: 419, endMinute: 420 }]
    renderEditor({
      ...RULE,
      config: { ...RULE.config, schedule: { windows, timezone: 'Europe/Rome' } },
    })
    fireEvent.change(await screen.findByDisplayValue('07:00'), { target: { value: '08:30' } })
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(st.save.mock.calls[0]?.[0].config).toMatchObject({
      schedule: { windows: [{ days: [1, 2], startMinute: 509, endMinute: 510 }] },
    })
  })

  it('says what is wrong with the send times and with a long list of targets', async () => {
    st.listSources.mockResolvedValue(withAdminFields())
    answerSave({
      status: 'invalid',
      issues: [
        { path: 'schedule', message: 'Choose a time' },
        { path: 'targetIds', message: 'Choose a target' },
      ],
    })
    renderEditor(RULE)
    await greeting()
    fireEvent.click(screen.getByTestId('source-rule-save'))
    expect(await screen.findByText('Choose a time')).toBeTruthy()
    expect(screen.getByText('Choose a target')).toBeTruthy()
  })

  it('a new rule starts from the defaults and names no id', async () => {
    answerSave({ status: 'saved', rule: RULE })
    renderEditor(null)
    expect(await screen.findByDisplayValue('Hi')).toBeTruthy()
    fireEvent.change(screen.getByTestId('source-rule-name'), { target: { value: 'Mine' } })
    fireEvent.click(screen.getByTestId('source-rule-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(st.save).toHaveBeenCalledWith({
      addonId: 'calendars',
      kindId: 'digest',
      name: 'Mine',
      enabled: true,
      config: {},
      locale: 'en',
    })
  })

  it('a rule each person has once has no name to change', async () => {
    st.listSources.mockResolvedValue(sourcesAnswer('one-per-person'))
    renderEditor(RULE)
    await greeting()
    expect(screen.queryByTestId('source-rule-name')).toBeNull()
  })

  it('a test sends what is on screen for the owner and stores nothing', async () => {
    st.test.mockResolvedValue({ status: 'done' })
    renderEditor(RULE)
    fireEvent.change(await greeting(), { target: { value: 'Try' } })
    fireEvent.click(screen.getByTestId('source-rule-test'))
    await waitFor(() => expect(screen.getByText('Test sent.')).toBeTruthy())
    expect(st.test).toHaveBeenCalledWith({
      addonId: 'calendars',
      kindId: 'digest',
      ownerUserId: 'u2',
      config: { greeting: 'Try', days: 2, secret: 'kept' },
      locale: 'en',
    })
    expect(st.save).not.toHaveBeenCalled()
  })

  it('an app that does not answer is named, and nothing can be saved', async () => {
    st.listSources.mockResolvedValue({
      sources: [{ addonId: 'calendars', status: 'unavailable', kinds: [] }],
      targetOptions: null,
    })
    renderEditor(RULE)
    await waitFor(() => expect(screen.getByText(/did not answer: calendars/)).toBeTruthy())
    expect(screen.getByTestId('source-rule-save').hasAttribute('disabled')).toBe(true)
  })
})
