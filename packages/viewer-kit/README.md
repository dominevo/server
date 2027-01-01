# @dominevo/viewer-kit

The **types** of the Dominevo viewer's plugin host API. An addon that ships a React Native app
(`rn-plugin`) imports `@dominevo/viewer-kit`; the viewer shell provides the real module at runtime
from its module registry, so nothing of it is bundled into the addon. This package carries the
declaration only: no runtime code, no build.

## Use

```jsonc
// the addon's package.json
"devDependencies": { "@dominevo/viewer-kit": "*" }
```

```ts
import { useKitTheme, ScreenToolbar, DataList, DataListRow } from '@dominevo/viewer-kit'
```

Do not declare `declare module '@dominevo/viewer-kit'` in the addon: the copies drifted from the host
(planning#909). If the host has an export the package lacks, add it here, in one place.

## Version

`HOST_API` (the type `HOST_API` = `40`; the doc comment on it in `index.d.ts` says what each API from 5 on adds) is the host API this package describes. Host API 5 adds the `react-native-webview` host module (native only, not on the web) and the admin building blocks (`StatusPill`, `StatTile`, `KeyValueCard`, `Sparkline`, `SegmentedTabs`, `SearchField`, `FilterChips`, `LogView`, `JobProgress`, `FormSheet`, `SecretField`, `CodeBlock`). Host API 6 adds no module, only additive props: `icon` on tabs, `StatTile`, `StatusPill` and `KeyValueItem`, `logo` on `ScreenToolbar`, `note` on `FormSheet`, `mediaType` on `DataListThumbnail`, and the `boolean` / `select` / `note` kinds of `FormFieldSpec`. Host API 7 adds `Timeline` (the timeline core: items, renderers, a merge option, a Filters panel slot, a day window), `useMediaDownload` and `MediaViewer`; a bundle that uses them declares `hostApi: 7`. Host API 19 adds the media gallery (`MediaGallery`, `ActionButton`, `FileTile`), 21 the generic shell pieces (`Button`, `Row`, `ProgressRing`, `OptionRow`, `useKitNetwork`), 22 the text file store `useKitFiles`, 23 speech (`useSpeechOutput`, `useSpeechInput`; check the export exists, do not declare 23 for it) and 24 what a calendar and an intercom app need (`TimeGrid`, `useKitWalkie`, `useKitFeature` and more), 25 an app's own texts (`useKitCatalog`), `useKitFeatureRetry` and `KIT_THEME`, 26 a fifth section in `AppSections` (`KIT_MAX_APP_SECTIONS`), 27 the shell's assistant (`useKitAi`), 28 keys kept from the desktop window's menu (`useKitKeepKeys`, `KIT_KEEPABLE_KEYS`) and 29 the notification rules of the apps (`AppRulesPage`, `RuleForm`, `useAppRules`, `useRuleTargetsText`, `changeOutcome`) and 31 what a file viewer needs (`KitPdfView`, the plain mode of `LogView` with `plainLogLines`, `appendLogText` and `prependLogText`, `shareTemporary` and `canShare` on `useKitShareMedia`) and 32 a sixth entry in the bar of `AppSections` (`useAppSectionsSettingsPlacement`) and 33 a list that is searched with mistakes, chosen from and swiped (`fuzzySearch`, `SelectionBar`, `SwipeRow`, `swipeAccessibility`) 34 the page of a device, a camera at a moment included (`useKitOpenDevice`), 35 the page an app had open (`useKitPlace`), and 36 who answers a chat and where its data may go (`chatChoices`, `choice` and `conversation` of `useKitAi`) and files that end with the person (`KIT_FILES_END_WITH_PERSON`), and 40 tiles a person arranges by a held drag and a corner (`KitEditGrid`); every one is detected by presence. A bundle declares
`hostApi` at or below it; a change that is not backwards compatible raises it. The host's own list of
exports is the viewer's `src/plugins/viewer-kit.ts`, documented in the viewer repository's plugin host API page;
`scripts/check-viewer-kit-parity.ts` in the server repository fails when this package and the host
disagree on a value export NAME or on the number. It does not compare signatures: that is a
follow-up, where the viewer types its kit object with `satisfies` against this published package so a
signature drift fails at compile time in the viewer repository.

The package is peer-typed against `react` and `react-native`; it imports no other module.
