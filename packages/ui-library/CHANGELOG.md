# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.162] - 2027-01-02

### Added

- Generated hooks for the notification row actions (silence a row's device, take a device out of a rule)

## [0.1.161] - 2027-01-01

### Added

- Hooks for the YouTube and link-saving methods

## [0.1.160] - 2027-01-01

### Changed

- The scoped settings form of an addon draws the home scopes only; a person's own settings are drawn by the addon's app.

## [0.1.158] - 2027-01-01

### Changed

- The player's connection code can be loaded without a screen, so the hub's protocol test runs the same rules as a page
- Live view: when the hub changes quality right after opening, the picture no longer replays the last seconds; the last picture stays until the new stream is at the present.
- Live view: on a line that delivers picture and sound in late bunches the player now stays further behind (up to 0.8 s in all) after the second bunch, so the sound no longer cuts out and the picture no longer stops; it returns to the usual delay after 30 s of a good line. The sound report is repeated once a minute while sound is on and something happened, with the silences heard and the delay held.
- Live view with Dominevo on iPhone: the sound no longer goes on and off several times a second

## [0.1.157] - 2027-01-01

### Fixed

- Hooks for the offline copies of Media

## [0.1.156] - 2027-01-01

### Changed

- Hooks for the two media library methods that list and set the cover of a season

## [0.1.155] - 2027-01-01

### Changed

- Live sound on a weak line: the second connection for sound is asked for only after repeated late sound, is given back when it does not help, keeps a talk that is on it, and is placed by the hub's own clock
- Live sound on a weak line: a page moves its sound (and talk) to a second connection of its own when it is seen to arrive late, so lost picture data no longer holds it back; on a good line, and with a hub that is not updated yet, nothing changes
- Live sound on its own connection: a tap no longer closes it under a talk or while it plays when one answer is late, and a long mute lets it go also when the page was in the background meanwhile

## [0.1.154] - 2027-01-01

### Changed

- Typed hooks for moving a film or a series to another folder
- Live sound after a connection that stood still: what is too old is left out and the sound goes on from now, instead of a burst of old sound

## [0.1.153] - 2027-01-01

### Changed

- The media player has a session for the sound of a camera and the talk through it without its picture, for a page beside a picture drawn elsewhere.

## [0.1.152] - 2027-01-01

### Changed

- Author keys of native apps: an administrator can list, accept and forget them

## [0.1.151] - 2027-01-01

### Changed

- Hooks for the files of a film or series and their bin.

## [0.1.150] - 2026-12-31

### Changed

- A read hook for the live protocol the hub suggests.
- Live player: a recording opened by dragging the timeline no longer fails with a playback error when the live picture had another resolution.
- Live player: a single playback error no longer makes the player give up on a video format that had been playing on the device.
- Live player: sound that lost a stretch on the way goes on in step with the picture instead of stopping, and the view's sound report now says how often and how long the sound stood.
- Generated hooks for doorbellCall.getMine and setMine

## [0.1.149] - 2026-12-31

### Changed

- Discarded tracks: the threshold report and the labelling queue are served by the hub, replacing the label census.

## [0.1.148] - 2026-12-31

### Added

- Client hooks for reading and correcting a wrong film or series match.

## [0.1.147] - 2026-12-31

### Changed

- The headless entry also gives the unit preferences of the account, for the phone app's widgets

## [0.1.146] - 2026-12-31

### Changed

- The headless entry exports the settle time of a confirm, for the phone apps

## [0.1.145] - 2026-12-30

### Changed

- The generated hooks cover the call pass of a doorbell call and the calls-only registration of a phone

## [0.1.144] - 2026-12-30

### Changed

- Client code regenerated for the doorbell call pass and the live protocol of a phone.

## [0.1.143] - 2026-12-30

### Changed

- A picture that arrives after the time kept for it is refused with a clear message.

## [0.1.142] - 2026-12-30

### Changed

- The live player can give its sound to a recording of the picture, also while it is muted, and says beforehand whether the camera has any
- Clips in the live player: what a clip cannot do is known before it is tried, the speed shown is the real one, and a clip whose camera is busy stands still and goes on with the next press instead of getting stuck
- Live player: a clip can be sent back as far as the hub still has it, and a recording with sound says when the browser wants a touch to go on

## [0.1.141] - 2026-12-30

### Changed

- Recordings in the live player: pausing right after jumping to another moment always shows the picture of that moment, instead of possibly loading without end
- The live player plays the clips a camera or a home hub keeps: it says while it opens, how long the clip is and where it stands, and never wakes a battery camera again by itself
- A choice drawn as cards shows the icon of each option
- Recordings in the live player: pausing right after jumping to another moment always shows the picture of that moment, instead of possibly loading without end
- The live player plays the clips a camera or a home hub keeps: it says while it opens, how long the clip is and where it stands, and never wakes a battery camera again by itself

## [0.1.140] - 2026-12-30

### Changed

- A recording in the live player goes on after a pause also when the hub sends it in two parts (planning#1368)
- The live player of the hub's own protocol can talk through a camera: press, speak, release. The microphone is given back the moment the talk ends, whatever ended it.

## [0.1.139] - 2026-12-30

### Changed

- The live player plays recordings on the connection of the live picture: jump, drag, step, pause, speed, and back to live (planning#1368)

## [0.1.138] - 2026-12-30

### Changed

- The live player lets the hub decide the "Automatic" quality where the hub can: it says how large the view is, answers questions about codecs, and tells when the link is too slow for more.
- The live player of the hub's own protocol plays the camera's sound, kept at the picture; it starts muted (planning#1368)
- The live player gives a data channel its own, longer time to connect (planning#1368)
- The live player's sound starts with a touch where the browser asks for one, says why when it cannot be played, and stays with the picture also when the hub has to convert it (planning#1368)

## [0.1.137] - 2026-12-29

### Changed

- The own live connection shows its picture in the iPhone app, and a player that fails waits before it tries again

## [0.1.136] - 2026-12-29

### Changed

- The device value picker can be limited to the fields a form accepts
- The weather station card shows the outdoor light level beside the solar radiation
- The generated hooks have the methods of people's own AI accounts

## [0.1.135] - 2026-12-29

### Changed

- Locks and alarms ask before every command, locking and arming included, on their card and in the rows of the Devices table, also on a phone; an alarm that wants a code asks only for the code, and neither a double press nor a held key answers the question

## [0.1.134] - 2026-12-29

### Changed

- An option of a Select can carry a second line that wraps: what it does or, when it is disabled, why.

## [0.1.133] - 2026-12-29

### Changed

- The history of a device says a timed "Turn on" in words.

## [0.1.132] - 2026-12-29

### Changed

- TimeSeriesChart can leave out the latest value of a single line (hideValue) where it is already written beside the chart
- Charts and sparklines write the value under the pointer with the formatter of the chart
- New live player over the hub's own media protocol, without WebRTC: the picture comes up on an open connection, and changes quality without going black. Used by the app where it is chosen as the live protocol in the Cameras settings.
- The live player over the hub's own protocol tries again by itself after a failure, keeping the last picture, and says why; it hands over to WebRTC only for what it does not have yet.

## [0.1.131] - 2026-12-28

### Changed

- The option lists, tile pickers, add-many dialog and tables find a row with the words in any order and without accents, with one typing mistake in a word of five letters or more and two from eight; a picker lists the best match first, and a table finds a serial or an address by a piece of it

## [0.1.130] - 2026-12-28

### Changed

- Lock, valve, alarm, humidifier and water heater cards show no age when the time of the last change is unknown
- Hooks for the new AI methods
- ViewSwitch has a large size, 44 px high on a phone
- A key held down on the button that opens a question no longer answers the question
- New live player over the hub's own media protocol, without WebRTC: the picture comes up on an open connection, changes quality without going black, and hands over to WebRTC by itself when it cannot go on. Used by the app behind a switch of the Cameras app.

## [0.1.129] - 2026-12-28

### Added

- New generated hook for the widget catalogue of a dashboard (addonWidgets.getDashboardCatalog).
- The notification rules capability lets a signed-in person list and set the cameras whose notifications they stopped for themselves

## [0.1.128] - 2026-12-28

### Changed

- The generated client knows the camera picture function of the assistant

## [0.1.127] - 2026-12-28

### Changed

- The condition picker knows the service value condition
- Hooks for the names Dominevo keeps for a lock's users.

### Fixed

- The rule that tells a pet device without errors from a faulty one is shared with the app

## [0.1.126] - 2026-12-27

### Changed

- The media library can find, read, follow and stop following a TMDB movie collection (searchCollections, listCollections, getCollection, getMovieCollection, followCollection, unfollowCollection, refreshCollection).

## [0.1.125] - 2026-12-27

### Changed

- The rule that finds the heat pump an energy system is linked to is shared with the dashboards.

## [0.1.124] - 2026-12-27

### Changed

- Device history says when a person made a command through the assistant.
- ValueBar can be drawn in steps, with a handle, or as a reading nobody can move; Dial can be drawn as a reading

## [0.1.123] - 2026-12-27

### Added

- ValueBar: a large bar for a device value that never changes it when the page is scrolled from it

### Changed

- The climate card and the app's page follow one rule for a thermostat that works or waits.
- On an iPhone, the options of a select inside a settings sheet open from the bottom of the screen; the ring of the picked colour is not cut off.

## [0.1.122] - 2026-12-27

### Changed

- The library's hooks cover the questions about the home and the Chat app's permission to send home data online

## [0.1.121] - 2026-12-27

### Added

- Generated hooks for the new widget reads (planning#1667)

## [0.1.120] - 2026-12-27

### Changed

- Hooks for the weather forecast capabilities.
- The data hooks for the services (what add-ons know beyond the devices); no page uses them yet

## [0.1.119] - 2026-12-26

### Changed

- The day view of the energy card shows 0 kWh, and the figures worked out from it, for a counter that stood still for days while its meter was heard that day
- The camera player no longer leaves a background check running after it closes or changes camera while a recording jumps to a new moment.
- The colours and the white range a light card offers now come from one shared list; nothing changes on screen.
- Every control that makes a siren sound asks first: its card, its row, its switch and its timer; stopping it never asks.
- The quick switch of a siren in the expanded rows of a device item asks before it sounds; no page shows those rows today.

### Fixed

- A number setting moves by its own step when it is read in another unit: half a degree Celsius is 0.9 degrees Fahrenheit.

## [0.1.118] - 2026-12-26

### Changed

- Drying and fan-only are blue in the climate controls instead of grey.
- The picture of an air conditioner or a thermostat takes the colour of its mode from the hub, and stands still while the device waits
- The climate card on the device page takes the colour of its mode, also while the device waits; on the dial only the stretch from the room temperature to the target is coloured, filled while it works and an outline while it waits. Dry and fan-only show a thin blue line.

## [0.1.117] - 2026-12-26

### Changed

- A form field drawn by a page can show why its value was refused

## [0.1.116] - 2026-12-26

### Changed

- New call to restore a dismissed device found on the network.

## [0.1.115] - 2026-12-26

### Changed

- Generated hooks for a person's own notifiers and notification groups
- The card of a motorised door opens its confirmation when a widget or the Watch sends you there to open or close it, as a garage door and a gate do.

## [0.1.114] - 2026-12-26

### Changed

- On device pages and in lists every movement of a garage, a gate and a door asks first, sliders included; a no sends nothing, and Stop is immediate. On a dashboard tile a garage and a gate ask, a door does not
- A confirmation names the device and what it is about to do, for example Open Garage door?
- A history chart with too many points for its period says that only the most recent part is drawn
- A history chart whose values only an administrator can read says so

### Removed

- The generated hooks for the internal sign-in methods of user-management are gone

## [0.1.113] - 2026-12-26

### Changed

- Generated hooks for the icon and name of an app, and for keeping the content of a notification
- Hooks for a film's stream: open, keep and close

## [0.1.112] - 2026-12-25

### Added

- The actions menu can show its dots in a row as well as in a column

### Changed

- The segmented switch can draw its icons alone
- A page that hosts addon widgets can tell a list not read yet from a missing widget, and draw its own message for a widget that cannot be shown
- The sheet an actions menu opens in on a phone can be titled with the thing it acts on
- The widget list says which widgets belong to the sign-in page
- A widget whose code could not be loaded, for example during a hub restart, loads when it is tried again, without reloading the page
- Device cards: in a narrow place four values stand two by two, so none is cut
- A person chosen in a list and not in it any more is called "not in the list", because the list cannot tell whether they are gone
- Enter in the search of a list no longer confirms the whole dialog
- A choice by area can name its items as areas

## [0.1.111] - 2026-12-25

### Changed

- The figures in the centre of the energy card no longer overlap their names in any language
- The device picker names the kinds of device in your language

## [0.1.110] - 2026-12-25

### Changed

- Generated hooks for the device ownership report and repair, and for the list of every registered integration
- The mesh network page can carry the addon's own removal warning and says when a removed node could not be deleted from Dominevo, and reads the list again when that dialog is cancelled.

## [0.1.109] - 2026-12-25

### Added

- Hooks for the notification-audience capability.
- Hooks for the search for TVs on the network

## [0.1.108] - 2026-12-25

### Changed

- Generated hooks for moving a device to another integration

## [0.1.107] - 2026-12-25

### Changed

- Generated hooks for the new Net tools file methods

## [0.1.106] - 2026-12-25

### Changed

- Generated hook for the media library's absent episodes

## [0.1.105] - 2026-12-25

### Changed

- Generated hooks for the rules of the apps (app-rules)

## [0.1.104] - 2026-12-25

### Changed

- Device lists: the controls column has one maximum width for every device type, so names stay readable; longer controls fold behind More controls, or into the row's sheet on a phone
- `@dominevo/sdk` 0.1.4 or later is required as the peer version
- A command started while the hub is known to be unreachable is no longer held and run when the hub returns
- A live player that connects through the hub's own connection no longer gives up during a long hub outage: it keeps trying, and reconnects as soon as the hub is back. The older direct (WHEP) connection still stops after its 40 attempts

## [0.1.103] - 2026-12-24

### Changed

- Heating is drawn in its own colour on the device cards: thermostats, heaters, heat pumps and water heaters
- In the light theme a primary button is a lighter orange with dark text; every solid colour now carries its own readable text colour
- The climate and air conditioner controls and the plug-in heater page use the same mode colours as the device cards: heat, blue for cooling, amber for automatic modes
- The music tile of a media player is readable in the light theme
- A water heater at temperature or in away mode is amber, and reads On instead of At temperature while a temperature is not known
- A heat pump that runs without saying whether it heats or cools shows Running in amber, and the device page picture takes the colour of what the heat pump or heater does
- Pages can ask what a person may choose for their own device tile
- Hooks for the dashboards methods

## [0.1.102] - 2026-12-24

### Changed

- The cards of a running humidifier and pet fountain are amber instead of blue.
- The climate card is amber in auto and heat/cool mode, whatever the device is doing

## [0.1.101] - 2026-12-24

### Changed

- Fan card: the moving air lines stay behind the drawn fan and no longer run across the speed slider, the buttons or the oscillation controls.

## [0.1.100] - 2026-12-24

### Changed

- An editable list keeps the row and its focus while its name field is typed in, and a secret field follows a stored value the host withdraws

## [0.1.99] - 2026-12-24

### Added

- Generated hook usePipelineOrchestratorGetNodePlacementHealth

### Changed

- A personal device's location dialog lists its last 24 hours of stays (address or Unknown location with coordinates, friendly times, a Now badge) and the selected stay is shown and centred on the map; personal devices get a hero picture per role
- A device card draws no state caption while its state is not known, instead of a bare dash
- The location dialog's 24-hour window ends when the dialog is opened, so a reopened dialog no longer shows an old window and a wrong Now
- Hooks for the notification inbox methods (unread counts, mark read, delete, one entry).
- A device card opens its own Unlock, Disarm, garage or siren confirmation when the app asks for it; the user still confirms
- The recording settings preselect motion and objects when a band becomes Events, show a message and hold Save on a band with no trigger, and warn on a stored one
- The large fan card draws each oscillation axis inline (span chips, From/To steppers or a fixed-angle stepper) from the hub's model; the compact card keeps its popover, and an axis without reported limits shows only its switch. The angle arc's Quick setup spans are removed.
- A light that is off keeps its brightness level on the slider in a muted tone instead of the lit colour, in the device list and on the device page.
- The device card's brightness slider stays usable while the light is off (grey, with its level), and a muted slider is readable on the light theme
- Device card: the value under a vertical slider fits "100%" instead of cutting it.
- A device that is not a container is no longer named or suggested through one of its children, even with an old primary-child pick

## [0.1.98] - 2026-12-23

### Changed

- The generated hooks cover the device form methods
- Fixed: the power source of a camera, opened from the device card, now sends its command; a refusal from the power source is shown to the operator instead of being ignored
### Changed

- Regenerated system hooks for the saved accelerator verdict read

## [0.1.97] - 2026-12-22

### Changed

- Three neutral category colours (category-a, category-b, category-c) for app content, matching the viewer's kit
- Generated hooks for the hub log read and the accelerator report

## [0.1.96] - 2026-12-22

### Added

- A reorder handle (useReorderList, ReorderHandle): drag a row by mouse, touch or keyboard, announced to screen readers, without taking page scroll on a phone.
- A device a saved item names but that no longer exists is marked in place, with Remove and Replace (MissingDeviceMarker, ReplaceDeviceDialog, useMissingDeviceIds)
- A device card whose capability is bound but whose state is unknown now keeps its commands (lock, cover, alarm, climate, plug, heater, light, vacuum, mower, valve) instead of showing unavailable
- Device cards for a fan, humidifier, water heater, media player, dishwasher, pet feeder, script and automation keep their commands when the state is unknown, and the lock, cover, climate, vacuum and valve unknown looks are faded and neutral
- Device hero cards, panels and row controls keep their commands when the state is unknown: lock, fan, light, humidifier, heater, switch, cover, alarm, script and automation show a neutral State unknown and both directions instead of hiding or guessing a position.
- Valve, media player, air conditioner and climate panels, dishwasher and pet feeder keep their absolute commands when the state is unknown, and the unknown-state row controls fit a phone row.

### Changed

- The generated system hooks include pipelineAnalytics.getTrackFunnel and getOccupancyAudit.
- Generated hooks for the assistant adoption and exporter methods
- Generated hooks for the assistant placement methods.
- Generated hooks for the assistant camera-link methods.

## [0.1.95] - 2026-12-22

### Removed

- The generated hooks for the notification bucket capability are removed

## [0.1.94] - 2026-12-21

### Changed

- Regenerated system hooks for the new camera controls list method.
- Regenerated hooks for the new camera-controls presence check

## [0.1.93] - 2026-12-21

### Changed

- The generated system hooks no longer expose deviceManager.applyContainerFold

## [0.1.92] - 2026-12-21

### Changed

- The generated system hooks include deviceTiles.getDeviceDesigns.
- The generated system hooks include the deviceTiles grid preset methods.

## [0.1.91] - 2026-12-20

### Changed

- A device page no longer crashes while its zones slice is partly answered; the Show zones switch waits instead.
- The image field names the four new media refusals (content type mismatch, device required, device removed, media unavailable).

## [0.1.90] - 2026-12-20
### Added

- A hook for the new pipeline-analytics listTrackNotifications method

### Changed

- Generated hooks for pipelineAnalytics.getDiscardLabelCensus

## [0.1.90] - 2026-12-20

### Changed

- Generated system hooks include the calendarsEdit capability
- The address line, the place picker and the device location map ask the hub for addresses and tiles; the browser no longer contacts a geocoder or a tile host.
- Dialogs have a new, wider size (width="wider", 30% above wide) for tables shown whole.
- The exporter devices dialog reads actions and notifiers from one source and says when one of them could not be read.
- Device pickers read provider labels and areas from the one picker source; an unreadable device list shows no label and no area instead of an empty fleet

## [0.1.89] - 2026-12-20

### Changed

- Generated hooks for deviceTiles.listPresets and the extended readValues.

## [0.1.88] - 2026-12-19

### Changed

- Generated hooks for the device-tiles widget library methods

## [0.1.87] - 2026-12-19

### Changed

- Generated hooks for personalDeviceSelf replace the walkie and call-reply hooks of personalDeviceApp.

## [0.1.86] - 2026-12-19

### Changed

- Generated hooks for the discarded-track methods of pipeline analytics.

## [0.1.85] - 2026-12-19

### Changed

- Generated system hooks include the new calendars-read capability
- The Dialog gains a wider size (wide) for editors with a list beside a detail panel
- The device table nests rows by the server's groupParentId instead of deciding itself

### Fixed

- The device table nests children through the shared nesting rule

## [0.1.84] - 2026-12-19

### Changed

- Walkie-talkie calls of the personal devices app are available as generated hooks

## [0.1.83] - 2026-12-19

### Changed

- New useDeviceCapabilityPresence(deviceId, cap): per-device capability presence from the device's own bindings

## [0.1.82] - 2026-12-18

### Changed

- The sensor card draws its last day as a soft floor behind the value, in the scene's colour; climate and weather cards no longer show a footer trend
- Generated system hooks include the stream broker's offerHlsRelay method

## [0.1.81] - 2026-12-18

### Changed

- The source select key can select one named source
- The single-reading sensor card draws its last 24 hours as a soft area behind the value instead of a footer chart with axes; the climate and weather cards no longer show a footer trend (tapping a reading still opens its history)

## [0.1.80] - 2026-12-18

### Changed

- Generated hooks for the notification-own-history capability and notificationBuckets.receivedBy.
- A reading's trend tooltip names the time of the point instead of a raw timestamp, and a fan's last row of readings keeps the width of the rows above instead of stretching one trend across the card
- Readings shown as cells on a card (a fan's temperature and humidity, a composed sensor's tiles) no longer draw a mini trend curve; tapping a reading still opens its history
- A connected device card with no state yet now keeps its hero frame: a placeholder while the state loads and an unavailable card with the reason when the device reports none
- resolveSensorDisplay takes its unit and precision from the shared resolveReadingDisplay rule (no change in output)
- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered
- A source key of a remote layout can name one source: a tap selects it, with no picker.

## [0.1.79] - 2026-12-18

### Changed

- Generated capability hooks include notificationRules.getOwnHistory

## [0.1.78] - 2026-12-18

### Changed

- generated hooks gain deviceTiles.getDetail, deviceTiles.runControl and heroLayout.getDetail
- The remote panel of a device card is drawn from the roles that resolve on the player

## [0.1.77] - 2026-12-18

### Changed

- Generated hooks for the notification group magic-code methods.

## [0.1.76] - 2026-12-18

### Changed

- Config forms know an image field kind (drawn by a later release); a colour field names its ready colours swatches
- Notification-group look editor: the colour field is a picker with the server's swatches, the image field uploads, imports by URL, crops with a live preview and clears through the group's own methods, and a preset picker fills colour, glyph and image

## [0.1.75] - 2026-12-17

### Changed

- Generated hooks for the notification-groups look-image methods
- The generated capability hooks include the media player key methods (sendKey, listKeys).

## [0.1.74] - 2026-12-17

### Changed

- Generated hooks include the device-history recordCapSamples method.
- Generated hooks for the notification-groups capability

## [0.1.73] - 2026-12-17

### Changed

- System hooks include the watch pairing methods of the personal device app.

## [0.1.72] - 2026-12-17

### Changed

- The generated system hooks gain the stream-broker offerJpegRelay mutation
- The generated system hooks drop the removed getJpegLiveGrant method

## [0.1.71] - 2026-12-16

### Changed

- Viewers without administrator rights no longer trigger a denied camera-metrics request on every camera tile

## [0.1.70] - 2026-12-16

### Changed

- Generated hooks include the artifacts capability
- The device panel and the notification controls now resolve a device icon through one shared rule

## [0.1.69] - 2026-12-16

### Changed

- Generated hooks for the phone group mute methods

## [0.1.68] - 2026-12-15

### Changed

- Generated hooks include cameraStreams.getJpegLiveGrant

## [0.1.67] - 2026-12-15

### Changed

- Generated hooks for the audit and audit-source capabilities

## [0.1.66] - 2026-12-15

### Changed

- Device card Interactions rows name who operated a lock, by the principal the device reports
- A lock's History filters its rows by the user who operated it

## [0.1.65] - 2026-12-14

### Changed

- Generated hooks include the personal-devices test doorbell call

## [0.1.64] - 2026-12-14

### Changed

- Read-only table columns can be of kind copy: the value with a copy-to-clipboard button.

## [0.1.63] - 2026-12-14

### Changed
- The generated system hooks include useSystemGetVersion
- A device served by an installed addon that has no integration row (personal devices) is no longer classified as an orphan device
- Devices table: the Type column shows the translated type with its icon, a new Instance column names the integration instance, the Features column is gone, Hardware reads the full listing of the rows on screen, and the Type and Role filters show their icons

## [0.1.62] - 2026-12-14

### Changed

- Headless settings-form engine (field visibility, device section placement and role checks, the save controller, instance form values) now ships in the headless entry for native apps
- Headless settings-form engine gains the field-kind traits table, the form plan, validation, call-descriptor writers (one device batch per Save) and useSettingsForm
- Settings form engine: Save is blocked only by rules the schema declares, a key without a writer is skipped instead of pinning Save, and the controller reports saving
- ConfigFormBuilder takes over the admin form builder: new props adaptiveSections, fieldComponent and visibilityContext; resolveLabel and the ConfigFormFieldProps type are exported
- Settings forms now draw each field kind through one typed widget map and plan their sections and tabs with the shared settings-form engine; a settings write goes through its cap-call writers
- ConfigFormBuilder takes fieldErrors (a message drawn under a field); the settings-form engine exposes blockingErrors and collectFormProblems, and a refused write is a non-blocking notice (FormSaveBar notice) cleared by an edit or a landed retry

## [0.1.61] - 2026-12-13

### Changed

- Device pickers and device rows ask the shared device-grouping predicates instead of comparing the container type; behaviour unchanged
- DialogContent takes an inline prop that draws the dialog open in the page flow, for galleries and design captures
- Live view keeps its audio after a camera reconnects

## [0.1.60] - 2026-12-13

### Changed

- Add-many dialogs (such as linking cameras) show a single confirm button on a phone: the Selected bar holds it and the footer is gone; Cancel is the close X

## [0.1.59] - 2026-12-13

### Changed

- The generated hooks include the notification-buckets capability

## [0.1.58] - 2026-12-12

### Added

- Generated system hooks cover the camera-controls capability

## [0.1.57] - 2026-12-12

### Changed

- Regenerated net-hosts and net-files hooks: the check-offers hook is gone

## [0.1.56] - 2026-12-12

### Changed

- Generated hooks for listing the file-sharing protocols of net hosts

## [0.1.55] - 2026-12-12

### Added

- The media library can search TMDB series by title (searchSeries), marking the ones already followed.

## [0.1.54] - 2026-12-12

### Changed

- Generated hooks cover the new media-library movie destination and lookup methods

## [0.1.53] - 2026-12-11

### Changed

- Removed the unused CapLinkCell composite (the Customize table's capability link row replaces it)
- The energy card imports its counter and balance derivation from @dominevo/types
- classifyDeviceNativePresence and DeviceSearchAnswer are exported for pages that ask whether a device-native capability exists
- Time windows and notification schedules can name a season (summer or winter) and a holiday flag; SiteModesInput is the new row
- A notification schedule window can cover the whole day: an end of 00:00 is stored as the end of the day
- TimeWindowInput shows the Season / Holiday row only where the consumer opts in with modes

## [0.1.52] - 2026-12-11

### Changed

- Generated hooks for the ir-library capability
- Generated hook for the notification centre's test media (no visible change)
- Broker pickers also offer an instance whose kind is reached as a broker through another function (an Unraid server): choosing a broker of kind unraid now lists the servers

## [0.1.51] - 2026-12-11

### Added

- Generated hook for the admin personal-device test push
- Button and knob presses are recorded: each press is a row of the device's Interactions list, and a fast run of the same event (a knob turn) is one row with a count
- The generated hooks include personalDeviceApp.sendSelfTestPush

### Changed

- Tooltips no longer inherit uppercase, bold and wide letter-spacing from the label they sit in (the Customize section hints)
- Generated hooks for the Net tools capabilities
- Generated hooks for the network files rename, delete and browse methods
- ToggleChipRow: a wrap prop lays the chips on several lines instead of one sideways-scrolling row
- Device pickers: the selected strip no longer has a Collapse / Show all toggle, Group by is one dropdown, the filter row is always shown and wraps instead of scrolling sideways, and one X clears the search and every filter
- Device pickers: the filter row under the search is the same on phone, tablet and desktop (Group by selector, one filter chip per facet with its count, one X to clear), with touch-sized controls on a phone; the empty selected strip takes one line
- Device pickers: a selected pill and its remove button are full touch size on a phone, the selected strip ends on a whole row, and a long empty hint wraps instead of being cut
- Location: the device location dialog and the place editor show the address of the position, the map has a button that goes back to the position, and a device's owning account is named beside its name. The browser position is offered only where a caller asks for it.
- Address lookup: an address service without a reverse lookup says so, a search.php service is supported, a position that jitters by a few metres is not asked again, and the previous address stays while a new one is looked up. The owner badge sits on the name line of a device row.
- The condition picker has an icon for the new camera sound trigger
- Doorbell call list: a doorbell can ring chosen users and phones as a call, a notification or both (the doorbell-call capability and its device form; the phone app registers a call token and answers or declines a ring).

### Fixed

- Accent-coloured text now uses the AA-contrast text token, so links and highlights stay readable in the light theme

## [0.1.50] - 2026-12-10

### Added

- regenerated system hooks for the media-library getPlaybackLinks method
- Generated cap hooks gain brightness.stepBrightness and fan-control.toggleOscillating
- Pickers (add-many, pick-one, scope): a filter row under the search with Group by Device type / Area / Integration and multi-select Device type, Device role and Area filters with counts, fuzzy search inside the filters, a highlighted Selected button on a phone, and a locked page scroll under open dialogs
- Internal: code comments cite the renumbered heat pump decision (D1152); no behaviour change.
- Disabled rows in every selector list are dimmed, so a disabled picker looks disabled.
- Generated hooks cover the notification centre's button mint (planning#1102).

### Changed

- Device-and-value pickers (Customize sources, fill from a device, template insert, automation value) are three numbered columns, device, value, conversion; the list scrolls inside its box and the picked source stays on top with a remove button. Devices that do not support the value are never listed and the show-unsupported link is gone
- Event selector: one EventField (device | event | options, with a device/event toggle and removable picks) replaces DeviceEventPicker; new DeviceFiredField for device-fired inputs
- A select control's card now shows its current option, and its parent's expanded rows offer an inline select; an unread value shows as unknown
- TimeWindowInput gains a sunEnds option so a clock-only window can end at sunrise or sunset, and the schedule window converters keep a stored sun range through an edit
- Modals can now own a history entry (useModalUrlFlag): Back closes the modal, and closing it leaves no stale entry.
- Modal history hardening: a close followed by an open no longer loses the open, editing another URL param keeps a modal's Back behaviour, and one modal can hand over to another without a stale entry.
- useModalUrlSlot and useModalUrlOpenState: several dialogs on one page share the dlg/sub URL params, with a useState-shaped open flag.
- New InfoHint (info icon with a tooltip); the selector note and the cap-link hint now sit in a tooltip instead of taking layout
- Selector behaviour (filter, toggle, keyboard, the sheet-or-popover rule, accessibility roles) now lives in one shared headless core; no screen changes yet
- ViewSwitch gains disabled, per-option title/description/trailing, a cards layout and arrow-key navigation; the event option list uses it
- ViewSwitch gains disabled, per-option title/description/trailing, a cards layout, an activation mode (auto or manual) and arrow, Home and End key navigation; the event option list uses it
- Added a read-only "what refers to this device" query (deviceManager.getDeviceUse), answered by each addon that holds references to a device
- Deleting a device now shows what uses it and what the delete will do to each use, and holds the delete back when something blocks it
- Segmented choices on chart windows, device-card chip rows, the step inspector, the device picker's group-by and the tag colour dialog now share one control, with arrow-key navigation
- ViewSwitch: a segment strip wider than its container now scrolls inside itself, and takes a fill option to span the full width.
- New headless path model (breadcrumb, join, list codec) shared by folder browsers.
- Added the node-path settings field (PathBrowserView, NodePathSourceProvider): pick one folder or a list of folders on a node, with a plain-text fallback when no browse source is provided.
- New Selector component: one control for single, multi, menu and date choices that opens a bottom sheet on a phone and a popover on a desktop; popovers anchored to a control now follow the same window-size rule (a phone in landscape gets a sheet).
- OptionSelect search now matches fuzzily and ignores accents, so it finds more rows than the old plain substring match
- Tag suggestions, the compact device batch-actions menu and the icon picker now open through the shared selector surface (a titled sheet on a phone); wireable-field and ffmpeg flag lists use the shared selector list, with search on long lists
- On a phone, every dropdown, option list, multi-select, action menu and kebab menu now opens as a bottom sheet with touch-sized rows; on a desktop they keep their popover.
- A phone's selector sheets show Done, Search and No matches in the admin language, return focus to the control on close, and a hardware keyboard sees the row Enter will commit.
- Selector date and datetime accept a typed date (YYYY-MM-DD, with HH:mm for a datetime) as well as the calendar; config-form datetime fields and the history custom window use it instead of the native picker
- The recording timeline's day picker is the date selector, with typed entry
- Selector accepts a button trigger and a trigger text; SelectorInlineList takes multi-select
- Training base models, pipeline multiselect fields and the History points picker now use the shared selector; SelectorInlineList can tick several rows

## [0.1.49] - 2026-12-08

### Changed

- Generated hooks for the personal-device push methods

## [0.1.48] - 2026-12-08

### Changed

- Info callouts in settings forms wrap long code and URLs instead of widening the dialog, and a table no longer shows a spurious horizontal scrollbar caused by a hidden tooltip
- Device card interactions: a linked trigger or automation shows its name (linked to its editor) instead of the raw runner id, a command with no status field reads as 'Command: <method>' with its outcome, and 'just now' / 'N s' ages tick every second under a minute
- Dropdown menu items wrap with proper line height and the menu is capped to the viewport
- New OneItemPicker: pick one device on the selection shell, with the pick always visible and removable
- Removed the old DevicePicker composite; every device selector now runs on the selection shells (SelectionShell, ColumnsShell, AddManyDialog, OneItemPicker, ScopeSelector)

## [0.1.47] - 2026-12-08

### Changed

- The map picker gains a Use current position button, a note naming where an address search is sent, and a search button that waits for the answer
- ToggleChipRow: allLabel is optional; without it the row has no All chip
- DeviceItem and DeviceFleetTable show a device's last seen time (LastSeen component, sortable column); DeviceItemDevice gains lastSeenAt.
- Generated hooks for the new personal-device-app capability

## [0.1.46] - 2026-12-08

### Changed

- New ./playback entry: the recorded-playback core (playback machine, drag mapping, presented clock) is importable without the DOM, so the mobile app shares it
- Camera, node and package lists scroll inside their box with the picked items always in view and removable; new standalone scope list (ScopeList, DeviceScopeList)

## [0.1.45] - 2026-12-08

### Changed

- Recorded playback in the admin player: the timeline playhead now follows the frame actually on screen (updated every 200 ms from the hub's RTP stamp) instead of the 1 s send cursor, late position reports from before a seek no longer pull it back, and a recording or clip asked for while the connection drops is replayed whole on the reconnect unless you seek, scrub or go live in the meantime; the shared playback machine, drag mapping and presented clock are exported from @dominevo/ui-library
- The device-ops removeDevice method is internal: it is no longer in the API, the generated hooks or the method access map
- ScopeSelector and DeviceScopeSelector on the selection shell (search, one Filters button, list scrolls inside, picked items with remove); the old DeviceSelectorPicker is gone
- Add-many and scope lists sort rows by name with named groups first and the full area chain kept apart; a pick the list no longer offers leads the selection in the warning tone

## [0.1.44] - 2026-12-07

### Changed

- Generated hooks include the media library lookupSeries query.

## [0.1.43] - 2026-12-07

### Added

- user-management gains renameUser and transferBreakGlass hooks

### Changed

- Recordings and clips now play only over the live WebRTC session: a click on the timeline or a clip starts a stopped player and plays there, and HLS playback is gone

## [0.1.42] - 2026-12-07

### Added

- Generated media-library hooks for the follow, unfollow, listFollowed, wanted, calendar, destination and rescanPath methods

### Changed

- The device picker opens on the current choice, listed first as Selected; with the filters above the list it shows full device names with the area underneath and a clear "N devices support X" count.
- New SelectionShell and ColumnsShell: a picker's list scrolls inside its own box while the picked items stay in view with a remove button, laid out by the width of the space it sits in
- AddManyDialog: add many devices or actions as a draft on the new SelectionShell, with a Selected tray that stays visible while the list scrolls
- AddManyDialog groups by area, location or nothing, narrows by type and area behind one Filters button, and ticks or unticks a whole group; group headers in the selection shell scroll away with their group instead of pinning.
- The device picker opens on the current choice, listed first as Selected; with the filters above the list it shows full device names with the area underneath and a clear "N devices support X" count.
- Generated media-library hook for followEpisodes
- A select whose stored value is no longer offered shows it as a selectable entry marked pinned, not offered, instead of a blank control
- PageShell no longer caps and centres the page at 100rem: every admin page takes the full width again
- Secondary and hint text is readable again: text that used an opacity modifier on a foreground token now uses the quieter token itself, so it meets contrast in both themes
- Icon-only buttons show their label as a tooltip on hover

## [0.1.41] - 2026-12-07

### Changed

- Generated hooks for the OSD manager virtual layer methods.
- Device pickers group devices by area (tree headings with the path; selecting a parent area selects every descendant), the Zone group mode is replaced by Area, and 'all X in <area>' action targets are named by area path

## [0.1.40] - 2026-12-06

### Changed

- New ShareDialog: share a device or other resource with chosen users and stop sharing
- Device selector and scope pickers show an existing area rule (by area name) instead of failing on it.
- A device card with a location shows a location button that opens its last fix on the map, the fix age and the places it is in
- Progress can stack a second neutral segment after the fill (trail)
- Type-scale tokens (text-caption … text-display), a page column capped at 100rem, and an Interface size preference hook; text-[Npx] sizes replaced by tokens (text smaller than 11px now renders at 11px, the caption size); the chosen Interface size is kept per browser so a Compact / Large screen does not reflow on load
- Generated hooks for the climate window settings (window contacts, alert minutes)

## [0.1.39] - 2026-12-06

### Changed

- Generated hooks for the new area methods

## [0.1.38] - 2026-12-06

### Changed

- Headless table columns now declare a phone role (mobile) and optional text; sorts break ties by name then key so rows keep their place

## [0.1.37] - 2026-12-06

### Changed

- The device history link opens the History page at /history

## [0.1.36] - 2026-12-05

### Changed

- Generated hooks for the media library's online subtitle methods
- Text is easier to read: brighter secondary text, 13px small text, stronger input and switch borders, AA-contrast status colours in the light theme, and a new primary-text colour for active tabs.

## [0.1.35] - 2026-12-05

### Changed

- The device-type and role tables know the personal device
- New GeoPointPicker map component: pick a position and radius on a map, or show device fixes with their accuracy
- Generated hooks for the new places capability

## [0.1.34] - 2026-12-05

### Changed

- Generated hooks cover deviceManager.setOwner

## [0.1.33] - 2026-12-05

### Added

- Generated system hooks include the new sharing capability.

### Changed

- New @dominevo/ui-library/headless entry: platform-neutral table definition, pure search/filter/sort/page functions and a useDataTable hook (no DOM, usable from React Native plugins).
- Phone device lists keep one line per device with only the essential control (fan: on/off, mower: Mow); the fan axis popover on a phone is a bottom sheet instead of being clipped, and the fan mode select no longer overlaps its chevron.
- The addon network page renames a node, with the external-system rename as an option.

## [0.1.32] - 2026-12-05

### Changed

- Media library capability gains searchElsewhere (titles outside the library with the subscribed streaming services)
- User management hooks for disabling a user and editing their email and display name.

## [0.1.31] - 2026-12-04

### Changed

- Generated hooks include calendars.importCalendarEvents

## [0.1.30] - 2026-12-04

### Changed

- Generated hooks include the new setTrackFavourite track method

## [0.1.29] - 2026-12-04

### Changed

- The generated system hooks follow the permissions capability: the feature catalog and role overrides.

## [0.1.28] - 2026-12-04

### Changed

- useUserManagementSetUserScopes is now useUserManagementSetUserAccess

## [0.1.27] - 2026-12-04

### Changed

- The events view can filter addon events by the kinds the addons declare

## [0.1.26] - 2026-12-03

### Changed

- Generated hooks for the media library watchlist and item details

## [0.1.25] - 2026-12-03

### Added

- Generated hooks for the egress-routes capability

## [0.1.24] - 2026-12-03

### Changed

- editable-array rows can show move-up / move-down buttons (reorderable) and hide Add / Remove (fixedRows)

## [0.1.23] - 2026-12-03

### Changed

- DeviceTable can render a custom name label, set the name column header, drop its border and open sorted by a column; the status dot now shows inside a table cell.

## [0.1.22] - 2026-12-03

### Changed

- Clip, thumbnail and snapshot fetches document the new viewer route tier (comments only).
- DeviceFleetTable and DeviceTable replace DeviceList: device lists are the shared DataTable, with the device name as the link, a bottom sheet on phones and a Role filter; DataTable cells now honour a column's width class
- Device tables: the quick-detail row action is not available on phones, where the row opens the bottom sheet instead; the hand-rolled DeviceList and its swipe tray are gone

## [0.1.21] - 2026-12-02

### Changed

- The export dialog shows a Pairing column with a QR button for devices that pair on their own

## [0.1.20] - 2026-12-02

### Added

- Option selects and selected chips draw an option icon on a light chip so single-colour brand marks stay legible in dark mode.

## [0.1.19] - 2026-12-02

### Changed

- Generated system hooks cover the new address-role and role-endpoint methods.
- DeviceTable: one table for device lists (name link to the device page, Type/Role/Integration filters, selection over filtered rows); the export dialog uses it and shows the bridge pairing setup
- Added the ai-actions hooks for describing an automation or a notification rule and getting a draft to review.

## [0.1.18] - 2026-12-02

### Changed

- Generated media-library capability hooks for the viewer's media app

## [0.1.17] - 2026-12-02

### Changed

- The addon mesh page shows each node's join progress under the join countdown

### Removed

- The per-device mesh card (host/device-mesh widget) and useMeshNetworks are removed with the device-mesh capability.

## [0.1.16] - 2026-12-01

### Added

- Added the shared network page (AddonMeshPage) with an SVG topology map, permit join, scan and node removal for addons that own a radio network

## [0.1.15] - 2026-12-01

### Changed

- The network-link badge shows Thread and Zigbee links with an antenna icon

## [0.1.14] - 2026-12-01

### Changed

- Adds Toast, ToastContainer / useToast / pushToast and Progress, and theme-reference.css so an addon page built outside this repository compiles token utilities against the host theme
- Settings forms mark each section and field (data-settings-section / data-settings-field) so a link can scroll to one

## [0.1.13] - 2026-12-01

### Changed

- Device name nouns (short and long, both languages) are read from the vocab catalog instead of inline pairs
- Device names: a stored stock name (Temperatura, Temperature) stays stock in every UI language, and the short noun follows the active language
- A row's fallback label is read through the vocabulary reader instead of an inline English/Italian pair
- Device card and control labels read hero wire texts through heroTextIn instead of the removed bilingual-pair reader

## [0.1.12] - 2026-12-01

### Changed

- Dates and times keep the browser's region (24-hour clock, day-first) when its language is the page language; decimals in sizes, rates and positions follow the page language.
- Capability and vocabulary texts are read from the framework translation catalogs.

## [0.1.11] - 2026-11-30

### Changed

- Generated hooks include the new error.acknowledgeFault method

## [0.1.10] - 2026-11-30

### Changed

- Device feature icons derive native vs enhanced from the binding's provider, as device bindings no longer carry a kind
- Dates, times and numbers in the admin UI now follow the page language instead of the browser's

## [0.1.9] - 2026-11-30

### Added

- Export the CHIP_ON and CHIP_OFF filter-chip classes

## [0.1.8] - 2026-11-30

### Changed

- Generated hook for the new localNetwork.rotateLocalCa action.
- The list of languages is read from one registry instead of being repeated; no behaviour change.

## [0.1.7] - 2026-11-30

### Changed

- Forms use the width they are given: a section's columns is a maximum (1 to 4 tracks at 480, 880 and 1320 px of container), long fields take the full row, helper text and one-column forms have a readable width, form dialogs are wider (new Dialog width form), and SettingRows lays settings cards out in two columns on wide windows

## [0.1.6] - 2026-11-30

### Changed

- Instance and provider lists also refresh at once on addon, runner, node and instance events

## [0.1.5] - 2026-11-30

### Changed

- A query kept fresh by events can be scoped to one device, given a slow fallback refresh and paused, and fetches nothing while the tab is hidden

## [0.1.4] - 2026-11-29

### Changed

- Source comments now cite the viewer checkout at viewer/ instead of its previous path (no behaviour change)

## [0.1.3] - 2026-11-29

### Changed

- Dropdown content can open above its trigger (side="top")
- Sidebar section accent tokens, a foldable SidebarSectionGroup and useCollapsedSections

## [0.1.2] - 2026-11-29

### Changed

- A setting row can keep its whole value visible (wrapValue); the HomeKit bridge setup code in the export dialog is no longer cut off
- Device cards can carry several swappable scenes with a switcher and a swipe; the heat-pump card shows Overview, Circuits, Hot water and System.
- The fan card's oscillation axes open an arc with two draggable handles, a span readout, symmetric / asymmetric editing and quick spans, snapped to the device's step and never below its minimum span

## [0.1.1] - 2026-11-28

### Changed

- The device-template help link points at dominevo.app
- A composed sensor card (pie for two to six readings, grid for seven or more) draws exactly one layout, gives every reading its own chart colour, runs each reading's animation inside its wedge or tile, and opens a compact untitled chart in the reading's unit
- Network > Device networks lists the mesh networks of a connected Zigbee/Thread gateway: presence of a device-native capability now comes from the device search instead of the empty provider registry

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/ui-library, restarting at version 0.1.0.

## [1.2.517] - 2026-11-27

### Changed

- Device mesh summary widget for a device page and the mesh model shared with the Network page
- Device mesh sections are titled by the network name, with technology and channel badges, and the device widget shows the network
- Ambient monitor is a device role, with its name and label in English and Italian.
- A sensor with seven or more readings (an ambient monitor) is a grid of tiles, one per value, instead of a pie with a +N wedge; air-quality readings (CO2, VOC, PM2.5, PM10, air quality) have their own labels and colours, and a fan that also has temperature or humidity shows them as a readout row under its controls
- A sensor with several readings animates and trends each reading like a single-reading sensor, and clicking a reading opens its history chart under the card
- A Zigbee network in the device mesh view is titled Zigbee network plus the last four characters of its id when it has no name.

## [1.2.516] - 2026-11-27

### Changed

- Add-on settings forms (AddonScopedSettingsForm) keep edits as a draft with a Save / Discard bar instead of writing on every change
- Generated system hooks include the new device-mesh capability

## [1.2.515] - 2026-11-27

### Changed

- The image device's full-view dialog shows a single close button
- A device list row is one line with the main control; the timed run moved out of the row (still in the device page and the phone swipe tray)
- Regenerated system hooks for the new jobs capability

## [1.2.514] - 2026-11-26

### Changed

- Heat pump activity follows the compressor state the gateway reports when it gives one

## [1.2.513] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.512] - 2026-11-26

### Changed

- Generated hooks for the cluster detection defaults plan/apply methods

## [1.2.511] - 2026-11-26

### Changed

- Device picker: a new 'action' noun for picking actions
- Device rows share one bindings fetch per device and one binding/state subscription instead of opening several per row, so long device lists load faster
- The time input offers 'after day or night starts' plus minutes

## [1.2.510] - 2026-11-26

### Changed

- The device extension slot card sends the version it read when saving

## [1.2.509] - 2026-11-26

### Changed

- The Export logs dialog has an Export as ZIP checkbox, and its hint says an empty selection exports the whole system log.

## [1.2.508] - 2026-11-25

### Changed

- Generated hooks for the device manager's adopt mode and adoption records

## [1.2.507] - 2026-11-25

### Changed

- Recorded playback logs why the picture freezes after a seek (keyframes decoded, PLI/NACK, loss, time to first decode)
- A sensor reading without a trend line (motion, contact) now shows only its own history instead of the device's whole history

## [1.2.506] - 2026-11-25

### Changed

- The device card battery corner shows the low/ok state of a binary battery source and its voltage (for example 2.9 V) beside it.
- The battery corner icon turns red when the battery is low and stays muted while only a voltage is known

## [1.2.505] - 2026-11-25

### Changed

- Sensor pie card: each quantity's wedge has its own clearly visible colour and edge (motion is now violet), and tapping a wedge highlights it and shows its chart below the pie instead of a dialog

## [1.2.504] - 2026-11-24

### Changed

- The timed run is one compact control on every card and row of a device that supports it: the one-tap duration is edited next to the start button, and the row no longer squeezes it.
- Device lists no longer trap the page scroll when the parent gives them no height; the formula input shows suggestions only while focused
- A sensor with several readings (motion and light, temperature and humidity…) is one card: a pie with a wedge per reading that breathes when active, with a +N wedge past six; a container card counts its devices online, offline and low on battery.

## [1.2.503] - 2026-11-24

### Changed

- The device list's scroller no longer hands a fast scroll to the page behind a modal, which made the screen flash

## [1.2.502] - 2026-11-24

### Changed

- Plain switches, plugs and fans show the on-for timer on their card

## [1.2.501] - 2026-11-24

### Changed

- A PoE port's device card draws a LAN port whose link lights blink while the port is on.
- Every duration field is now the same hours / minutes / seconds / milliseconds input, including the recording segment length, the event post-buffer and the timed-run box; the stored values do not change.
- A daily window and a time of day are one input everywhere: clock or sunrise / sunset with an offset, a range over midnight, Day / Night and weekdays (TimeWindowInput, TimeSpecInput, the time-window settings field).
- A time-window settings field keeps an invalid draft on screen with its error, the sun offset commits whole minutes on blur, and a stored whole-day window stays named when weekdays are off
- Apps for the viewer shell are declared through the app-source capability and listed, filtered by role, by the apps capability.
- The notification schedule windows and the recording bands edit their time window with the shared time-window input (two clock times and the weekdays); stored schedules and bands are unchanged

## [1.2.500] - 2026-11-24

### Added

- New DurationPartsInput: a length of time typed as hours, minutes and seconds side by side.
- Export MultiSelectDropdown for addon pages

### Changed

- DataTable: a fifth phone column role, sheet — columns with an input leave the phone row and open in a bottom sheet when the row is tapped (sheetOpenLabel keeps the row action reachable)
- Generated device-manager hooks include repairMigrationSecrets.
- Generated hooks follow the rooms-and-tags-as-records capability changes.
- A table row's destructive action (DataTable column render gets table.destructive) now confirms, then shows the row as pending until it settles; useConfirm() takes an optional async action that keeps its dialog open with a spinner and shows a failure inside it; new useDestructiveAction hook
- Device table: a device type with no inline control now leaves its cell empty instead of showing a dash
- DurationInput: hours, minutes, seconds and milliseconds fields over a value stored in ms or s; settings forms render it for a duration field
- Autotrack, scene settings and the home-return delay now save with Save / Discard instead of on blur, delays are entered as hours, minutes and seconds, and a grid cell's source is picked with the device picker
- The scene settings form always shows Save and Discard while edits are pending, and says why a blank name or question cannot be saved.
- A motion-trigger toggle on a device card, row or hero reads 'not read yet' instead of 'off' until the camera has been read; it can still be set.

## [1.2.499] - 2026-11-22

### Changed

- History charts stored in metres switch between km, mi and m by your unit preference; rain in mm is unchanged
- Consumable rows show a distance remaining in km or miles by your unit preference
- Device labels and icons for the vehicle lock, vehicle climate and TV roles
- A vehicle device type label and a car and tv glyph in the fast icon table
- Generated hooks for the new location capability
- Generated hooks for the new vehicle capability
- Device list: on a phone the name column keeps a readable minimum width and the table scrolls sideways instead of crushing it
- Device History: the value axis no longer repeats the unit in every tick label and its column is narrower, so charts span more width
- Energy card: today's day chart now ends at the current time instead of stopping short of it; past days stay full-day
- Device card history: outcomes read Done, Failed or By the device.
- New generated hook for the template instances read (coreBlocks.listTemplateInstances)
- Tables on a phone: DataTable columns declare a required mobile role (primary, keep, detail, hidden) and fold instead of scrolling sideways; device rows stay one line tall with the full name, and their actions (the device's main action first, then Open and Delete) sit behind a swipe, reachable from the keyboard too; new SwipeActions primitive and PageActions composite; the Per page selector keeps its chevron and stays on one line.
- LogStream folds its scope, integration and device columns into a line under the message on a phone
- Generic device lists keep their first column inside a phone screen, and the pager fits one line there
- Phone tables: a detail line wraps instead of clipping, so a control inside it stays reachable; the confirm dialog keeps its exit animation and clears a stale error when reopened

## [1.2.498] - 2026-11-22

### Changed

- Cap link cell for the Customize table, and the energy card reads the linked heat pump with its COP.

## [1.2.497] - 2026-11-22

### Fixed

- Sensor rows show a reading with the precision the device reports

## [1.2.496] - 2026-11-22

### Changed

- Device tables: the name column fills the width the controls leave and ellipsises on the right on a phone (no sideways scroll or left clip), and row state labels, readouts and the timed-run buttons use the row's own text size
- Generated hooks include pipelineOrchestrator.getNodeCapacityVerdict.

## [1.2.495] - 2026-11-21

### Changed

- The upstream-supply popover on a device card is more compact: Turn on, Turn off and Restart are one button group, and a switch that cannot be commanded shows Restart only

## [1.2.494] - 2026-11-21

### Changed

- Every number follows one rule: the precision you set wins, otherwise at most two decimals with trailing zeros trimmed; cards, charts and the energy card honour the device's Precision from Customize

## [1.2.493] - 2026-11-21

### Changed

- Generated hooks for the whole-capability link methods of core-blocks.

## [1.2.492] - 2026-11-21

### Changed

- A History chart titled by its unit follows the shown unit, and a value below 0.001 reads as below it instead of 0
- History charts use the full width of their card, and a power or energy chart follows the device display unit, the unit picker, or scales to kW / kWh / MWh in the thousands on the axis, tooltip and readout

## [1.2.491] - 2026-11-21

### Changed

- Energy card: a grid with no answered power reading shows a dash instead of 0 W, a dead or storage-blind counter leaves the day balance unknown, and today's household is derived when the house day total is missing
- The energy card reads a past day from its energy balance (consumption, autarky, source split), shows imported / exported / produced and the autarky in the centre, draws the nodes and arrows from that day's kWh, and keeps a flat counter at 0 instead of a dash; live arrows now all carry arrowheads and the grid node stays when it reads 0 W

## [1.2.490] - 2026-11-21

### Changed

- The device card footer trend now shows its scale: min and max with the unit, the time span (start to now) and the latest value

## [1.2.489] - 2026-11-21

### Changed

- Export panel: an Alexa link whose proactive updates are paused reads 'Linked — proactive updates paused', and a status that has not answered reads 'Unknown' instead of 'Unlinked'

## [1.2.488] - 2026-11-21

### Changed

- The stream selector in the camera player toolbar shows a single dropdown arrow instead of two.

## [1.2.487] - 2026-11-21

### Changed

- The condition kind picker has icons for the two device-fault rows.
- Cover cards: the closure / opening slider row is now centred under the drawing instead of sitting on the left edge
- Device cards can switch off the History / Actions view their state line opens, per card or for a whole host
- The camera card now renders through the standard device card with a full-width scene: battery, sleep and motion sit in the card frame above the player, nothing is drawn over the video, and History uses the shared state/history view
- The device card lists every active fault of the device (the error capability) in its frame under the name, and a mower in error now says Error in its state pill with the cause in that row

## [1.2.486] - 2026-11-21

### Changed

- Camera card: the Show zones switch only appears when the camera has zones
- Zone editor: StreamPanel and the player overlay registry accept an image-placed layer, drawn inside the picture's own rect instead of the whole 16:9 box

## [1.2.485] - 2026-11-20

### Changed

- Adding a notifier no longer offers a discovered device that is already a target: it is listed as already added, with the target's name, and cannot be picked again.
- A camera's device card opens its history in the card's own bounded History view instead of stretching the page
- StreamPanel can offer a snapshot download and draw detection boxes on the snapshot
- A camera snapshot draws detection boxes and motion inside the image's own rect, so a rotated or 4:3 camera is no longer offset
- StreamPanel: a Show zones switch (off by default, read-only ZonesReadOnlyLayer sharing the zone editor's drawing model) and live-view overlays now follow the video's real picture rect instead of the letterboxed box

## [1.2.484] - 2026-11-20

### Changed

- A Select list that opens above its field now sits right over it instead of floating far above, and a select with a default value no longer offers the empty "— Select —" entry.
- A camera device card: the live view full width with state chips (charge, power source, asleep or awake, last motion) over it and the device history under it

## [1.2.483] - 2026-11-20

### Fixed

- The device list type and integration filters open above the table instead of adding scrollbars, and the list scrolls inside the height it is given

## [1.2.482] - 2026-11-20

### Added

- The recording band editor offers a battery range on battery cameras and warns when a charge level records nothing.

## [1.2.481] - 2026-11-20

### Changed

- Event filter: pick from the catalogued event categories, grouped and labelled, or add a custom pattern (an exact id or prefix.*)

## [1.2.480] - 2026-11-20

### Changed

- The camera grid's per-cell crop canvas is now a shared piece, and its rectangle and grips use the theme's primary colour

## [1.2.479] - 2026-11-20

### Changed

- The battery badge on the device page now opens the power source, charge state, voltage, current, temperature, sleep state and last contact; unknown values are left out.

## [1.2.478] - 2026-11-20

### Changed

- The Energy system card has a day selector with a time-axis power chart, and an enlarged centre circle showing self-sufficiency, self-consumption and the net grid of the selected day
- Energy card: chart lines share their scene node's colour, chart times follow the UI language, a legend explains the flow bands, and past days dim the live scene
- Energy card: the centre circle keeps its size and shows one day figure at a time; tap or Enter cycles self-sufficiency, self-consumption and net grid

## [1.2.477] - 2026-11-19

### Changed

- FormSaveBar: the sticky Save / Discard bar is now a library composite on an opaque surface, so text no longer shows through it

## [1.2.476] - 2026-11-19

### Changed

- Integration switch hooks follow the hub registry (listByAddon, adoptInstanceRows)
- Light and floodlight device cards now show an On motion toggle when the device supports it, shared with the siren card.
- Every device card whose device supports it now shows an On motion icon toggle in the bottom-left corner (the siren's own text toggle is gone); the siren's Sound and Stop buttons are icons with a spinner while a command is in flight.

## [1.2.475] - 2026-11-19

### Changed

- Opening an editor in Build-your-self adds a history entry, so Back returns to the list
- The grouped tile picker can show a search field that filters tiles across sections
- Device rows: the quick-action button now opens the device page (arrow-up-right icon); the web interface link moved into the device detail.

## [1.2.474] - 2026-11-19

### Changed

- DeviceStepMatrix takes an optional stepAction slot drawn under each step's name, beside (not inside) the step header button
- Generated hooks for the stream-broker previewDerivedEncode method.

## [1.2.473] - 2026-11-18

### Changed

- Clicking a device row opens the quick-detail modal when the host provides one; the cog glyph is gone

## [1.2.472] - 2026-11-18

### Added

- Generated hooks for the new pipeline step switch methods.

## [1.2.471] - 2026-11-18

### Changed

- A device's history shows every chart stacked and always visible; the collapsible Single charts group is gone
- Device history charts hold the last known value as a flat line up to now, and an opened history keeps room for the stacked charts
- A UPS device is drawn with a charging-battery icon

## [1.2.470] - 2026-11-18

### Changed

- Hooks for listing identity links and confirming, dismissing or unlinking them.

## [1.2.469] - 2026-11-18

### Changed

- Regenerated hooks for the new device-state-refresh capability.
- The workload card's hero shows a state dot with the uptime, CPU and RAM gauges (a dash when not reported), and only the start, stop and restart actions the device supports; stop asks twice.
- The siren card is one big Sound button that becomes Stop while it sounds, inside a ring counting down the reported time left; duration, plays and sound-on-motion appear only when the siren offers them.

## [1.2.468] - 2026-11-18

### Changed

- Device controls show the state the hub serves: a command's new value now comes from the hub and is the same on every screen, and a refused command is still reported
- Device sliders (brightness, colour temperature, fan speed, volume, position, tilt, target humidity, light level) send one command when released and no longer snap back while dragged
- Feed and Run buttons are disabled while their command is in flight, so a double tap sends one command; the cover and valve levers send one command on release, also when the pointer is let go outside the control.

## [1.2.467] - 2026-11-17

### Changed

- Generated hooks follow the new low-power-sleep and resync capabilities
- The plug card shows a two-step Restart button when its switch can power-cycle the device it feeds (a PoE port).

## [1.2.466] - 2026-11-17

### Changed

- Alarm cards ask for a code when the panel needs one or cannot tell (codeRequired).

## [1.2.465] - 2026-11-17

### Changed

- device-manager.listIdentityCandidates lists devices of different integrations that share hardware identifiers (auto / proposal confidence); read-only, no links yet

## [1.2.464] - 2026-11-17

### Added

- Workload devices get their type and role names and icons
- PoE port devices get their role name and an ethernet-port icon

### Changed

- A workload (VM, container, app, host) has its own device card: state, the actions it supports, its resources and facts, and a link to its host
- The camera grid layout editor is available to the block editor.
- Siren play-choices hook from the regenerated capability hooks
- Generated hooks for switch getOptions and powerCycle.
- The hero power menu offers only the restart when the supply's switch only reports (D1058)
- Generated hooks include deviceManager.setIdentifiers.

## [1.2.463] - 2026-11-16

### Changed

- RecordingTimeline reports its window and takes caller density and extra lanes; new ClipSourceLanes draws one clip lane per source a camera lists.
- RecordingTimeline takes a toolbar slot that joins the date and zoom controls in one bar; clip source lanes are compact rows with the label inline.
- useCapabilityNodePresence also reports the nodes that run a provider (pending and unknown kept distinct from none).
- The tag manager refreshes the notification rules list after a rename or remove
- The archive timeline shows one lane per clip source and joins the date and zoom controls in one bar
- Siren play-choices hook from the regenerated capability hooks

## [1.2.462] - 2026-11-16

### Changed

- Device Interactions show the add-on by name and, for an exporter, who it acted for.
- Regenerated system hooks for the new timed siren capability
- Every log stream now offers Export (pre-filled with its scope, with a choice of log source showing whether it is readable and how far back it reaches), shows the integration and device names with a column picker, and the device picker no longer jumps while it loads
- Log stream name columns are off unless a page opts in through the columns prop; the export dialog shows an error when the log sources cannot be read
- The recording timeline opens on the latest footage, says so when a window is empty, and a range dragged on it can start an export.

## [1.2.461] - 2026-11-16

### Changed

- Device card: History and Remote overlays keep the detail's height (or fill the host's) with a pinned top and one scrolling region; Interactions are grouped by day with one-line rows and no outcome badge; History opens on one block of lanes per unit with a Points selector, single charts collapsed

## [1.2.460] - 2026-11-16

### Changed

- SectionCard gains a fill option so a section can take the full available height and scroll inside

## [1.2.459] - 2026-11-16

### Changed

- Generated hooks include the pipeline-orchestrator health digest query
- Closing a nested dialog (Insert value, Function) returns to the dialog it was opened from instead of closing everything; the device-template field puts its Device value, Function and help buttons above the input on full-width rows.

## [1.2.458] - 2026-11-15

### Changed

- Tags: a shared tag input, chips, a per-list tag filter with a List / By tag view, and a colour-and-icon dialog for a tag
- Tags filter uses the shared table filter bar; the device list keeps its pager in By-tag view

## [1.2.457] - 2026-11-15

### Changed

- Account sign-in field: the form passes its action handler, so Sign in again / Sign out work when editing an existing integration; with no handler the buttons are disabled and say why

## [1.2.456] - 2026-11-15

### Changed

- Template editor: the help tooltip is a collision-aware popover, toolbar buttons align, function parameters offer pickers and inline suggestions, and the Insert a device value columns are resizable and remembered

## [1.2.455] - 2026-11-15

### Changed

- Device History draws one chart per value unless the capability groups them, counters as per-period bars, with a per-chart unit switch
- Energy, weather-station and climate cards now show a 24-hour trend of the device's primary series, and a history chart with an unknown unit shows no unit and no unit switch

## [1.2.454] - 2026-11-15
### Fixed

- Device history charts in one view now share the same left and right gutter, so the crosshair and selected point line up across charts

## [1.2.453] - 2026-11-15

### Changed

- Generated hooks for the new tags capability (list, setStyle, rename, remove) and the device setTags method
- A device template field inserts device values and functions, completes with Ctrl+Space, and previews through the hub.

## [1.2.452] - 2026-11-15

### Changed

- Energy card: the heat pump share is computed against house plus heat pump and stays within 0-100%

## [1.2.451] - 2026-11-15

### Changed

- The device card's consumables chip now carries everything the removed Consumables section showed: a full bin or tank warns, an unknown reading never reads as ok, remaining time, Replaced date, the state in words, Reset, and the empty and loading lines.

## [1.2.450] - 2026-11-15

### Changed

- Device card History: the Runs table no longer scrolls inside the card, each interaction shows its exact time with an inline details button, and a chip row picks which points the history charts show

## [1.2.449] - 2026-11-15

### Added

- Hooks for the node server shell (enabled state and refusal reason).

## [1.2.448] - 2026-11-15

### Fixed

- Typing in the device search on a phone no longer crashes the page with a React error when the filters collapse

## [1.2.447] - 2026-11-14

### Changed

- Climate card gauge: target large in the centre with the current temperature under it, a hollow marker at the room temperature, and the band to the target only while the device reports heating or cooling; the activity label follows the reported action instead of target versus room. The idle state reads "Inattivo" in Italian.
- A device-and-value field can show its value column before a device is picked.
- The weather station card draws the sensors the station reports — cups that spin with the wind, a vane that turns to the direction — and groups the readings into categories.
- Every device card shows a badge when the device reports a fault.

## [1.2.446] - 2026-11-14

### Added

- A weather station has its own device card: temperature beside the sky, and a dash where the station reports nothing.

## [1.2.445] - 2026-11-14

### Changed

- generated hooks for the control cap's new next/previous/first/last methods

## [1.2.444] - 2026-11-14

### Changed

- The device pickers' phone sheet keeps the filter panel above the search box instead of painting over it, and the sheet can be dismissed by dragging its handle down.

## [1.2.443] - 2026-11-14

### Changed

- Device cards: the two side columns are equal (15% each) and take only compact controls, so selectors now sit below the scene; the scene keeps at least 70% of the width and a power-only device toggles by a tap on the drawing (climate, media and energy first)
- Device cards: every card now has the same fixed layout, two equal side columns with only compact controls and values, the drawing filling the middle, and selectors and long text below
- Device cards: the area below the drawing is now a list of configurable rows (selectors, pills, stats, buttons, a slider, text), and Energy groups its thirteen totals into three compact rows
- Device cards: every bottom row is a typed kind (no free node), row captions are translated, and narrow phones no longer cut column readings and stats labels
- Device picker: the selected device is named with its parent like everywhere else, the Integration filter shows which provider each instance belongs to, and the closed field is as tall as a select
- Device picker: an event mode (DeviceEventPicker) picks several events of several devices in one field — device, then its parts and events
- The device picker has an action mode: one field lists the chosen actions and a two-step picker (devices, then the action they share and its args) adds or edits one
- The device picker's event mode yields whole device-fired triggers and its action mode whole command steps, with a By room/type choice for an action's target

## [1.2.442] - 2026-11-14

### Changed

- A siren card stays pending until its switch answers, instead of looking blank or silent.
- The energy card no longer repeats the battery charge as a Charge pill when the scene already shows it.
- Device lists no longer treat a hub parent as a device type. Labels, icons and controls no longer include it.
- A device card reports when it has finished loading, including a fallback.

## [1.2.441] - 2026-11-14

### Changed

- Device rows for control, button, script, automation, update and event types are drawn from the projected row model; the parallel inline controls are removed
- The device picker names a device's provider by its addon alone, without the integration instance
- The media card's mute key is momentary when the player cannot read the mute back, and no longer writes 'muted'
- The energy-system card shows its totals of today as value pills, and imported, exported and heat pump totals name kWh
- A container's child reads as a part (its primary child as primary); only a hub, NVR or gateway child is adopted. Energy rows show solar and storage as separate pills.
- The energy-system card shows today's balance, self-sufficiency, battery autonomy and the heat pump's share of the house load.
- The media card treats mute as a reading only when the player says it reads mute back

## [1.2.440] - 2026-11-13

### Changed

- The update card names the install step in your language on one line instead of the provider's raw code
- A simple sensor (one reading, nothing to set) is drawn in the shared device card: its value once with the quantity icon, the backdrop behind it, and the state corner that opens the history.

### Fixed

- An event source card names which button fired, and lists each button's events when several share a name.

## [1.2.439] - 2026-11-13

### Added

- The admin client can run Toggle on a switch.

### Changed

- The device picker shows each device's parent, keeps the filter rail visible on desktop, opens wider, and no longer re-orders or scrolls the list when you select a device
- A full-height form dialog now has a fixed height on desktop, so only its columns scroll while the title and buttons stay put
- The device picker panel can fill a dialog column and label an action requirement.
- The pager under a table names previous and next with a tooltip.
- Device cards for locks, alarm panels, humidifiers, valves, sirens, pet feeders and fountains, and weather stations: two-step unlock and siren, alarm codes typed on a pad and sent only with the command, a lock that refuses to close beside an open door.
- Device cards for buttons, updates, scripts, automations, controls (number, choice, text, date), event sources, images, notifiers and gateways, drawn from what each device declares

### Fixed

- A device card restores a fountain's pump cycle and water volume, a feeder's own battery, a valve position only when the device is positionable, weather in the chosen units, Open door on an unlocked lock, and an unknown pump or siren that is not drawn as off.

## [1.2.438] - 2026-11-13

### Changed

- Instance pickers list a Google account wherever a mail sender is asked for.
- A link picker names each instance with its status (Signed in, Not signed in), so a sender that is not ready says so before it is picked
- Energy system devices show the energy-flow card on their page and solar power and storage charge in the device list

## [1.2.437] - 2026-11-13

### Added

- A device card's History view opens on the recorded values, and a section switch shows who changed them when the device can record actuations

### Changed

- Device hooks regenerated for the capability vocabulary now declared on each capability (no behaviour change)

## [1.2.436] - 2026-11-13

### Changed

- Device cards and controls show an empty — for a value not yet reported, drop the Online chip and the Online tooltip on a device row's status dot (offline still shows), and lists in a select or dropdown scroll without the panel jumping back

## [1.2.435] - 2026-11-13

### Changed

- A switch with the role switch-light gets the light card (bulb and glow, no slider) and a bulb icon
- A device card no longer shows a duration since 1970 when the change time is only a seed — including the offline line and a running cycle — and a temperature slider follows the display unit, storing the nearest step of the device's own unit.
- A heat-only thermostat in auto above its target shows idle on the device card, never COOLING; cooling is derived only for a device that offers a cooling mode
- A sensor with no reading shows its normal card with an empty value (—) and its unit instead of Awaiting state…
- A climate device that reports no modes keeps showing cooling in auto above its target; only a device whose reported modes cannot cool reads idle

## [1.2.434] - 2026-11-12

### Changed

- Device card: a bare frame (no border, surface or top line) for hosts that draw their own header, such as the viewer's device sheet
- A heat pump is drawn as the shared device card: outdoor, flow and return temperatures, compressor, thermal/electrical power and COP, a picker per circuit, and every system mode it declares (silent, away, additional heater, holiday).
- A water heater's hero is now the shared device card: the target stepped within the device's range, the tank filled to the water temperature, power through its off mode, mode and away.
- An energy system has its own device card: solar, grid, battery, home and heat pump as branches of one bus, dots running in or out at the speed of each power, and today's totals. Drawn from fixtures only until a provider exposes one energy-system device (#513).

## [1.2.433] - 2026-11-12

### Changed

- Generated hooks include deviceExport.setExposedName.
- A simple sensor's card shows its reading once, big, over a scene that says what it means; sensor and control rows draw the same model, follow your display units (°F, kW, precision), send a typed value in the device's own unit, and a device list reads its row values in one request
- The device value picker can open straight on its two columns, and its grouped value list is available on its own
- The condition kind picker picks the first row again when Enter is pressed on an empty search while adding a row

## [1.2.432] - 2026-11-12

### Changed

- An offline device card says Offline once, in its top line, instead of repeating it under the controls
- A dialog that contains a search field focuses it when it opens.
- Device list rows show a sensor reading published only on numeric-sensor, including whole numbers.

## [1.2.431] - 2026-11-12

### Changed

- The device card of a container (and any card in a narrow column) stacks its controls under the drawing instead of cutting them off
- System hooks include the ir-transmitter learn method

## [1.2.430] - 2026-11-12

### Changed

- A media player card with a known volume and an absolute set shows a slider; an unknown level, or volume up and down only, keeps the minus and plus buttons

## [1.2.429] - 2026-11-12

### Changed

- Washer, dryer, dishwasher, media player, robot vacuum and lawn mower now use the new device card, with only the controls each device declares
- A dishwasher keeps its power control, a vacuum its stop, and a media player its shuffle and repeat, each only when the device declares it

### Fixed

- A dishwasher card shows the program's name, and keeps a long name inside the card

## [1.2.428] - 2026-11-12

### Changed

- Condition picker: an icon for the 'device fires' row

## [1.2.427] - 2026-11-12

### Changed

- The recording band sensors, the Customize source column and every schema device field pick through the device search: compatible devices only, the host's room suggested, a failed search says so
- The recording band sensors, the Customize source column and every schema device field pick through the device search: compatible devices only, the host's room suggested, a failed search says so. A recording band now offers only sensors carrying a cap the recorder listens to (contact, motion…): a bare sensor-typed device without one is no longer listed, since it could never start a recording
- The device card now draws covers (per role), lights, fans (with oscillation axes and presets) and switch heaters, all powered through switch

## [1.2.426] - 2026-11-11

### Changed

- Device cards and rows read the role: a switch with the heater role gets the timed run and heater card, a switch with the fan role is drawn as a fan; the thermostat and heater types are gone (climate roles label each climate device).
- The device card reads a climate device's kind and a heater from the device role, so a heater switch gets the plug card with its timed run and every climate role gets its own illustration.
- Generated hook for fan-control setOscillationAxis.

## [1.2.425] - 2026-11-11

### Added

- The automation row picker offers a 'Time is' condition with its own icon.
- Condition picker: the "Started by" condition has its icon

### Changed

- The device hero card can leave out its own name when the page around it already shows it
- The device hero card and the plug and climate device card can leave out their own name when the page around them already shows it

## [1.2.424] - 2026-11-11

### Changed

- A discovered select can be a multi-select (discoverOptions.multiple): the found candidates are ticked, never typed.
- Device card: one shared card (shell, parts, scenes) draws plugs and climate devices; the old switch and thermostat heroes are removed and the list tile is now DeviceSummaryCard
- Climate card: a heat/cool band is set with two handles on the dial, a radiator valve shows its opening (also when the device only reports a valve), side swing has its own toggle, unknown reachability is no longer shown as online, and a failed command says why on the card
- Every climate card role has its ambient scene: a warm or cool wash, the floor serpentine, the radiator and the heater drawn at the bottom, slower motion in standby

## [1.2.423] - 2026-11-11

### Changed

- New ConditionKindPicker: a searchable modal that lists the automation row kinds by category, with icon, description, example and event/state badge.

## [1.2.422] - 2026-11-11

### Changed

- Removed the unused DiscoveryPanel composite (adoption goes through the integration adoption modal).

## [1.2.421] - 2026-11-11

### Changed

- NodePicker and node-select fields can require a capability: a node the registry answered has no provider is listed disabled with the reason

## [1.2.420] - 2026-11-11

### Changed

- The device hero card (HeroModelCard, ModelHero) is now a library component with host-supplied labels, and the idle backdrop no longer runs behind a scene's command controls
- Every dropdown (Select) now opens a Dominevo list with the same keyboard and screen-reader behaviour as the browser's, above any dialog it sits in, instead of the browser's own popup

## [1.2.419] - 2026-11-10

### Added

- Device pickers in schema forms (device-select / device-multiselect) are now the new DeviceValuePicker: compatible devices only with live readings, text search, filters and a second level for devices with several values

### Changed

- Generated system hooks include the new deviceManager.search query
- Generated hooks for the cluster-update capability
- An illustrated hero (washer, dryer, fountain…) no longer shows a second animated drum or ring poking out beside its illustration.
- Device rows and the container hero follow the child a container declares as its primary
- Device names and room suggestions follow the child a container declares as its primary
- The device hero card gains a utility section (history, consumables, power source) and puts the on/off and the cover, valve, lock, vacuum and media commands in the scene itself

## [1.2.418] - 2026-11-10

### Added

- The device-template field takes the device the text is written for: inserting that device's value writes the copyable camera alias, and the check and preview run against it.

## [1.2.417] - 2026-11-10

### Changed

- DeviceTemplateField asks the hub about every {{ … }} except {{ vars.x }}, as an action run does; heldSlots="placeholders" also holds a bare {{name}} for notification texts
- Pet feeder: while a feed runs, Cancel replaces Feed on the device row and in the feeder card.

## [1.2.416] - 2026-11-10

### Changed

- New DeviceTemplateField: a text field whose device references show as chips, with an insert-value picker that offers only the fields that fit and a hub check under the field; ExpressionInput moves here from the admin UI

## [1.2.415] - 2026-11-10

### Changed

- Notification sequence hooks removed (the notification centre runs Actions)

## [1.2.414] - 2026-11-09

### Changed

- A heat pump keeps its own name and is the suggested device; a climate circuit is not treated as its primary child

## [1.2.413] - 2026-11-09

### Added

- Device-manager hooks for rendering and checking device templates
- The device list shows Run or Stop for a timed run, and the time left while one is armed.

## [1.2.412] - 2026-11-09

### Changed

- New HeroScene, HeroCardA and DeviceRow components draw the layout-A device hero and the shared device row with one animated scene per device type
- Hero card layout A: one-line title row, full-width illustrated scene with animated washer, dryer, dishwasher, fountain and feeder art, label/value/action rows with progress bar and segmented controls
- TrpcClientProvider and useTrpcClient: history and device hooks read the tRPC client without a System, so a module can mount in a WebView
- Hero scene: side tiles no longer truncate, the caption splits state from detail, and the centre can follow the scene tone
- Hero scene: tiles never wrap, raised tile and row backing, larger muted fan blades
- Device hero scenes: drawn art for vacuum, mower, TV, speaker, light, blinds, lock, alarm, siren, contact, presence, weather, plug, button, update, control, events, gateway and script devices
- A heat pump device shows a compressor scene

## [1.2.411] - 2026-11-09

### Changed

- A generated integrations.delete hook is available again.

### Removed

- useAddonSettingsGetIntegrationFormSchema is removed; use useIntegrationInstancesInstanceFormSchema

## [1.2.410] - 2026-11-09

### Changed

- The account sign-in field no longer polls a claim action; it shows a paste hint under the sign-in button.

## [1.2.409] - 2026-11-08

### Changed

- Regenerated hooks: integrations.create removed, createInstance takes an addon-only seed field

## [1.2.408] - 2026-11-08

### Changed

- DataTable cells use tighter padding on a phone so a four-column table fits a 390px screen.

## [1.2.407] - 2026-11-08

### Changed

- Generated system hooks gain the heroLayout row-models read

## [1.2.406] - 2026-11-08

### Changed

- The Remote button shows a remote-control icon.

## [1.2.405] - 2026-11-08

### Changed

- Generated hooks include the new hero-layout capability (no visible change yet)
- Regenerated device-state hooks include the device-transitions capability

## [1.2.404] - 2026-11-08

### Changed

- A field's condition can now depend on a field in another section and resolves that field's default when it has no value yet.
- A settings form no longer draws the bare header of a section whose fields are all hidden by their condition.

## [1.2.403] - 2026-11-08

### Changed

- The media player card no longer shows an 'assumed' label.

## [1.2.402] - 2026-11-08

### Changed

- Timed run: while running, Stop · time left · Restart replace the start button.

## [1.2.401] - 2026-11-08

### Changed

- The generated addon-settings hooks for the deleted global and integration settings calls are removed.
- Generated hooks for the device alias setter

## [1.2.400] - 2026-11-07

### Changed

- The heater row's quick-run button shows the device's configured duration

## [1.2.399] - 2026-11-07

### Changed

- The scoped settings form no longer shows the previous target's values after its node, scope or addon changes: it starts empty and says "not available" when the new target answers nothing
- AddonScopedSettingsForm takes an optional unavailableText shown when the addon answers nothing.

## [1.2.398] - 2026-11-07

### Changed

- The device-to-value picker now reaches the editable fields of an existing source in the change dialog even when the device resolves after the dialog opens
- The device-to-value picker shows a chosen source as one compact card at every width (source row with Change, editable transform, proposal, preview); on a phone, picking is one device list that opens the fitting values inline; DevicePicker gains renderExpanded

## [1.2.397] - 2026-11-07

### Changed

- Terminals are now instances on the Terminal page: the list is kept as records, migrated in place with the same ids and cameras

## [1.2.396] - 2026-11-07

### Changed

- Generated hooks for the new scoped addon settings calls.
- System settings forms read and write one capability's scope: AddonScopedSettingsForm replaces AddonGlobalSettingsForm

## [1.2.395] - 2026-11-07

### Changed

- Target pickers and the device export panel read notification targets from the instances of notification-output; useInstancesOfCap is exported
- useInstancesOfCap and LinkableInstance are exported, and a linkable instance carries its switch and form values.
- The mesh connection-test hook is removed with the capability method
- The generated storage hooks drop the retired location write and test calls
- The generated system hooks drop the removed oidc-connections capability

## [1.2.394] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.393] - 2026-11-06

### Changed

- Removed the generated useMqttBrokerTestConnection hook.
- Regenerated cap vocabulary without the connection-test capability
- One device-to-value picker (DeviceValueField) lists only devices and values that fit, in three steps on a phone, with a token-chip adapter
- DeviceValueField opens the preview step on a phone only once there is a value to preview
- The device value picker waits for the device state before judging which values fit, and shows loading or failed instead of no value

## [1.2.392] - 2026-11-06

### Changed

- Pet fountain card: the Water drunk grid and the Clear daily count button are removed
- The instance picker slot receives disabled and required, so an optional link keeps an empty choice
- Removed the broker-select field type; every broker link is now an instance-select field on the one link primitive
- Device control cards roll a slider or switch back when the device refuses the change, and keep the new value while a slow device is still answering
- The media-player card shows title, artist and album, artwork, source and a progress bar whenever the device reports them, plus shuffle and repeat it can only read
- A refused device command now shows the reason and puts the control back; an unanswered command stops pinning its value after 30 seconds

## [1.2.391] - 2026-11-06

### Changed

- Dialogs can fill the whole page with width="full".

## [1.2.390] - 2026-11-06

### Changed

- The instance picker shows the field's own wording for its empty choice (noneLabel)
- The plain instance select is exported (InstancePlainSelect) for hosts that mount their own instance picker

## [1.2.389] - 2026-11-06

### Changed

- Settings forms draw an instance picker for fields that link to an instance of any function (instance-select)

## [1.2.388] - 2026-11-06

### Changed

- Broker pickers now list brokers from the one instance model
- Generated broker hooks follow the bus-only broker capability
- Broker pickers offer only brokers that are on, configured and working, and keep the chosen one visible with its state.
- Generated capability hooks include pipelineAnalytics.getMediaLocationCensus

## [1.2.387] - 2026-11-05

### Changed
- Choosing a primary child on a container whose children carry a source id (ESPHome) now sticks: the picked child is shown and used. Every dropdown in the library is now the shared Select.
- A confirmed device delete now shows the row as Removing… with its actions disabled until the hub has finished, then drops it; a failure restores the row with the error

## [1.2.386] - 2026-11-05

### Changed

- PageShell exposes PageHeaderActions so a page body can place its Add button in the page header

## [1.2.385] - 2026-11-05

### Removed

- The generated client no longer offers the retired per-integration settings methods

## [1.2.384] - 2026-11-05

### Changed

- Device History tab lists an appliance's runs (start, end, duration, energy, peak and average power, outcome) and shades each run on the power chart

## [1.2.383] - 2026-11-04

### Changed

- The single-instance device-export panel is exported, and the export setup block can be narrowed to one instance.

## [1.2.382] - 2026-11-04

### Changed

- The generated hooks include the hub operation that clears an integration's legacy settings

## [1.2.381] - 2026-11-04

### Changed

- The device export panel shows each export instance on its own (one section per Home Assistant broker), writes to the instance you act on, and reads a disabled instance as disabled

## [1.2.380] - 2026-11-04

### Changed

- The export panel names the export instance in every expose and unexpose call

## [1.2.379] - 2026-11-03

### Changed

- LogStream can offer an Origin filter (all / viewer app)
- Select keeps its themed background and text colour whatever a caller passes, and native option lists follow the theme, so dropdown options are readable in dark mode

## [1.2.378] - 2026-11-03

### Changed

- Generated hooks for the new running-threshold proposal method

## [1.2.377] - 2026-11-03

### Changed

- Media-player hero card rewritten: power, running state, power-meter watts and every declared control, unknown shown as unknown; artwork with cross-fade; a declared volume or mute always shows (unknown level) instead of hiding
- A wireless link badge with no signal reading shows no percentage (it showed NaN%)
- Media-player hero: a status with no state draws an unknown orb and unknown running, never on or Not running
- A Power line under every device's hero card shows watts and energy; heater and appliance cards no longer draw watts themselves
- The media-player hero no longer draws its own running line and watts; the device page's running line and Power line show them

## [1.2.376] - 2026-11-03

### Changed

- Generated hooks include the media-player power and step methods
- Media-player hero shows only what the device reports: no fake 0% volume, no empty now-playing, and an assumed state is marked as assumed
- A closed mobile drawer or bottom sheet mounts nothing, so no off-screen layer blurs the top bar on iPhone; the app shell top bar is opaque

## [1.2.375] - 2026-11-02

### Changed

- Regenerated capability hooks for the new board-key-source capability.
- The pet fountain panel shows the pump cycle section only when the device has the pump-cycle capability

## [1.2.374] - 2026-11-02

### Changed

- A select that discovers its options can be an optional picker ('Default' choice, 'missing' label for a gone value); the device export table's Type filter is searchable like Role and Integration.
- A searchable select no longer throws after it closes on a page that was just left.

## [1.2.373] - 2026-11-02

### Changed

- Device export table: selectors on the left with the search on the right, searchable Role and Integration filters showing display names, a bulk bar with select all / none, and a multi export that now lands every selected device

## [1.2.372] - 2026-11-02

### Changed

- Typed hooks for the integration-instances capability

## [1.2.371] - 2026-11-02

### Changed

- New useSystemDebugWatch hook.

## [1.2.370] - 2026-11-02

### Changed

- Exports uiLibraryVersion so the admin UI can tell which library a page was built against.
- A registered keyboard shortcut can carry a label, and useRegisteredHotkeys lists the shortcuts currently registered.

## [1.2.369] - 2026-11-01

### Changed

- Generated hooks for the fan presets capability.
- A heater has its own card with a heat glow, and a heater or pet fountain shows a run-for-N timer with a countdown.

## [1.2.368] - 2026-11-01

### Changed

- Mobile drawer: the closed drawer no longer leaves a full-screen backdrop layer over the top bar (it blurred and dimmed the header on an installed iPhone app).
- Removed the generated hooks for the workspace-install methods of the addons capability.
- Washers and dryers get an appliance card (running state, dwell, live power); the pet fountain shows a ripple while the pump runs

## [1.2.367] - 2026-11-01

### Changed

- Generated hooks include userManagement.getAdminBootstrapStatus

## [1.2.366] - 2026-11-01

### Changed

- The mobile navigation drawer no longer blurs the screen behind it, so the status bar stays sharp while it is open

## [1.2.365] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.364] - 2026-10-31

### Added

- A device can be powered by a smart switch linked in Customize, with manual power on, power off and force restart (switch off, wait, switch on).

## [1.2.363] - 2026-10-31

### Changed

- Generated system hooks no longer survive in every addon page bundle when unused, so a new hook stops changing every page addon's built output
- TimelineSlider: a 24 h track with draggable, keyboard-movable markers and hold bands
- Added Textarea, Slider, Radio and FileInput primitives and a Button 'unstyled' variant, so pages stop using the browser's form controls
- Select accepts option children and a wrapperClassName, for grouped, computed or inline selects

## [1.2.362] - 2026-10-31

### Changed

- An integration instance can have its own settings form: a Reolink NVR / Home Hub shows its connection only, the default integration keeps the full form

## [1.2.361] - 2026-10-31

### Changed

- The lock hero card shows the door-open state.
- The lock card shows the linked door contact (open, closed or unknown) with its name, and Lock is disabled with a reason while the door is open

## [1.2.360] - 2026-10-31

### Changed

- A notification target's discovered device list (Home Assistant notify service, Echo) is now a searchable picker instead of a native select
- Generated hooks for the schedulers capability

## [1.2.359] - 2026-10-31

### Changed

- Pickers, dropdown menus and popovers now open on top of a modal dialog instead of behind it

## [1.2.358] - 2026-10-30

### Changed

- Notification targets pick a broker and list their options inside the add/edit form; the page-wide Find devices dialog is gone

## [1.2.357] - 2026-10-30

### Added

- Generated hooks for the new network scan and saved scan subnets calls

### Changed

- DevicePicker: fillHeight stretches the list to its container and scrolls the rows inside
- Dialog text now wraps when a dialog is opened from a table row action instead of scrolling sideways
- Collapsible section headers (settings sections, groups, device-picker groups, response log) use a larger chevron and are real buttons with keyboard support
- DialogContent accepts the native dialog attributes such as onCancel, so a caller can refuse Escape while work is in flight
- Renaming a node updates its name on the Cluster page immediately instead of after a reload

## [1.2.356] - 2026-10-30

### Changed

- Gateway device type has its own icon and label
- Generated hooks follow the broker sign-in methods field

## [1.2.355] - 2026-10-30

### Changed

- New QuantityValueInput: a number field with a unit picker for a physical quantity, showing a stored number in the unit it was picked in

## [1.2.354] - 2026-10-29

### Changed

- Generated hooks for the remote-layout-components capability

## [1.2.353] - 2026-10-29

### Changed

- The pet feeder card shows the food in the bowl with its unit (grams, or ounces with imperial units) instead of a bare number.

## [1.2.352] - 2026-10-29

### Changed

- Generated server-management hooks include installDesktopUpdate.

## [1.2.351] - 2026-10-29

### Added

- Generated hooks for the node launch overrides

## [1.2.350] - 2026-10-29

### Added

- The device export table also lists actions and notification targets, for the exporters that support them, with the same Expose toggle and type filter.
- Pages with a fixed-height body (Build-your-self Automations, Actions and Code tabs, OSD Manager) now scroll when their content is taller than the screen
- A pet fountain hero card with tank gauge, drinking totals and pump controls; the feeder shows the bowl in grams

### Changed

- server-management hooks gain the launch override methods (generated)

## [1.2.349] - 2026-10-29

### Changed

- Live detection boxes ignore out-of-order frames and fade by frame age
- Live detection boxes come straight from the detector; faces, plates and names attach as they arrive

## [1.2.348] - 2026-10-29

### Added

- Generated hooks for the new ir-transmitter and remote capabilities
- Generated system hooks for the template and remote capabilities
- Pet feeder: the manual-feed portion stepper responds instantly, repeats and speeds up while held, and starts from the last manual feed
- A device listed inside its container's own list no longer repeats the container's name; the prefix is also stripped after a hyphen or a colon.
- Readings follow the signed-in user's unit preferences (temperature in °C or °F, other quantities metric or imperial), read once from the account preference admin.units; the default stays metric and °C

## [1.2.347] - 2026-10-29

### Changed

- ItemFormDialog accepts fill, so a child can take the dialog's remaining height and scroll inside it

## [1.2.346] - 2026-10-28

### Changed

- A pet feeder shows whether it runs on mains or on its battery

## [1.2.345] - 2026-10-28

### Changed

- The device selector shows which addon and integration provides each device
- The climate control keeps the set temperature steady when it gains decimals, and the preset menu has no inner border
- Scrolling inside a dialog stays inside the dialog and no longer reaches the page behind it
- ⌘F / Ctrl+F jumps to the page's search field instead of the browser's find (new useHotkey / HotkeyProvider registry)

## [1.2.344] - 2026-10-28

### Changed

- The breadcrumb usage example links to the new per-addon integration URL

## [1.2.343] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [1.2.342] - 2026-10-28

### Changed

- Option lists can group options under headings, and a dropdown can be opened and closed from outside

## [1.2.341] - 2026-10-28

### Changed

- Account sign-in fields follow the vendor-login path of the hub login proxy

## [1.2.340] - 2026-10-27

### Changed

- The account sign-in form waits for the hub to finish the sign-in on its own and keeps the paste box as a fallback.

## [1.2.339] - 2026-10-27

### Added

- Generated hooks for the new Actions surface

## [1.2.338] - 2026-10-27

### Fixed

- The pet feeder panel shows the bowl amount and hides Mark refilled where the model cannot do it

## [1.2.337] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

### Fixed

- The pet feeder panel no longer draws the desiccant readout

## [1.2.336] - 2026-10-27

### Added

- Dominevo UI Library (@dominevo/ui-library).
