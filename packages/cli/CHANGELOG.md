# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.141] - 2027-01-02

### Added

- The API catalogue lists the notification row actions (silence a row's device, take a device out of a rule)
- The automation questionnaire accepts "off after the source ends" on a turn-on step and says it in the summary

## [0.1.140] - 2027-01-01

### Added

- The API catalogue lists the YouTube and link-saving methods

## [0.1.139] - 2027-01-01

### Changed

- The API catalogue lists the smaller pictures of Media and the two methods of an app's settings page.

## [0.1.137] - 2027-01-01

### Changed

- live_protocol_test says where the sound travelled and what each place brought

## [0.1.136] - 2027-01-01

### Changed

- The api catalogue knows the offline methods of Media

## [0.1.135] - 2027-01-01

### Changed

- The list of hub methods includes the two that list and set the cover of a season

## [0.1.134] - 2027-01-01

### Changed

- New support MCP tools: live_protocol_check, live_protocol_sessions and live_protocol_test (administrators, with confirmation).

## [0.1.133] - 2027-01-01

### Changed

- The API catalogue lists the methods that give a film or a series another folder

## [0.1.132] - 2027-01-01

### Changed

- The API catalogue knows how a person's subtitles look

## [0.1.131] - 2027-01-01

### Changed

- Author keys of native apps: an administrator can list, accept and forget them

## [0.1.130] - 2027-01-01

### Changed

- The call catalogue knows the Media methods for the files of a title, its bin and its history

## [0.1.129] - 2026-12-31

### Changed

- The API catalogue lists the new media stream fields

## [0.1.128] - 2026-12-31

### Changed

- The API catalogue lists the automation host's new health question, answered to core-blocks alone.
- The API catalogue describes doorbellCall.getMine and setMine

## [0.1.127] - 2026-12-31

### Changed

- Discarded tracks: the threshold report and the labelling queue are served by the hub, replacing the label census.

## [0.1.126] - 2026-12-31

### Added

- The API catalogue knows the three methods that correct a wrong film or series match.

### Changed

- Two new assistant tools for administrators: switch a node's inference devices and detection role, and switch a camera's functions, each with a preview before anything changes
- A confirmation of an assistant's change or draft works only for the login and the hub that saw its preview
- Switching detection and camera functions is refused when the previewed state changed, warns first when the privacy mask comes off, and says when a write was not confirmed
- The privacy mask warning names only what will get the picture, and error messages from the hub are shown with credentials redacted
- Detection is not left without a detecting device unless that is asked for by name, also for a node whose devices are not usable at the moment

## [0.1.125] - 2026-12-31

### Changed

- The API catalogue marks four administration calls as administrators' only

## [0.1.124] - 2026-12-30

### Changed

- The API catalogue lists the call pass of a doorbell call and the calls-only registration of a phone

## [0.1.123] - 2026-12-30

### Changed

- The API catalogue lists the live protocol of a phone.

## [0.1.122] - 2026-12-30

### Changed

- The API catalogue lists the two artifact methods for a file that is still being made (artifacts.reserve, artifacts.giveUp)

## [0.1.121] - 2026-12-30

### Changed

- The API catalogue says that a clip stream can be asked for from a position

## [0.1.120] - 2026-12-30

### Changed

- The API catalogue says that a change of form needs the stamp of its preview

## [0.1.119] - 2026-12-30

### Changed

- The method catalogue describes the way back of a device to a container, with what moves, what stays and what could not be read

## [0.1.118] - 2026-12-30

### Changed

- The API catalogue says that a camera's talk session belongs to one talker at a time

## [0.1.117] - 2026-12-29

### Changed

- The API catalogue knows the new commands and fields for the space AI models may use on a node.

## [0.1.116] - 2026-12-29

### Changed

- The API catalogue has the methods of people's own AI accounts

## [0.1.115] - 2026-12-29

### Changed

- The bundled API list has ai-engines and ai-engine-runtime in place of the engine methods of llm

## [0.1.114] - 2026-12-29

### Changed

- The assistant writes "Turn on" with an optional time after which the device is turned off, instead of two "Run for" actions.
- The assistant's rule update keeps the conditions and the schedule the rule already had (a schedule goes only when `clear` names it), and can set or clear what the opened notification shows first

## [0.1.113] - 2026-12-29

### Changed

- The API catalogue says that an automation can hold a device on until an area of a camera is empty
- The API catalogue has the paused links in the run state of an automation (coreBlocks.reportAutomationRun, coreBlocks.getAutomationRunState)

## [0.1.112] - 2026-12-28

### Changed

- API catalogue updated for the AI models page
- Saving an automation from the assistant tools shows a warning when a code step seems to use a name it can no longer reach

## [0.1.111] - 2026-12-28

### Changed

- API catalogue updated for the AI abilities, choices and quotas

## [0.1.110] - 2026-12-28

### Changed

- The API catalogue has the read of the widgets a dashboard may place (addonWidgets.getDashboardCatalog)
- The history of notifications also lists the members of a notifier group that were left out because their person stopped the camera

## [0.1.109] - 2026-12-28

### Changed

- The API catalogue says that the assistant's camera question also answers how a place looks now

## [0.1.108] - 2026-12-28

### Changed

- The API catalogue says that the assistant's camera question can show all the cameras

## [0.1.107] - 2026-12-28

### Changed

- The API catalogue lists the camera picture question of the Chat

## [0.1.106] - 2026-12-28

### Changed

- The API catalogue knows the methods of services and the condition on a service value
- The API catalogue lists the methods that name a lock's users.

## [0.1.105] - 2026-12-27

### Changed

- The API catalogue lists the movie collection methods of the media library.

## [0.1.104] - 2026-12-27

### Added

- dominevo develop icon-kit, check-icon, preview-icons and install-icon: design an app or addon icon from the terminal

### Changed

- The API catalogue describes the dates of a followed movie as they are now: the home release and, apart, the day in cinemas

## [0.1.103] - 2026-12-27

### Added

- The API catalogue has homeChange: an assistant proposes a change of the home and a person confirms it.

### Changed

- The API catalogue knows the alarm's lock intervals and the locks that did not lock

## [0.1.102] - 2026-12-27

### Changed

- The API catalogue lists the field a notification uses to ask whether the count of a zone was right
- The API catalogue knows how long a notification or a rule is kept in front on a phone

## [0.1.101] - 2026-12-27

### Added

- The API catalogue lists the ws-live kind of viewer.

## [0.1.100] - 2026-12-27

### Changed

- The command line and the MCP know the questions about the home and the Chat app's permission to send home data online

## [0.1.99] - 2026-12-27

### Added

- The API catalogue lists the new widget reads (planning#1667)

## [0.1.98] - 2026-12-27

### Changed

- The API catalogue lists the weather forecast methods.
- The API catalogue knows the services: what add-ons know beyond the devices

## [0.1.97] - 2026-12-26

### Changed

- The API catalogue knows the undrawn field of a notification attachment

## [0.1.96] - 2026-12-26

### Changed

- The API catalogue knows the figures and steps blocks of a notification
- The list of notification rules shows an energy summary as a rule of an app
- The API catalogue lists who asked for an export and which camera took a gallery cover.

## [0.1.95] - 2026-12-26

### Changed

- The API catalogue knows how to restore a dismissed device found on the network and how to list the found devices of one integration.

## [0.1.94] - 2026-12-26

### Changed

- The built-in list of hub methods knows the state of the default AI models

## [0.1.93] - 2026-12-26

### Changed

- The API catalogue lists the methods of a person's own notifiers and notification groups

## [0.1.92] - 2026-12-26

### Changed

- The API catalogue knows the list a notification carries to a notifier

## [0.1.91] - 2026-12-26

### Changed

- The API catalogue marks deviceHistory.listSeries and query as readable by a person for the devices they were granted
- The API catalogue no longer lists the user-management methods that are internal to the hub's sign-in

## [0.1.90] - 2026-12-26

### Changed

- The API catalogue has the alarm mode of a notification button (#1550)
- `dominevo api` lists today's minimum and maximum in the answer of a widget's values

## [0.1.89] - 2026-12-26

### Changed

- The API catalogue describes the blocks a notification can carry
- The method catalogue has the methods that open, keep and close a film's stream
- The API catalogue knows the `alarm` zone rule stage.

## [0.1.88] - 2026-12-25

### Changed

- `dominevo api` lists the new call that judges a dashboard widget's visibility conditions
- `dominevo api` lists the new call that names the people of a dashboard
- The API catalogue lists the method that works out the automatic widgets of a dashboard

## [0.1.87] - 2026-12-25

### Changed

- The method catalogue has the device ownership report and repair, and the list of every registered integration

## [0.1.86] - 2026-12-25

### Added

- The API catalogue lists the notification-audience capability.

### Changed

- The API catalogue lists the search for TVs on the network

## [0.1.85] - 2026-12-25

### Changed

- The camera tools let the hub choose the integration instead of refusing when a provider has several
- Adding a camera on a hub older than the tool says to update the hub instead of a technical error

## [0.1.84] - 2026-12-25

### Changed

- The API catalogue lists the alarm marker a notification button can carry
- The API catalogue knows the Net tools calls for file info, reading a part of a file and saving a text
- The MCP tool descriptions no longer carry internal wording, and the tool that lists the notification rules no longer names a removed rule kind
- The pairing, Coral and calibration answers of the MCP tools no longer carry internal decision numbers
- The API catalogue knows the new fields of a personal device report

## [0.1.83] - 2026-12-25

### Changed

- API catalogue: the media library's absent episodes, watched state and shelf lists

## [0.1.82] - 2026-12-25

### Changed

- The rule list tool also shows the rules the add-ons offer.
- The rule list tool counts the app rules it could not read instead of failing on them
- The rule list tool says when the targets of an app rule are not shown to the caller
- The rule list tool says that zero targets means nothing is sent

## [0.1.81] - 2026-12-25

### Changed

- A detection rule created through the questionnaire ships the clean scene, not a crop.

## [0.1.80] - 2026-12-24

### Changed

- The API catalogue no longer lists the retired "Ask me to confirm detections" rule option
- The API catalogue knows the call that lists what a person may choose for their own device tile
- The CLI knows the dashboards methods

## [0.1.79] - 2026-12-24

### Changed

- The notification-answers capability is known to the hub (routing, caller stamp, API explorer and catalogue)
- The API catalogue lists choices on notificationSend.raise and kind choice on notificationAnswers.deliver

## [0.1.78] - 2026-12-24

### Changed

- The API catalogue behind the assistant tools knows the media playback preferences, series language and continue-elsewhere methods.

## [0.1.77] - 2026-12-24

### Changed

- The API catalogue lists the calendar reminder settings and the reminders of a calendar event

## [0.1.76] - 2026-12-24

### Changed

- The API catalogue snapshot follows the notification group methods that now take a caller
- The proposed recording schedule starts on motion and objects, so the camera it arms records
- The API catalogue lists notificationSend.raise and notificationSend.cancel

## [0.1.75] - 2026-12-23

### Changed

- The API catalogue lists the device form methods and the form an adoption can name
- The notification rule API accepts a replaces link (rules whose notification another rule replaces).
- Customization: a composition feature can list the readings switched off one by one (offFields); the API catalogue reflects it
- support_diagnose_accelerator answers models-crash when the device is offered but models crash on it, says when no model was tried yet, and reports cores, memory, GPU architecture and runtime.

## [0.1.74] - 2026-12-22

### Changed

- ops_status and ops_update_check are now served by the hub (same tool names); every node still reports its platform and capability count (null when unread), and the latest CLI version comes from the hub; the installed-version check stays in `dominevo doctor` and `version_check`
- ops_accelerators is served by the hub; setup tools read the same report
- ops_logs is served by the hub; the CLI keeps only the tiered raw read for client_logs and the reports

## [0.1.73] - 2026-12-22

### Changed

- the hub's tool catalog gains track_funnel (why a camera's events do not become tracks), served from pipelineAnalytics.getTrackFunnel
- The API catalogue lists pipelineAnalytics.getOccupancyAudit.
- The API catalogue lists pipelineAnalytics.getTrackReviewTriage (the track_review_triage tool)
- api catalogue: pipelineAnalytics.getTimelineAudit
- api catalogue: occupancy audit and track review triage result fields
- The API catalogue lists the assistant refresh of adoption candidates as its own method
- ops_track, ops_events, ops_unhealthy_devices and ops_device are no longer computed in the MCP server: the hub serves them from its tool catalog under the same names.

## [0.1.72] - 2026-12-22

### Changed

- Internal: the API catalogue snapshot lists the widget push flag of registerPush and updatePush
- configure_exports lists each exporter's instances with link state and the devices each shows, any kind; configure_export_set names one instance and accepts any device kind the exporter supports
- configure_export_set always names its instance: without instanceId it lists the candidates and mints no confirm token

## [0.1.71] - 2026-12-22

### Removed

- The API catalogue no longer lists the notification bucket methods

## [0.1.70] - 2026-12-21

### Changed

- API catalogue: cameraControls.listFor added, liveViewLink.mint returns token instead of shareToken.
- The API catalogue lists the new camera-controls presence check

## [0.1.69] - 2026-12-21

### Changed

- The API catalogue lists the new re-point input

## [0.1.68] - 2026-12-21

### Changed

- The API catalogue no longer lists deviceManager.applyContainerFold

## [0.1.67] - 2026-12-21

### Changed

- The API catalogue lists the new tile kinds and actions for every device type.

## [0.1.66] - 2026-12-20

### Added

- The API catalogue lists the track notifications and discard-label census methods

### Changed

- The API catalogue follows the mirrored schemas
- MCP: hub tools now come from the hub's tool catalog; a hub that serves none leaves only the local tools, with the reason on one line
- The API catalogue lists the personal-device stays methods
- The API catalogue snapshot follows the widget design vocabulary: a place, new gauge and sparkline styles, zones and a trend window
- The API catalogue lists the artifact media methods

## [0.1.65] - 2026-12-20

### Changed

- The API catalogue snapshot follows the calendar write path (calendarsEdit, calendar sources declare their writes)
- ops_track takes its media findings from the hub (pipelineAnalytics.getTrackMediaAudit) and says so when the hub does not answer

## [0.1.64] - 2026-12-20

### Changed

- The API catalogue lists deviceTiles.listPresets and the new readValues sources (node metrics, pipeline).
- develop scaffold addon accepts --kind native-app and --native (an app-page with its React Native app)

## [0.1.63] - 2026-12-19

### Changed

- The API catalogue lists the shared widget library methods (deviceTiles.listSharedDesigns, publishDesign, unpublishDesign).

## [0.1.62] - 2026-12-19

### Changed

- The API catalogue lists the walkie form and talk targets.
- The API catalogue moves the walkie and call-reply methods to personalDeviceSelf.

## [0.1.61] - 2026-12-19

### Changed

- The API catalogue lists the discarded-track methods of pipeline analytics.

## [0.1.60] - 2026-12-19

### Changed

- The API catalogue lists the new calendarsRead.listCalendars and calendarsRead.listEvents methods

## [0.1.59] - 2026-12-19

### Changed

- Walkie-talkie between household devices: the app can talk to a device or a notification group through the hub (live audio, a push wakes the receivers, a per-device do-not-disturb), on a new walkie data plane of the personal devices builtin

## [0.1.58] - 2026-12-19

### Changed

- The API catalogue lists the new live HLS relay method of the stream broker.

## [0.1.57] - 2026-12-18

### Changed

- API catalogue: media player sources are one set with a kind

## [0.1.56] - 2026-12-18

### Changed

- The API catalogue lists notificationOwnHistory.getOwnHistory in place of notificationRules.getOwnHistory

## [0.1.55] - 2026-12-18

### Changed

- The API catalogue lists mediaPlayerCommands and no longer lists remote.listCommands

## [0.1.54] - 2026-12-18

### Changed

- The API catalogue lists the notification group magic-code methods.

## [0.1.53] - 2026-12-18

### Changed

- The API catalogue lists the new notification-group image methods

## [0.1.52] - 2026-12-17

### Changed

- The API catalogue lists the notification-groups look-image methods
- The API catalogue lists mediaPlayer.sendKey and mediaPlayer.listKeys.

## [0.1.51] - 2026-12-17

### Changed

- The API catalogue lists an action's run mode and the numeric-input binding.

## [0.1.50] - 2026-12-17

### Changed

- The API catalogue snapshot lists the media attachment size (sizeBytes) a notification carries

## [0.1.49] - 2026-12-17

### Changed

- The API catalogue lists personalDeviceApp createWatchPairing and cancelWatchPairing.

## [0.1.48] - 2026-12-17

### Added

- The API catalogue lists streamBroker.offerJpegRelay

### Removed

- The API catalogue drops the removed getJpegLiveGrant method

## [0.1.47] - 2026-12-16

### Changed

- The API catalogue lists the artifacts methods

## [0.1.46] - 2026-12-16

### Changed

- The API catalogue no longer lists a member content filter on notification groups

## [0.1.45] - 2026-12-16

### Changed

- The API catalogue snapshot knows the camera-controls includeHidden input and the action links' hidden-in-notification list.

## [0.1.44] - 2026-12-16

### Changed

- The API catalogue shows the new extensionCredential option on the phone app's push registration

## [0.1.43] - 2026-12-16

### Changed

- The API catalogue lists the device-token mint and revoke methods

## [0.1.42] - 2026-12-16

### Changed

- configure_notification_target_test reaches targets owned by another provider (Home Assistant), and configure_notification_rule_save no longer advertises a schema form that strict MCP hosts refuse

## [0.1.41] - 2026-12-15

### Changed

- The API catalogue lists cameraStreams.getJpegLiveGrant

## [0.1.40] - 2026-12-15

### Changed

- The API catalogue lists the timed mute of a notification bucket (setMyState mute, mutedUntil)

## [0.1.39] - 2026-12-15

### Changed

- The API catalogue lists the audit and audit-source methods

## [0.1.38] - 2026-12-15

### Changed

- The API catalogue lists the new aggregate source fields (complete, round, labels)

## [0.1.37] - 2026-12-14

### Changed

- The rule-authoring tool's create preview now shows the picture policy exactly as the rule store will save it.
- The API catalogue lists system.getVersion

## [0.1.36] - 2026-12-14

### Changed

- A camera probe or adopt of a scanned candidate refuses params that set where the password goes (port, uid, address, discovery) and shows where it was sent
- A scanned camera's params are limited to name, username, channel and polling or enable switches; anything else is refused, with the manual add as the way
- The assistant's camera scan now flags a device that may have several lenses and says each lens may become its own camera after adopt.

## [0.1.35] - 2026-12-13

### Changed

- The API catalogue lists the optional live user on the test-media notification method
- The API catalogue lists the notification category field
- MCP: configure_camera_scan lists discovery candidates with what each needs, configure_camera_adopt adopts them into their integration and reads each device back, and configure_camera_add no longer creates a device outside an integration

## [0.1.34] - 2026-12-13

### Added

- New develop build-rn-plugin subcommand builds an addon's native viewer app bundle.

## [0.1.33] - 2026-12-13

### Changed

- The API catalogue lists the new event-audio media options

## [0.1.32] - 2026-12-13

### Changed

- The API catalogue lists the three net-reach node-stream methods

## [0.1.31] - 2026-12-12

### Added

- API catalogue lists the camera-controls capability

## [0.1.30] - 2026-12-12

### Changed

- Regenerated API catalogue: net-hosts and net-files methods are per-person, check-offers and probe-ports are gone

## [0.1.29] - 2026-12-12

### Changed

- The API catalogue lists net-files listProtocols and the optional share protocol

## [0.1.28] - 2026-12-12

### Changed

- The API catalogue lists the new consumable-key filters of a system-event notification rule

## [0.1.27] - 2026-12-12

### Changed

- The API catalogue lists mediaLibrary.searchSeries (find a TMDB series by title).

## [0.1.26] - 2026-12-12

### Changed

- The API catalogue lists the deviceReading notification condition.
- The API catalogue lists the new media-library movie destination and lookup methods

## [0.1.25] - 2026-12-11

### Changed

- The API catalogue lists net-hosts testConnection
- configure-nc-rules lists device-report rules
- API catalogue lists the site-modes methods

## [0.1.24] - 2026-12-11

### Changed

- The API catalogue lists the new ir-library methods (browse IR code libraries)
- API catalogue lists the notification centre's test media method and the test push media fields

## [0.1.23] - 2026-12-11

### Added

- The API catalogue lists the admin personalDeviceApp.sendTestPush method
- Button and knob presses are recorded: each press is a row of the device's Interactions list, and a fast run of the same event (a knob turn) is one row with a count
- The API catalogue lists personalDeviceApp.sendSelfTestPush

### Changed

- The setup guide (onboarding) now tells the assistant to create the first administrator on a fresh hub instead of using a default password.
- The notification rules list tool now also lists calendar-events, summary and timelapse rules, each tagged with its kind, and names any kind it could not read.
- Hardware slots (gpu/npu/coral/nvidia) are read in one compat adapter that turns them into compute units; every other reader asks the units (planning#1002 P5a)
- The API catalogue lists the Net tools capabilities (net-hosts, net-files, net-reach)

## [0.1.22] - 2026-12-10

### Changed

- The notification-rule questionnaire now covers parcel rules (package-event with a phase), active hours, and the recovery of a device or node alert, previews a rule as it will be stored, and adds a read-only rules list tool
- MCP benchmark flow: setup_benchmark lists nodes whose node benchmark is incomplete, the wizard no longer calls a half-measured hub 'hub only', support_benchmark_run lists the int8 models and says it does not change Auto tune, and a stored cell that held no stream says why
- New support_node_benchmark_start tool: preview (the hub's own preflight) then confirm to start the node benchmark; setup_benchmark points to it
- Capacity is shown as two numbers: planned N cameras (what Auto tune puts on the node, with its headroom) and the measured limit M
- Hub-only vs hub-plus-agents is judged against the planned cameras (Auto tune headroom), not the raw measured limit
- MCP: configure_secret_request always returns the file path and describes its input; the secret refusal links the hub address you configured and names configure_secret_request
- The notification-rule questionnaire accepts sunrise, sunset, dawn and dusk (with +/- minutes) for active and quiet hours.
- ops_status and the setup wizard now say when the container image or desktop app is behind, not only ops_update_check
- the setup wizard tells you to open the hub at its https address before adding a passkey when the hub address in use is plain http
- docs_read with a heading the page does not carry (a wizard step title or anchor) now returns the whole page and says so, instead of nothing
- the backup schedule preview lists next runs as local date and time with the time zone instead of epoch milliseconds
- the 'outdated' version banner clears as soon as ops_update_apply has answered, instead of lingering for up to 15 minutes
- The setup check no longer assumes a camera count: with none given it sizes the base load and says no cameras yet
- The API catalogue lists the notification centre's button mint (planning#1102).

## [0.1.21] - 2026-12-08

### Changed

- The API catalogue includes the personal-device push methods

## [0.1.20] - 2026-12-08

### Changed

- The API catalogue includes the new WebRTC session fields: the client network and the reason a session could not connect.
- The assistant tool support_diagnose_remote_playback explains why live view and clips do not play from outside your network (the hub's failure cause, TURN, public endpoint) and proposes the fix

## [0.1.19] - 2026-12-08

### Changed

- MCP: creating a notification target no longer fails with "Unknown instance kind 'notify-…'" (the kind is read from what the addon describes), and a secret field still to fill names the target to open in the admin UI
- The setup guide for a new hub names the first-administrator screen instead of admin / changeme
- Benchmark, Auto tune and setup_pipeline now name the exact step to enable an inference device when every available device is disabled
- The MCP can take a secret (a webhook URL, a password) without it entering the conversation: configure_secret_request opens a private local file to paste into, configure_secret_apply sends it to the hub
- The MCP can take a secret (a webhook URL, a password) without it entering the conversation: configure_secret_request opens a private local file to paste into, configure_secret_apply sends it to the hub (integration instances only; a device secret is still set in the admin UI)
- MCP notification rules: the system-rule questionnaire now offers every event kind the save accepts (device events included), the save preview describes the schedule as silent-in or notifying-only-in a window, and a rule with no recipients is refused unless allowNoTargets is passed
- MCP: the setup wizard and host check label their hardware figures as this computer, never the hub; update status and ops_update_apply now agree on which addon updates are pending
- A hub with no remote-access addon is reported in plain words, with the options, instead of a capability routing error
- The setup wizard's storage step warns when recordings have under 50 GiB free or backups share a disk with recordings
- MCP: configure_backups reads destinations, schedules and the last run; configure_backup_schedule_set changes a destination's schedule behind a confirm token; configure_users lists users with 2FA, passkey and default-password flags (admin only)

## [0.1.18] - 2026-12-08

### Changed

- The device-ops removeDevice method is internal: it is no longer in the API, the generated hooks or the method access map

## [0.1.17] - 2026-12-07

### Changed

- The API catalogue lists the media library's read-only series lookup by TVDB id

## [0.1.16] - 2026-12-07

### Added

- The API catalogue lists the new renameUser and transferBreakGlass user-management methods

## [0.1.15] - 2026-12-07

### Changed

- The assistant's API catalogue includes the integration redirect method.
- The API catalogue lists the new media-library follow methods
- The API catalogue lists the media-library followEpisodes method

## [0.1.14] - 2026-12-07

### Added

- The public MCP can now search, describe and call any hub API method (api_search, api_describe, capability_describe, api_call); queries run at your login's tier, changes need a preview and a confirm token, and secrets and destructive operations are refused

### Changed

- The configure-automations MCP tool targets devices by area (areaId, sub-areas included) instead of room
- The MCP gains docs_search and docs_read: the assistant reads the official public docs (live from dominevo.app, with a bundled outline offline) and cites the page url instead of improvising
- The MCP reads and edits the Network page address palette (configure_network, configure_network_set, with the passkey impact counted before a public endpoint changes) and support_network_doctor proposes the compose change for a bridge-only hub, as a diff you apply
- api_call now calls only a small reviewed set of reversible changes; actuation, credentials, storage and software lifecycle are refused by name, and query results are redacted by credential-looking keys and values
- api_call now previews what a mute, snooze, disabled rule or automation, do-not-disturb, tag or location change will do in plain words, redacts credentials in errors and audit lines, and recognises more credential shapes (hyphenated keys, PEM, provider tokens, signed URLs)
- api_call previews now cover location ids, tag ids and hidden child devices, and the audit records the preview the operator saw next to what ran

## [0.1.13] - 2026-12-06

### Changed

- The developer CLI no longer has the migration tool from the previous product.
- MCP tools point to the renamed admin pages (/system/access, /notifications)
- The onboarding manifest points at Integrations -> Services instead of Administration -> Connectivity.
- The MCP configure tools now point to the Network page (/system/network?tab=remote-access and ?tab=turn) for tunnel and TURN settings.

## [0.1.12] - 2026-12-02

### Changed

- Device page URLs in MCP output use the shared URL builder

## [0.1.11] - 2026-12-01

### Changed

- The MCP notification-rule builder no longer offers the addon-event kind, which needs declared addon event kinds it cannot ask for

## [0.1.10] - 2026-12-01

### Changed

- dominevo develop scaffold addon: --target standalone and --kind app-page

## [0.1.9] - 2026-12-01

### Changed

- dominevo login now sends a passkey-only account to browser approval, defaults the username to the saved session's, and names the refusal and attempt on every password re-prompt (:user changes the username)

## [0.1.8] - 2026-11-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.7] - 2026-11-30

### Changed

- The one-shot legacy-state migration MCP tool now lists the addon copies still to redeploy (inventory, apply report and every later run), and its checklist names the host backup jobs, the host bind paths and the desktop app

## [0.1.6] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.5] - 2026-11-29

### Changed

- The update check is now keyed by package name, so a cache left by another product no longer prints a bogus 'Update available' banner.

## [0.1.4] - 2026-11-29

### Changed

- The one-shot legacy-state migration MCP tool: agents without a settings database, core-block sources and storage markers on other mounts are now migrated

## [0.1.3] - 2026-11-28

### Fixed

- The CLI starts again: the 0.1.2 build failed with "Cannot find package 'sqlite'"

## [0.1.2] - 2026-11-28

### Added

- Add the one-shot legacy-state migration MCP tool (setup toolset): inventory, apply and checklist for moving a node's persisted state to the current names

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- The installer and onboarding manifest are fetched from dominevo.app

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/cli, restarting at version 0.1.0.

## [1.2.244] - 2026-11-26

### Changed

- The automation tools no longer send a block placement; blocks run on the hub only

## [1.2.243] - 2026-11-26

### Changed

- The ops_logs_export tool takes zip: true to save the logs export as a .zip.

## [1.2.242] - 2026-11-25

### Removed

- dominevo deploy, deploy-server, dev, watch, cluster-update, mcp and login no longer accept --token or --token-file; log in once with dominevo login.

## [1.2.241] - 2026-11-24

### Changed

- deploy --closure records the closure build time so a node install cannot pick up packages npm published after it

## [1.2.240] - 2026-11-23

### Changed

- The setup wizard judges storage, cameras and remote access more strictly (shared disks, recording off, LAN-only endpoints), the notification-rule questionnaire can draft system-alert rules, and the install guide explains its questions

## [1.2.239] - 2026-11-22

### Changed

- An addon installed from a newer dev build is no longer offered an older registry version as an update; every command answers --help; the MCP status and doctor say which saved session it uses; the installer warns when another dominevo is on PATH; help names the real toolsets

### Fixed

- A dev closure deploy is versioned as a prerelease of the next patch, so addons requiring the current server are no longer held and no migration reads as newer

## [1.2.238] - 2026-11-22

### Added

- support_benchmark_status reports the stored decode results and no longer fails to read results when one is present.

## [1.2.237] - 2026-11-21

### Changed

- host-check --cameras and the setup_feasibility assistant tool answer whether a machine can be the hub, with a provisional verdict and a link to share results from hardware that was never measured.
- setup_wizard is the one entrypoint of the assisted setup: it follows the get-started page of the docs step by step (read live, bundled copy offline, --no-docs-fetch), works before a hub exists, and shows the measured capacity once the node benchmark ran
- New MCP tools: setup_core_addons (which core addons are missing or unconfigured, TURN and tunnel included, with the next action) and configure_setup_location_create (add a storage location, same checks as the admin UI)

## [1.2.236] - 2026-11-19

### Changed

- The install guide, host-check and accelerator diagnosis know the intel-legacy, nvidia and nvidia-legacy image variants and say when to use each.

## [1.2.235] - 2026-11-18

### Changed

- New `dominevo host-check` (and the `setup_host_check` MCP tool): run it on the machine where Dominevo will run to see its GPUs, NPU, Coral and NVIDIA (not supported yet), the image tag and the exact device flags for docker run, Compose, Unraid and Proxmox.
- support_diagnose_accelerator reports an NVIDIA card and why it is not usable.

## [1.2.234] - 2026-11-17

### Changed

- The zones-alarm MCP tool reads codeRequired and refuses a dry run when the requirement is unknown.

## [1.2.233] - 2026-11-16

### Changed

- ops_logs_export on dominevo mcp: export the logs of chosen components and devices over a time range as an NDJSON file

## [1.2.232] - 2026-11-12

### Changed

- configure_automation writes command steps (actionId plus target) and names a device that does not offer the action.

## [1.2.231] - 2026-11-12

### Added

- configure-automations: answers may carry a wait-until step, with the editor's six-hour ceiling

### Changed

- The guided automation flow takes the editor's steps (stop, set variables, continue if a step fails, a wait up to one hour) and refuses a sun-based time window when the site has no location
- configure-automations: a time window inside a branch of a choose step is checked against the site before saving

## [1.2.230] - 2026-11-10

### Changed

- ops_update_apply and the new `dominevo cluster-update` command run the hub-side cluster update job and follow it, instead of driving the hub, agents and addons from the client

## [1.2.229] - 2026-11-10

### Changed

- The automation MCP save checks device templates in step text with the hub first and prints the refusal and its reason

## [1.2.228] - 2026-11-07

### Changed

- The generated compose and install rules no longer map or mention /config

## [1.2.227] - 2026-11-07

### Changed

- MCP remote-access and environment tools read the addons' scoped settings; configure_remote_access_set now sets only the tunnel's local-origin form, and the tunnel mode, hostname and API token (now on the tunnel instance) and the TURN servers are edited in the admin UI (/system/remote-access, /system/turn)

## [1.2.226] - 2026-11-07

### Changed

- The MCP notification tools list and write targets through integration instances
- The setup-locations tool changes a location's state through its instance instead of the retired storage upsert
- configure_oidc creates and updates connections through integration-instances

## [1.2.225] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.224] - 2026-11-06

### Changed

- New support tools migrations_status and media_storage_check, and report_issue now includes them: the migration ledger with the failure chain and refused runners, and stored media per storage location with a per-camera thumbnail sample
- deploy --closure stamps the server's required addon minimums from the workspace so a dev closure is judged like a release

## [1.2.223] - 2026-11-05

### Changed

- dominevo develop scaffold addon accepts --kind device-integration, service-integration and exporter

## [1.2.222] - 2026-11-04

### Changed

- configure_export_set writes to each enabled export instance of the exporter

## [1.2.221] - 2026-11-04

### Changed

- MCP: report_issue drafts a GitHub issue for dominevo/server (typed environment, per-kind logs, every string scrubbed with redaction counts) and files it with your own gh only after you read the full text and confirm; without gh it returns a prefilled link

## [1.2.220] - 2026-11-03

### Changed

- MCP: assisted-setup tools (setup_locations, setup_recording, setup_streams, setup_benchmark, setup_pipeline and their gated configure_setup_* applies), debug_report (versions, streams, churn, tracks and media per kind, viewer lines) and client_logs for the viewer app's own log

## [1.2.219] - 2026-11-01

### Changed

- setup_wizard now also checks that no admin account still has the default password (admin / changeme); on a hub too old to answer, that step reports unknown

## [1.2.218] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.217] - 2026-11-01

### Changed

- MCP: new read-only setup_wizard tool lists what a fresh hub still lacks (admin 2FA, remote access, backups, cameras, notifiers, alert rules, calibration) and the tool to run next
- Sign in without a TTY by approving in the admin UI (dominevo login <host> --browser), assistant tools setup_login/setup_login_wait, Node 24 check, and dominevo mcp update/rollback
- mcp update installs without running scripts and checks the registry integrity; rollback checks its target and runs the doctor

## [1.2.216] - 2026-10-31

### Changed

- The MCP checks versions before every tool call: it prepends one warning line when the hub server, its addons or the CLI/MCP are outdated, and a new version_check tool asks on demand.

## [1.2.215] - 2026-10-31

### Changed

- The automation interview accepts a domain target for a step and writes the target shape

## [1.2.214] - 2026-10-31

### Changed

- Every failing MCP tool now reports isError, and hub calls trust only the CA pinned for that hub instead of skipping TLS verification
- New `dominevo mcp doctor` checks Node, hub, pinned CA, session, token scope and CLI version; `dominevo login --token-file` logs in without a TTY from a 0600 file

## [1.2.213] - 2026-10-30

### Changed

- MCP: new configure_oidc tool connects an OpenID Connect provider (authentik, pocket-id, keycloak, google and more) with a preview, a discovery check and the redirect URI to paste; the client secret is typed in the admin UI
- The automation interview and save tools write the single 'when' tree; stored recipes in the old triggers/conditions shape are still accepted.

## [1.2.212] - 2026-10-30

### Changed

- The MCP gains ops_update_check (cluster-wide server, wrapper, addon and CLI update report) and ops_update_apply (ordered, verified, confirm-gated cluster update; wrapper updates are reported with instructions)

## [1.2.211] - 2026-10-30

### Changed

- dominevo mcp configure toolset adds addon store search/install/update/uninstall, camera provider listing/discovery/add and notification target management; secrets are never accepted as tool arguments and are pointed to the admin UI
- dominevo mcp configure toolset: automation and notification-rule interviews with gated saves, camera calibration report and apply, zones, alarm, remote access (secrets are never tool arguments), exports and the Home Assistant guide
- dominevo mcp: the support toolset (benchmark run and status, accelerator and camera diagnosis, gated issue and pull-request drafts through your own gh)

## [1.2.210] - 2026-10-30

### Changed

- New `dominevo mcp` command: the public MCP server (stdio) with setup, ops, configure and develop toolsets, using your `dominevo login` session
- Added the setup tools to dominevo mcp: an install guide that interviews you and returns the official template files, hub discovery, a connection check and the add-agent pairing guide.
- dominevo mcp: the ops toolset answers read-only questions about the hub (status, device, unhealthy devices, logs, events, track audit, accelerators)

## [1.2.209] - 2026-10-27

### Added

- Packs a README and a CHANGELOG.

## [1.2.208] - 2026-10-27

### Added

- Dominevo CLI: CLI tool for managing and running Dominevo server.
