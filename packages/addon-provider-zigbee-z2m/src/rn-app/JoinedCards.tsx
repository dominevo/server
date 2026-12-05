/**
 * JoinedCards — the devices that joined in the current window, one card each: picture, product,
 * the live interview step, a name to give it (and the Home Assistant mirror when the network has
 * one) and remove. The list is derived by `joinedCards`; the radio's events drive it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { MeshFeatures } from '@dominevo/types'
import { DataListRow, Section, useConfirm, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import type { MeshApi } from './mesh-client.js'
import { joinStageKey, productText, stageTone, type JoinedCard } from './mesh-model.js'
import { HAS_DATA_LIST } from './NodeTable.js'
import { RenameForm } from './RenameForm.js'
import { errorText } from './use-mesh.js'
import { useThumbnail } from './use-thumbnail.js'
import { ActionButton } from './Z2mUi.js'
import { SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface JoinedCardsProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly features: MeshFeatures
  readonly cards: readonly JoinedCard[]
  readonly onChanged: () => void
}

export function JoinedCards({
  api,
  networkId,
  features,
  cards,
  onChanged,
}: JoinedCardsProps): React.JSX.Element | null {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useNotice()
  const thumbnailFor = useThumbnail()
  if (cards.length === 0) return null

  const remove = async (card: JoinedCard): Promise<void> => {
    const ok = await confirm({
      title: t('z2m.remove.title', { label: card.label }),
      message: t('z2m.remove.message'),
      confirmLabel: t('z2m.remove.action'),
      destructive: true,
    })
    if (!ok) return
    try {
      const result = await api.removeNode(networkId, card.nodeKey, {
        force: false,
        block: false,
      })
      if (!result.removed) {
        notice({
          title: t('z2m.remove.failedTitle'),
          message: result.error ?? t('z2m.remove.refused'),
        })
        return
      }
      onChanged()
    } catch (err) {
      notice({ title: t('z2m.remove.failedTitle'), message: errorText(err) })
    }
  }

  return (
    <Section title={t('z2m.joined.title')}>
      {cards.map((card) => {
        const picture = thumbnailFor(card.node?.imageRef, 'plus')
        const product = card.node === null ? null : productText(undefined, card.node)
        return (
          <View
            key={card.nodeKey}
            style={[styles.card, { borderBottomColor: colors.borderSubtle }]}
          >
            {HAS_DATA_LIST ? (
              <DataListRow
                title={card.node?.label ?? card.label}
                subtitle={[product, t(joinStageKey(card.stage))]
                  .filter((x): x is string => x !== null)
                  .join(' · ')}
                thumbnail={picture}
                status={stageTone(card.stage)}
              />
            ) : (
              <View style={styles.main}>
                <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                  {card.node?.label ?? card.label}
                </Text>
                <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
                  {[product, t(joinStageKey(card.stage))]
                    .filter((x): x is string => x !== null)
                    .join(' · ')}
                </Text>
              </View>
            )}
            {card.node === null ? (
              <Text style={[styles.hint, { color: colors.foregroundSubtle }]}>
                {t('z2m.joined.waiting')}
              </Text>
            ) : (
              <RenameForm
                // a fresh form when the node is renamed from elsewhere
                key={`${card.nodeKey}:${card.node.label}`}
                api={api}
                networkId={networkId}
                nodeKey={card.nodeKey}
                currentName={card.node.label}
                features={features}
                onRenamed={onChanged}
              />
            )}
            {features.supportsRemove && card.node !== null ? (
              <ActionButton
                label={t('z2m.remove.action')}
                icon="trash"
                tone="danger"
                onPress={() => void remove(card)}
              />
            ) : null}
          </View>
        )
      })}
    </Section>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.xl,
    gap: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  main: { flex: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  hint: { fontSize: TYPOGRAPHY.size.sm },
})
