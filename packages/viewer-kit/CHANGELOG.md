# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.28] - 2027-01-01

### Added

- Host API 40: the types of KitEditGrid, the grid of tiles a person arranges by a held drag and a corner.
- Host API 40: SelectionBar takes look="soft", an icon over each word with no boxes inside the panel.

## [0.1.27] - 2027-01-01

### Changed

- Settings screens with fixed tabs and a fixed Save / Discard bar (SettingsFrame, useSettingsDraft), and the eye on a stored key (host API 39).

## [0.1.26] - 2027-01-01

### Changed

- Apps can show rows a person puts in order (ReorderList) and pick single settings fields to draw (host API 38).

## [0.1.25] - 2026-12-30

### Changed

- Apps can draw their own controls: a value dragged on a tile or a tall slider (useKitValueDrag), the climate dial, a filled trend line, vector drawing with react-native-svg (host API 37).
- Apps can follow their devices and their commands: told when a device changed (useKitDeviceChanges), whether the hub is there and since when (useKitHubConnection), and a command that is cancelled or times out says whether it was sent, refused or unknown (host API 37).
- Apps can show a camera in a tile: a still, live on a tap or by itself (never by itself on a battery camera) (KitCameraPicture, host API 37).
- Apps can show the TV remote of a device (KitRemotePad, host API 37).
- Apps can take photos a person adds (useKitImages, host API 36).

## [0.1.24] - 2026-12-29

### Changed

- Apps can say that the model of an answer is still being prepared (model-preparing)

## [0.1.23] - 2026-12-28

### Changed

- Apps can say who answers a chat and where its data may go (`chatChoices`, `choice` and `conversation` of `useKitAi`), and know that a person's files end with them (host API 36).

## [0.1.22] - 2026-12-28

### Changed

- Apps can bring back the page a person had open (`useKitPlace`, host API 35).

## [0.1.21] - 2026-12-28

### Changed

- Plugin kit types cover host API 34: an app can open a device, and a camera at a given moment

## [0.1.20] - 2026-12-28

### Changed

- Plugin kit types cover host API 33: a search that forgives mistakes, a bar for chosen items and rows with swipe actions

## [0.1.19] - 2026-12-27

### Added

- A kind of notification rule says who it is for and explains itself in full

## [0.1.18] - 2026-12-25

### Changed

- Plugin kit types cover host API 32: six entries in the bar of an app, Settings included

## [0.1.17] - 2026-12-25

### Changed

- Plugin kit types cover host API 31: a PDF view, a plain text mode of the log view, a share that leaves no copy, and new props of the media viewer, the toolbar and the search field

## [0.1.16] - 2026-12-25

### Changed

- Plugin kit types cover host API 30: what the hub knows of the destinations a notification rule names

## [0.1.15] - 2026-12-25

### Changed

- Host API 29 typings: KIT_MAX_APP_SECTIONS (26), the assistant useKitAi (27), useKitKeepKeys (28) and the notification rules of the apps, AppRulesPage, RuleForm and useAppRules (29), plus the new Row props, speech availabilityDetail and the required heat colours.

## [0.1.14] - 2026-12-23

### Added

- The typings now describe host API 24: the media gallery, the shell pieces (Button, Row, ProgressRing, OptionRow), useKitFiles, speech, TimeGrid, useKitWalkie, useKitFeature and the other additions of APIs 19 to 24, with every new component and hook typed as possibly undefined, so a bundle can detect an older viewer.

### Changed

- The theme types require `colors.categoryA/B/C` and `typography.size.xl/xxl/xxxl` (host API 21): add them to a hand-written token object, and expect `undefined` on a viewer older than 21.
- Host API 25 typings: useKitCatalog, useKitFeatureRetry, KIT_THEME, and dialogLabel on SheetModal.

## [0.1.13] - 2026-12-22

### Changed

- Declares host API 20: the group of the test push input is `groupId` and its refusal reason is `group-not-found`.

## [0.1.12] - 2026-12-16

### Changed

- Declares host API 18: useKitSharedFiles, useKitShareMedia, useKitFileUpload, KitDropZone and the additive Timeline props thumbRow, zoomControls and onLongPressEntry.

## [0.1.11] - 2026-12-16

### Changed

- The kit declares the test targets a phone is registered on and lets a test push or call name the server it goes to (viewer host API 18).

## [0.1.10] - 2026-12-16

### Changed

- Declares useKitSendTestCall, and bucketId on the test push (host API 17)

## [0.1.9] - 2026-12-16

### Changed

- Declares KitScreenScroll and host API 13: a screen scroller that clears the viewer bottom nav

## [0.1.8] - 2026-12-15

### Changed

- Apps can use the viewer's flat timeline, formatted text, clipboard and file sharing when the viewer offers them (optional exports)

## [0.1.7] - 2026-12-15

### Changed

- Host API 10 declarations: useKitPushStatus, useKitSendTestPush, useKitLaunchParams

## [0.1.6] - 2026-12-15

### Changed

- Plugin kit types cover host API 9: useKitStorage, closable and addable tabs, persistent app sections, frame keep-alive, toolbar title press

## [0.1.5] - 2026-12-14

### Changed

- Plugin kit types cover host API 7: Timeline, media download and media viewer
- Types: optional useKitBottomInset() for pages that pad their own scrollers under the shell bottom bar
- Declares kitScrollBottomPadding and host API 8

## [0.1.4] - 2026-12-14

### Changed

- Declares host API 6: the admin building blocks of API 5 (StatusPill, StatTile, FormSheet, LogView, ...) and the API 6 props (icon, logo, note, mediaType, boolean/select/note form fields)

## [0.1.3] - 2026-12-13

### Changed

- Host API 5: the react-native-webview host module on native

## [0.1.2] - 2026-12-13

### Changed

- Icon doc: an unknown glyph name draws nothing

## [0.1.1] - 2026-12-11

### Changed

- New types-only package: the viewer plugin host API (host API 4) declared once for every addon app
