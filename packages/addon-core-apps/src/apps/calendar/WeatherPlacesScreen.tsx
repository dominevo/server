/**
 * WeatherPlacesScreen — the places, pushed over the sections: those of the house (the home, and what administrators add
 * for everybody) and the person's own. A place that this person may change has a menu; the others have none.
 */
import React, { useRef, useState } from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import {
  FormSheet,
  KitScreenScroll,
  ScreenToolbar,
  Section,
  SkeletonBox,
  useConfirm,
  useKitIsAdmin,
  useKitTheme,
  useNotice,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import { AddPlaceSheet } from './AddPlaceSheet.js'
import type { CalendarNavigation } from './CalendarScreen.js'
import {
  ActionSheet,
  ErrorState,
  Row,
  SheetIconButton,
  remainingDismissMs,
  waitMs,
} from './kit-parts.js'
import { NOTIFY_COLUMN_WIDTH } from './NotificationsScreen.js'
import { CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText, type CalendarText } from './use-calendar-text.js'
import { useWeatherWrites } from './use-weather-writes.js'
import { HOME_PLACE_ID } from './weather-access.js'
import { useWeather } from './weather-context.js'
import { PLACE_REFUSAL_KEYS, placeDetail, placeName } from './weather-messages.js'
import type { WeatherPlace } from './weather-types.js'

/** Runs `then` once the sheet just closed is gone: on a phone a second modal opened while it leaves stays unseen. */
function afterSheet(then: () => void): void {
  if (Platform.OS === 'web') return then()
  const now = Date.now()
  void waitMs(remainingDismissMs(now, now)).then(then)
}

interface RenameDraft {
  readonly place: WeatherPlace
  readonly name: string
  readonly error: string | null
}

export function WeatherPlacesScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const admin = useKitIsAdmin()
  const navigation = useNavigation<CalendarNavigation>()
  const confirm = useConfirm()
  const tell = useNotice()
  const { places, placeId, choosePlace, adding, setAdding } = useWeather()
  const writes = useWeatherWrites()
  const [menuOf, setMenuOf] = useState<WeatherPlace | null>(null)
  const [draft, setDraft] = useState<RenameDraft | null>(null)

  // One removal at a time, from the question to the hub's answer.
  const removal = useRef(false)
  const askRemoval = async (place: WeatherPlace): Promise<void> => {
    if (removal.current) return
    removal.current = true
    try {
      await remove(place)
    } finally {
      removal.current = false
    }
  }
  const remove = async (place: WeatherPlace): Promise<void> => {
    const agreed = await confirm({
      title: t('v2.calendarApp.weather.remove.title', { name: placeName(place, t) }),
      message: t(
        place.owner === 'house'
          ? 'v2.calendarApp.weather.remove.house'
          : 'v2.calendarApp.weather.remove.mine',
      ),
      confirmLabel: t('v2.calendarApp.weather.remove.action'),
      destructive: true,
    })
    if (!agreed) return
    const refusal = await writes.remove(place)
    // The page goes back to the home rather than open on a place this person has just removed.
    if (refusal === null && place.id === placeId) choosePlace(HOME_PLACE_ID)
    if (refusal !== null)
      tell({
        title: t('v2.calendarApp.weather.writeFailed'),
        message: t(PLACE_REFUSAL_KEYS[refusal]),
      })
  }
  const saveName = async (): Promise<void> => {
    if (draft === null) return
    const refusal = await writes.rename(draft.place, draft.name)
    setDraft(refusal === null ? null : { ...draft, error: t(PLACE_REFUSAL_KEYS[refusal]) })
  }
  const actions: readonly KitHeaderAction[] = [
    {
      id: 'add',
      icon: 'plus',
      label: t('v2.calendarApp.weather.add.title'),
      onPress: () => setAdding(true),
    },
  ]
  const list = places.data
  const house = list?.filter((place) => place.owner === 'house') ?? []
  const mine = list?.filter((place) => place.owner === 'mine') ?? []
  const note = [styles.note, { color: colors.foregroundMuted }]
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar
        title={t('v2.calendarApp.weather.places.title')}
        onBack={() => navigation.goBack()}
        actions={actions}
      />
      <KitScreenScroll contentContainerStyle={styles.content} testID="weather-places">
        <View style={styles.column}>
          {list === undefined ? (
            places.isError ? (
              <ErrorState
                title={t('v2.calendarApp.weather.places.failed')}
                onRetry={places.refetch}
                fill={false}
              />
            ) : (
              <SkeletonBox style={styles.skeleton} />
            )
          ) : (
            <>
              <PlaceGroup
                title={t('v2.calendarApp.weather.places.house')}
                places={house}
                editable={admin}
                busy={writes.removing}
                onMenu={setMenuOf}
              />
              <Text style={note}>
                {t(
                  admin
                    ? 'v2.calendarApp.weather.places.houseAdminNote'
                    : 'v2.calendarApp.weather.places.houseNote',
                )}
              </Text>
              <PlaceGroup
                title={t('v2.calendarApp.weather.places.mine')}
                places={mine}
                editable
                busy={writes.removing}
                onMenu={setMenuOf}
                empty={t('v2.calendarApp.weather.places.mineEmpty')}
              />
              <Text style={note}>{t('v2.calendarApp.weather.places.mineNote')}</Text>
            </>
          )}
        </View>
      </KitScreenScroll>
      <ActionSheet
        visible={menuOf !== null}
        title={menuOf === null ? '' : placeName(menuOf, t)}
        onClose={() => setMenuOf(null)}
        actions={
          menuOf === null
            ? []
            : [
                {
                  id: 'rename',
                  label: t('v2.calendarApp.weather.rename.action'),
                  onPress: () => {
                    setMenuOf(null)
                    afterSheet(() =>
                      setDraft({ place: menuOf, name: placeName(menuOf, t), error: null }),
                    )
                  },
                },
                {
                  id: 'remove',
                  label: t('v2.calendarApp.weather.remove.action'),
                  tone: 'danger',
                  onPress: () => {
                    setMenuOf(null)
                    afterSheet(() => void askRemoval(menuOf))
                  },
                },
              ]
        }
      />
      <FormSheet
        visible={draft !== null}
        title={t('v2.calendarApp.weather.rename.title')}
        fields={[{ id: 'name', label: t('v2.calendarApp.weather.rename.name'), required: true }]}
        values={{ name: draft?.name ?? '' }}
        onChange={(_id, name) =>
          setDraft((current) => (current === null ? null : { ...current, name, error: null }))
        }
        serverErrors={draft === null || draft.error === null ? undefined : { name: draft.error }}
        busy={writes.renaming}
        onSubmit={() => void saveName()}
        onCancel={() => setDraft(null)}
        testID="weather-rename"
      />
      <AddPlaceSheet
        visible={adding}
        admin={admin}
        writes={writes}
        onClose={() => setAdding(false)}
      />
    </View>
  )
}

interface PlaceGroupProps {
  readonly title: string
  readonly places: readonly WeatherPlace[]
  /** This person may rename and remove the places of the group. */
  readonly editable: boolean
  /** A removal is running: no menu opens. */
  readonly busy: boolean
  /** Said in place of the rows when there are none. */
  readonly empty?: string
  readonly onMenu: (place: WeatherPlace) => void
}

function PlaceGroup({
  title,
  places,
  editable,
  busy,
  empty,
  onMenu,
}: PlaceGroupProps): React.JSX.Element {
  const t = useCalendarText()
  return (
    <Section title={title}>
      {places.map((place, index) => (
        <Row
          key={place.id}
          icon={place.kind === 'home' ? 'house' : 'map-pin'}
          label={placeName(place, t)}
          description={place.kind === 'home' ? homeDetail(place, t) : placeDetail(place)}
          right={
            // The home is changed in the settings of the hub, not here.
            editable && place.kind !== 'home' ? (
              <SheetIconButton
                icon="ellipsis"
                label={t('v2.calendarApp.weather.places.menu', { name: placeName(place, t) })}
                onPress={() => onMenu(place)}
                disabled={busy}
                testID={`weather-place-menu-${place.id}`}
              />
            ) : undefined
          }
          last={index === places.length - 1}
          testID={`weather-places-${place.id}`}
        />
      ))}
      {places.length === 0 && empty !== undefined ? (
        <Row icon="map-pin" label={empty} disabled last testID="weather-places-empty" />
      ) : null}
    </Section>
  )
}

function homeDetail({ hasPosition }: WeatherPlace, t: CalendarText): string {
  if (hasPosition === null) return t('v2.calendarApp.weather.places.homeUnread')
  return t(
    hasPosition
      ? 'v2.calendarApp.weather.places.homeDetail'
      : 'v2.calendarApp.weather.places.homeMissing',
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING['3xl'],
  },
  column: { width: '100%', maxWidth: NOTIFY_COLUMN_WIDTH, alignSelf: 'center', gap: SPACING.lg },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.regular,
    paddingHorizontal: SPACING.xs,
  },
  skeleton: { height: CONTROL.lg * 4, borderRadius: RADIUS.lg },
})
