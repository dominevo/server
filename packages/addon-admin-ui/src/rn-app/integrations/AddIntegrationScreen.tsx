/**
 * AddIntegrationScreen — the catalogue of providers, then the chosen provider's own create form in a
 * sheet. Every provider is listed, whatever it can do here: one that asks for settings opens its form,
 * one that needs none is created on confirmation, one that already holds its single instance opens it,
 * and one that is set up by linking an account in a browser is listed apart with that sentence. A
 * pushed screen: the selector is hidden and Back returns to the list.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  DataListRow,
  EmptyState,
  SearchField,
  Section,
  useConfirm,
  useNotice,
} from '@dominevo/viewer-kit'
import { Note, ReadGate, Screen, ScreenBody, usePushedScreen } from '../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useAddonLogos } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { CreateIntegration } from './CreateIntegration.js'
import { useCreateInstance, type IntegrationsData } from './integrations-api.js'
import { catalogue, proposedName, type CatalogueEntry } from './integrations-model.js'
import { parseCreateResult, type ProviderType } from './integrations-schemas.js'

export interface AddIntegrationScreenProps {
  readonly data: IntegrationsData
  readonly onBack: () => void
  /** Opens an integration's detail in place of this screen. */
  readonly onOpen: (integrationId: string) => void
}

export function AddIntegrationScreen({
  data,
  onBack,
  onOpen,
}: AddIntegrationScreenProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const create = useCreateInstance()
  const logoFor = useAddonLogos()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ProviderType | null>(null)
  usePushedScreen(picked === null ? onBack : () => setPicked(null))

  const taken = (known(data.integrations.state) ?? []).map((row) => row.name)

  const createNow = async (type: ProviderType): Promise<void> => {
    const name = proposedName(type, taken)
    const ok = await confirm({
      title: t('integrations.create.confirmTitle', { name }),
      message: t('integrations.create.confirmMessage'),
      confirmLabel: t('integrations.create.submit'),
    })
    if (!ok) return
    try {
      const raw = await create.mutateAsync({
        addonId: type.addonId,
        name,
        values: {},
      })
      const result = parseCreateResult(raw)
      data.reloadAll()
      if (result !== null) onOpen(result.id)
      else onBack()
    } catch (err) {
      notice({
        title: t('integrations.create.failed', { provider: type.name }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const onPick = (entry: CatalogueEntry): void => {
    const first = entry.type.existing[0]
    if (entry.action === 'open' && first !== undefined) onOpen(first.id)
    else if (entry.action === 'create') void createNow(entry.type)
    else if (entry.action === 'form') setPicked(entry.type)
  }

  if (picked !== null) {
    return (
      <CreateIntegration
        type={picked}
        name={proposedName(picked, taken)}
        onBack={() => setPicked(null)}
        onCreated={(integrationId) => {
          data.reloadAll()
          onOpen(integrationId)
        }}
      />
    )
  }

  const row = (entry: CatalogueEntry): React.JSX.Element => (
    <DataListRow
      key={entry.type.addonId}
      title={entry.type.name}
      subtitle={entry.type.description === '' ? undefined : entry.type.description}
      titleLines={2}
      thumbnail={logoFor(entry.type.addonId, GLYPH.integration)}
      badges={[
        {
          label: t(`integrations.catalogue.mode.${entry.action}`),
          muted: true,
        },
      ]}
      dimmed={entry.action === 'web'}
      onPress={entry.action === 'web' || create.isPending ? undefined : () => onPick(entry)}
    />
  )

  return (
    <Screen title={t('integrations.add')} onBack={onBack}>
      <View style={styles.search}>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t('integrations.catalogue.search')}
        />
      </View>
      <ScreenBody>
        <ReadGate read={data.types} label={t('integrations.add')} skeletons={4}>
          {(types) => {
            if (types.length === 0) {
              return (
                <EmptyState
                  icon={BAR_GLYPH.integrations}
                  title={t('integrations.catalogue.emptyTitle')}
                  body={t('integrations.catalogue.emptyBody')}
                />
              )
            }
            const entries = catalogue(types, query)
            if (entries.length === 0) {
              return (
                <EmptyState
                  icon={BAR_GLYPH.search}
                  title={t('integrations.catalogue.noMatchTitle')}
                  body={t('integrations.list.noMatchBody', { query })}
                  action={{
                    label: t('integrations.list.clearSearch'),
                    onPress: () => setQuery(''),
                  }}
                />
              )
            }
            const here = entries.filter((e) => e.action !== 'web')
            const elsewhere = entries.filter((e) => e.action === 'web')
            return (
              <>
                {here.length === 0 ? null : (
                  <Section title={t('integrations.catalogue.available')}>{here.map(row)}</Section>
                )}
                {elsewhere.length === 0 ? null : (
                  <>
                    <Section title={t('integrations.catalogue.elsewhere')}>
                      {elsewhere.map(row)}
                    </Section>
                    <Note>{t('integrations.catalogue.webNote')}</Note>
                  </>
                )}
              </>
            )
          }}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
})
