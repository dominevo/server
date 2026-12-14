/**
 * IntegrationsSection — every integration of the hub with its status, its provider and how many devices
 * it brought in; one opens as a pushed screen, and so does the catalogue a new one is added from. The
 * reads live here, above the screens, so moving between them never refetches.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  DataListRow,
  EmptyState,
  SearchField,
  Section,
  StatusPill,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { AddIntegrationScreen } from '../integrations/AddIntegrationScreen.js'
import { IntegrationDetailScreen } from '../integrations/IntegrationDetailScreen.js'
import { useIntegrationsData } from '../integrations/integrations-api.js'
import {
  devicesByIntegration,
  listStatus,
  providerNames,
  searchIntegrations,
} from '../integrations/integrations-model.js'
import { ReadGate, Screen, ScreenBody, useRefreshAction } from '../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useAddonLogos } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'

type SectionView =
  | { readonly kind: 'list' }
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'add' }

const LIST: SectionView = { kind: 'list' }
const NO_NAMES: ReadonlyMap<string, string> = new Map()

export function IntegrationsSection(): React.JSX.Element {
  const t = useAdminT()
  const data = useIntegrationsData()
  const [view, setView] = useState<SectionView>(LIST)
  const [query, setQuery] = useState('')
  const refresh = useRefreshAction(data.reloadAll)
  const logoFor = useAddonLogos()

  if (view.kind === 'detail') {
    return (
      <IntegrationDetailScreen integrationId={view.id} data={data} onBack={() => setView(LIST)} />
    )
  }
  if (view.kind === 'add') {
    return (
      <AddIntegrationScreen
        data={data}
        onBack={() => setView(LIST)}
        onOpen={(id) => setView({ kind: 'detail', id })}
      />
    )
  }

  const add: KitHeaderAction = {
    id: 'add',
    icon: BAR_GLYPH.add,
    label: t('integrations.add'),
    onPress: () => setView({ kind: 'add' }),
  }
  const types = known(data.types.state)
  const names = types === null ? NO_NAMES : providerNames(types)
  const fleet = known(data.devices.state)

  return (
    <Screen title={t('integrations.title')} actions={[refresh, add]}>
      <View style={styles.search}>
        <SearchField value={query} onChange={setQuery} placeholder={t('integrations.search')} />
      </View>
      <ScreenBody>
        <ReadGate read={data.integrations} label={t('integrations.list.title')} skeletons={4}>
          {(rows) => {
            if (rows.length === 0) {
              return (
                <EmptyState
                  icon={BAR_GLYPH.integrations}
                  title={t('integrations.list.emptyTitle')}
                  body={t('integrations.list.emptyBody')}
                  action={{
                    label: t('integrations.add'),
                    onPress: add.onPress,
                  }}
                />
              )
            }
            const shown = searchIntegrations(rows, names, query)
            if (shown.length === 0) {
              return (
                <EmptyState
                  icon={BAR_GLYPH.search}
                  title={t('integrations.list.noMatchTitle')}
                  body={t('integrations.list.noMatchBody', { query })}
                  action={{
                    label: t('integrations.list.clearSearch'),
                    onPress: () => setQuery(''),
                  }}
                />
              )
            }
            // No count is claimed until the device list answered: "0 devices" would be a guess.
            const owned = fleet === null ? null : devicesByIntegration(rows, fleet)
            return (
              <Section>
                {shown.map((row) => {
                  const verdict = listStatus(row)
                  return (
                    <DataListRow
                      key={row.id}
                      title={row.name}
                      subtitle={names.get(row.addonId) ?? row.addonId}
                      thumbnail={logoFor(row.addonId, GLYPH.integration)}
                      values={
                        owned === null
                          ? undefined
                          : [
                              t('integrations.devices', {
                                count: owned.get(row.id)?.length ?? 0,
                              }),
                            ]
                      }
                      trailing={
                        <StatusPill
                          status={verdict.status}
                          label={t(`integrations.status.${verdict.status}`)}
                          size="sm"
                        />
                      }
                      dimmed={!row.enabled}
                      onPress={() => setView({ kind: 'detail', id: row.id })}
                    />
                  )
                })}
              </Section>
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
