# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.216] - 2027-01-02

### Added

- The typed push action answers the silence windows a SNOOZE opened (snoozeIds)
- Notification list rows carry their device id; notification-rules gains silenceRowDevice, previewRowDeviceRemoval, removeRowDeviceFromRule, undoRuleDeviceChange, restoreRuleDevice and listRuleDeviceScopes
- A "Turn on" can be turned off a time after the source that started it ends (motion, a door, presence, a switch), not only a time after it started
### Changed

- The live protocol has a format for the values of a stream (boxes, motion, sound level and more, each at the time of its picture) and a message that holds automatic quality; nothing is sent until an app asks
- The hub writes on a media connection whose camera values (boxes, motion, sound level) its caller may read; a client can never supply that header
- The motion analysis event can say the moment of the picture it was computed on (capturedAt)
- A notification's content may carry a summary: one line the opened notification shows in place of its body

## [0.1.215] - 2027-01-02

### Changed

- Dashboards: the core widget attention
- Dashboards: the core widget id `system`, the tile of the administrators.

## [0.1.214] - 2027-01-01

### Added

- New capabilities media-youtube (YouTube in the Media app) and media-link-save (an addon that saves a video's address into a library folder)
- YouTube sign-in and save answers gain too-soon and too-many-saves
- A person can be limited to the apps and functions granted to them by name: an app or a function installed later stays off for them until an administrator grants it

## [0.1.213] - 2027-01-01

### Added

- Media renditions (720p, 480p, 360p) as one description for live and offline, openStream answers the qualities a title offers, pickAutomaticQuality for the automatic choice, encoder-busy and too-slow as typed reasons.
- A capability can declare settings of a person (`personSettingsSchema`), and a settings section can name the app whose settings page shows it (`app`).

## [0.1.211] - 2027-01-01

### Changed

- The report of a live protocol test says where the sound travelled: beside the pictures or on its own connection, each move, and what each place brought

## [0.1.210] - 2027-01-01

### Added

- New media library methods and an event to take a film offline

### Fixed

- A min, max or mean helper over a temperature or a humidity is now a temperature or humidity sensor, also when its source is a device with many values

## [0.1.209] - 2027-01-01

### Changed

- Media library: list and set the cover of a season
- The absent-episodes answer of the media library also lists the announced seasons
- Dashboard documents can now hold quick chips, a page background preset and a remote style for players; older pages are unchanged.
- A small device tile can name a second device that is only read, and show its value under the name (planning#1696).
- A second value left on a widget that no longer draws one leaves with its device and stays out of a copy; the field has a size limit of its own.

### Fixed

- A shared walk reads a whole ordered set from the store page by page over a key range

## [0.1.208] - 2027-01-01

### Changed

- Live protocol: a hub says where it places sound on a live picture stream (`clock`, feature `sound-clock`), and a connection made for sound alone is named in its address (`?sound=1`)
- The stream broker answers an administrator with the live-protocol connections open now and the last that ended, and runs a test of one camera on a good line or one that loses 1, 3 or 5 % of its packets.
- A settings button's confirmation question can be translated

## [0.1.207] - 2027-01-01

### Changed

- Media library: new methods to give a title another folder, by using one that has the files or by moving them, with preview and progress

## [0.1.206] - 2027-01-01

### Changed

- The Media playback preferences carry how a person's subtitles look.
- A typed report for a test of the live protocol, and the meter of its receiving end.

## [0.1.205] - 2027-01-01

### Changed

- App build signatures cover the package name (format 2): a build can name its author's key and key handovers, and apps.listApps carries the package name
- The hub can remember the key of an app's author: apps.listApps gives the accepted key, and an administrator can list, accept or forget one
- The key of an app's author is judged over all the builds of its package; a signed build with no accepted key known reads unknown, and apps.listApps says authorUnavailable when the hub cannot read its memory
- The online subtitle allowance also says whether an account is set or was refused.
- A library stream now carries its own title and whether it is for the hearing impaired

## [0.1.204] - 2027-01-01

### Changed

- media-library gains the methods for the files of a title, its bin and history, for administrators only.

## [0.1.203] - 2026-12-31

### Changed

- Subtitle renditions in the media stream contract; the WebVTT converter is shared
- The tracked-frame event has two optional fields: when its picture was decoded and which node analysed it.

## [0.1.202] - 2026-12-31

### Changed

- A device fault can declare that it only says the device is not reachable; a notification can name no-camera as the reason it has no live view

## [0.1.201] - 2026-12-31

### Changed

- New: liveProtocolDefault in the media protocol and on the stream broker; a phone's live protocol may be automatic.
- A new internal automationHost capability, answered to core-blocks alone, and the kernel hook it needs to run core blocks in one shared process.
- New doorbellCall.getMine and setMine methods: a person's own phones for one doorbell

## [0.1.200] - 2026-12-31

### Added

- A film's or series' match also says the name of its file or folder.
- A device declarer may bring its declarations up several at a time.

### Changed

- Discarded tracks: getDiscardReport and listDiscardLabelQueue replace getDiscardLabelCensus; labelDiscardedTrack also answers what happened to the retraining picture.

## [0.1.199] - 2026-12-31

### Added

- media-library gains getMatch, listMatchCandidates and setMatch (administrators only).

### Changed

- The privacy mask's description says that nothing behind its zones is recorded while the mask is on

## [0.1.198] - 2026-12-31

### Changed

- A contact sensor reads Open or Closed, with a door icon that follows it, instead of On or Off with a gauge (dashboard, device list, widgets and Watch).

## [0.1.197] - 2026-12-31

### Changed

- A lamp's preset colours and whites have one declaration, which also says what colour each is drawn with.
- The detail of a light, blind or other device group now lists the ids of its members that the person asking may see, so a phone dashboard can show them.

## [0.1.196] - 2026-12-31

### Changed

- A track answer declares how many points its trajectory holds, so a light track list can show it; a live track and, in a light list, an older one omit it.

## [0.1.195] - 2026-12-31

### Changed

- Phone apps of addons are smaller: the client entry of the types package is taken file by file, not as one large copy
- The device list has a schema of its own for phone apps, without the device manager capability

## [0.1.194] - 2026-12-30

### Added

- personalDeviceApp takes an Android push registration for calls only and marks such phones callsOnly.

### Changed

- personalDeviceSelf.callPass gives the signed-in app the live-view pass of a doorbell call.
- A doorbell call answered in the app can be hung up from the same phone: declining it ends the call and its live view.

## [0.1.193] - 2026-12-30

### Added

- A doorbell call can give a rung phone a live-view pass, and a phone can choose the live protocol its notification views use.

## [0.1.192] - 2026-12-30

### Changed

- The snapshot answer carries the time the picture was taken
- The artifact store can reserve the id of a file that is still being made (reserve, giveUp)
- A notification attachment can name a file that is still being made.
- A live view can be asked for without pictures (sound and talk only), and the talk session of a request can be named in a header

## [0.1.191] - 2026-12-30

### Changed

- A device that finds out what it is made of while it is being added is rebuilt as soon as its creation ends

## [0.1.190] - 2026-12-30

### Added

- The rule for a container made of controls (which forms it lists, and the one it takes by itself) is one shared helper for every provider
- The record of a change of form keeps the part's name, room and role; the preview has a list of what is lost

## [0.1.189] - 2026-12-30

### Changed

- Clip streams can be asked for from a position, and a provider says whether it can do that

## [0.1.188] - 2026-12-30

### Changed

- The confirmation of a preview is required for every change of form that joins or separates a part
- The answers about the form of a device carry reasons as codes with what they are about, instead of sentences

## [0.1.187] - 2026-12-30

### Changed

- Live protocol: the feature word clips, the state that answers goLive on live pictures, and bounds on the clip a page names

## [0.1.186] - 2026-12-30

### Changed

- A re-point can name the references it moves, and the result of a change of form says what is created, moved, kept and lost
- A re-point can be judged without what leaves the target first; the forms of a device say what earlier changes left on it and what each thing left may do
- The preview of a device going back to a container names the addons that could not say what they keep on it
- The forms of a device say separately what a form that was not taken still waits for

## [0.1.185] - 2026-12-30

### Added

- A camera's speaker has one talker at a time, whichever way the voice comes in
- TALK_REFUSED_IN_A_ROW_MAX: how many voice frames in a row a camera refuses before a talker starts over
- TalkRetry: one rule for when a talker asks a camera for its speaker again

### Changed

- A talk session belongs to the login that opened it: the hub names the login on every request and connection, and callerCredentialKeyOf reads it
- A speaker that is taken is an error with the code intercom.speaker-busy, which isSpeakerBusy also recognises across processes and nodes

## [0.1.184] - 2026-12-30

### Changed

- The live protocol carries sound and recordings, and a command may have a number that its answer repeats
- The live and playback protocol says in its welcome whether the hub serves recordings
- The live protocol tells an app that this hub serves sound.

## [0.1.183] - 2026-12-29

### Added

- One rule for the room a model download needs (modelRoomsFor), and storage types with one location per node that refuse writes when they are full.

### Changed

- A coming day has one way to be said in notifications, "Tomorrow (Wed, Dec 30)"; a closed notification says such a heading without its date rather than half of it
- Which "Opens on" choices a rule can make is answered in one place for every editor

## [0.1.182] - 2026-12-29

### Changed

- What uses a device can now name the day and night setting
- The weather station can report light, wind chill, heat index, black globe, WBGT, hourly rain and total rain
- ai-assist has the methods of people's own AI accounts and removeUser; a record kind named personal-… is left out of the administrator's generic reads
- An addon is told whether a person signed in themselves on every data-plane request (ownSession)
- An addon that predates a method is recognised as lacking it, not as a failed call; the own AI accounts say whether the person may use the assistant and when a typed key has no credit left

## [0.1.181] - 2026-12-29

### Changed

- The engines of AI models at home move from llm to the new capability ai-engines, and llm-runtime is now ai-engine-runtime; a use of a model still being downloaded is answered with a reason of its own
- A node says how large the disk of its models is, and why a download will not be tried again

## [0.1.180] - 2026-12-29

### Added

- The live video protocol describes Automatic quality: which quality is shown and why, and the size of the view
- The live video protocol names what the hub offers when a connection opens

### Changed

- The test vectors of the hub proof also cover the form of the key id and the time, fields that are unknown or come twice, signatures and keys out of range, and mesh IPv6 addresses
- The public key of a hub has one form (P-256, 91 bytes, the point uncompressed), and an address that is not in its one spelling fits no way in

## [0.1.179] - 2026-12-29

### Changed

- "Run for minutes" and "Run for seconds" are one action now: "Turn on", which can turn the device off again after a time or when the area is empty.
- A remote button saved with "Run for" is a "Turn on" with a time.
- A light held until an area is empty always goes off again, whatever moment its timer ran out
- An "until the area is empty" light whose second "on" failed, or was reported late, always goes off when the area is empty
- A notification rule can say what the opened notification shows first (opensOn: live, clip or debug), with an override per destination

## [0.1.178] - 2026-12-29

### Changed

- A "Run code" step that uses a name the automation can no longer reach is refused when the automation is saved, with the step and the name, instead of failing when it runs
- Automations: a switch whose state is not known for a moment no longer counts as turned on or off when it is known again
- An automation that holds a device on for a time can count that time from when an area of a camera is empty
- Two devices linked to each other: a fast switching back and forth is paused for a minute, then the link follows the state its source has (a link whose result is not known beforehand, such as a toggle, only pauses)
- Off again when the area is empty: a camera whose count was just rebuilt after a restart is no longer taken as an empty area
- The contract of the hub proof, with test vectors and what an app checks, address by address; the enrollment link carries the fingerprint of the hub's key
- A dashboard tile in the Chart style counts as reading the history of its device, like the chart widget, when the hub judges who may save or share it
- A device tile that says a number beside its unit (21,4 °C) writes it with the decimal sign of the reader's language

## [0.1.177] - 2026-12-28

### Changed

- Whether an AI ability may be switched on without a test takes into account what the model list says
- aiAssist.getPolicy gives a revision that setPolicy must send back; an older one is refused with policy-changed
- One search for every selection component: words in any order, one typing mistake forgiven, the translated type and role, best matches first
- The behaviour of an automation made in the app is one library function, runAutomation, and no longer text written into every automation (D1305)
- A "Run code" step that uses a name the automation can no longer reach gets a warning in the editor, with the step and the name; it can still be saved, and if the name is really missing the step fails when it runs and the log says so
- The log line of a failed or skipped step also has stepNumber, the number of the step as the editor shows it

### Fixed

- An automation started by a device event now knows which device it was: a step aimed at "the device that triggered" runs, and the run record names it. An automation saved before this gets it when it is saved again
- "Eject to code" gives a script that starts and goes on doing what the automation did; before, it stopped at the start with an error
- One shared search for lists one picks from: words in any order, one typing mistake forgiven in a word of five letters or more and two from eight, the translated type and role, best matches first

## [0.1.176] - 2026-12-28

### Added

- The text an app build is signed over has one shared definition, with test vectors, so that whoever signs a build and whoever checks it agree

### Changed

- One shared rule decides when a value last changed, for providers that read it again after a restart
- A value whose change time is unknown no longer counts as having changed in 1970: no age is shown and no deadline starts from it
- The load of a node's detection is compared with the same cameras active, no longer with as many; it can be judged on short readings, where lost frames decide
- AI models by ability, lists for Automatic, consent for a group and account quotas in the llm and ai-assist capabilities
- A dashboard widget can store how it shows its device: simple, control, chart, image or full.

## [0.1.175] - 2026-12-28

### Added

- Dashboards can list the widgets of add-ons for everyone who signs in, not only administrators (new read addonWidgets.getDashboardCatalog).
- The notification rules capability lets a signed-in person list and set the cameras whose notifications they stopped for themselves

### Changed

- The outcome of a notifier group can say that a member was left out because its person stopped the camera
- A lock with a linked door contact also serves what its own bolt reports, and a lock can say that its bolt is not fully home

## [0.1.174] - 2026-12-28

### Changed

- An app can carry a beta build next to its stable one, or only a beta; readAppEntry reads both from the package.

## [0.1.173] - 2026-12-28

### Changed

- The assistant shows a camera also when it is asked how a place looks now (home_camera)

## [0.1.172] - 2026-12-28

### Changed

- The questions about cameras (home_camera, home_events) mean all of them when no camera is given
- The conditions a notification rule offers include a value of a service
- Rules about the system can carry a condition on a service value too
- The preview of a scheduled summary answers how the service value of the rule reads

## [0.1.171] - 2026-12-28

### Changed

- The assistant can show the current picture of a camera (home_camera)
- An app name with a translation key is answered in the language of the caller

## [0.1.170] - 2026-12-28

### Changed

- Automations, actions and schedulers can hold a condition on a service value, such as the chance of rain or whether a calendar has an event now
- Notification rules have a condition on a service value, read as the owner of the rule by the notification centre alone
- services.usage answers with the names that read a house item and with the kinds that could not be read whole, automations with code written by hand included
- An automation, scheduler or notification rule that names a service value never waits for a slow service
- The last runs of the notification rules say which rules the reader is not told about
- A lock notification rule can fire only when the lock opens, or only when it locks
- lock-credentials: listUserNames and setUserName, the names Dominevo keeps for a lock's users.
- Notification template variable {{openedBy}}: who or what opened a lock.

### Fixed

- The water in a pet fountain is shown in millilitres as it is, not a thousand times less
- A pet feeder or a fountain that reports no error is no longer shown as an alert
- The history of a pet feeder names the food level, the food in the bowl and the two hoppers
- A phone, a tablet or a watch without a known position shows its own icon and its charge, or that it is online, instead of a dash

## [0.1.169] - 2026-12-27

### Changed

- The alarm configuration describes a lock's interval and last failure as they work now: only a lock that reads unlocked is locked again, and a failure ends when the lock reads locked

## [0.1.168] - 2026-12-27

### Fixed

- Dashboards: a widget for the lights of a room
- Dashboards: a widget for a room
- Dashboards: a widget for the people at home
- The media library can find, read, follow and stop following a TMDB movie collection (searchCollections, listCollections, getCollection, getMovieCollection, followCollection, unfollowCollection, refreshCollection).

## [0.1.167] - 2026-12-27

### Changed

- New update.snapshot event, and imageVersion and packageDisplayName in the node answers.

### Fixed

- Media: a followed movie carries the day it is in cinemas beside its home release, and each movie of the calendar says which of the two it is
- Dashboards: a battery widget, and one shared tone for the level of a battery
- Dashboards: the weather widget is part of the widget list.
- Dashboards: the energy widget is part of the widget list.

## [0.1.166] - 2026-12-27

### Changed

- Alarm settings: lock a lock again every N minutes while armed (relockEvery), the alarm-lock-failed notification kind, and each lock's last failure in the alarm status

### Fixed

- An alarm profile keeps the notification switches of each mode (during the entry delay, watched again, ignored) and the season or holiday of its schedule when you save or switch profile
- New capability homeChange: an assistant proposes a change and only the person's own answer to the card makes it, once and for a short time.

## [0.1.165] - 2026-12-27

### Added

- A live picture that stays smaller than asked because its conversion failed is told apart from one that will get better.

### Changed

- How the detection of a node does compared with its normal is judged in one place, for films and for live pictures
- A training frame can carry what people said of the count of a zone on it, and a notification names a review that has only the count to ask by its own field
- Every notification rule can keep its notification in front for 1, 2 or 5 minutes: the other notifications reach the same phone without a sound meanwhile. Doorbell rules start at 2 minutes.
- The page of a climate device can be told its dial, what it does, its low and high target and the mode to start in; a fan, a preset or a louvre the device cannot take is no longer offered.
- The hero model tells the app's own page of a dishwasher, a washer and a dryer: the phase, the programmes by name, the commands the machine takes now and why it would refuse a start.
- The hero model tells the app's own page of a media player: what plays and where it is, the keys, the volume with mute and the sources, only what the player takes.
- The hero model tells the app's own page of an alarm panel: its modes with the current one, and whether it wants a code. No code is ever part of it.
- A climate device shows its swing switches whenever it reports them, and a media player that only says it is on has a Play button on its page.
- A kind of notification rule can say who it is for (audience) and explain itself in full (help)
- The question a device control asks before it runs is exported to clients
- The app list can carry the SHA-256 and the size of every file an app is made of.
- An app declaration can carry a second, beta build, the native modules it needs and a signature; nothing builds or checks them yet.

### Fixed

- Disarming an alarm panel from its own control asks first, as it does from the tile

## [0.1.164] - 2026-12-27

### Added

- The contract of a socket that serves many cameras, and the ws-live kind of viewer.

### Fixed

- The stale data list offers a leftover setting for removal only when its addon has listed every setting it keeps.
- A node whose processor load is not known is shown as unknown instead of 0%.

## [0.1.163] - 2026-12-27

### Changed

- The hub answers seven short questions about a home: devices, what is on or open, low batteries, events of today, weather, calendar and energy
- An answer about the home says what could not be read and since when, and a device in it has its room

## [0.1.162] - 2026-12-27

### Added

- An addon can send a message at a set time (a digest, a weekly list) with the shared timed-summary engine: once for each destination, tried again when it fails or does not answer, with the reason in the log when nothing was sent.
- New phone widget reads on device-tiles: devices that need attention, and for administrators the state of the system, the cluster and the recordings (planning#1667)

### Changed

- The rules for a low battery and a consumable to replace, and the wait before a device counts as offline, are shared by the notifications and the widgets (planning#1667)

## [0.1.161] - 2026-12-27

### Added

- Media connections: a connection that has used up its stream ids now says so (ids-used-up, close code 4007), so a page knows to connect again.

### Changed

- New capabilities for a weather forecast: the forecast and the places of a person, the choice of its source for administrators, and the contract a source implements.
- A parcel delivery event says how the parcel was seen: by the detector or by comparing the scene, its score and the node
- A condition that cannot be read is now "not known" instead of false, in every automation and scheduler, the ones you already have included: "NOT (the door is closed)" no longer counts as true while the door cannot be read, so the automation does not run, and its run list says what was not known. Active after the update, nothing to save again.
- In a condition, "is different from" a number or an on/off value no longer counts as true while the device says it has no value, so an automation that ran for that no longer does. The trigger "becomes different from" is unchanged. It does not count as false either: the same value coming back does not start the automation again.
- "Else" no longer runs when a number or an on/off value of the condition is empty: neither side runs, and the run says why.
- A loop ends, and its run says why, when a number or an on/off value of its condition is empty; it used to go on.
- "Any of" is true as soon as one part that can be read is true, and "all of" is false as soon as one is false, whatever the order of the parts; one that could not be read could stop the whole rule.
- The condition of a dashboard widget follows the same rules: the widget is hidden when what can be read already says no, and still shown when nobody can say. A condition that needs a number the device has no value for hides it, unless it says NOT or "is different from".
- A "for 10 minutes" in a condition no longer counts the time in which the value could not be read: it goes on from where it was when the value is back. A value the device says it does not have starts the time again, except for "is different from", which waits.
- An add-on can declare a service, something the hub knows that is not a device (a forecast, an agenda), as plain data. Nothing uses it yet

## [0.1.160] - 2026-12-26

### Added

- New entry media-protocol: the messages of the coming live and playback connection, for the hub and for the player page. Nothing uses it yet.
- A meter that reports a power factor shows it with its other readings.

### Changed

- The rule that tells a counter that stood still from one that died is shared by the energy card and the energy summary
- A device's page can be told when its power last changed, whether a plug restarts itself, a light's colours and any white, a value's unit and date, a lock's linked door, a fan's saved presets and a siren's durations.
- Every action that makes a siren sound carries its question, from its own controls, its switch and its timer; stopping it never asks.
- A siren has its own icon and is red while it sounds, a lock that is opening shows an open padlock, and a fan's mode has a capital letter.
- Decimal numbers in device readings have a comma in Italian.

## [0.1.159] - 2026-12-26

### Added

- A notification attachment can say that it pictures what the content draws (`undrawn`)
- A notification attachment can say that it stands in for the content where nothing is drawn (`undrawn`)

### Changed

- The icon of a thermostat or air conditioner has the colour of its mode: solid while it heats or cools, coloured but not filled while it waits; drying and fan-only are blue.
- The device page model and the device row say whether a device is drawn solid, so a thermostat that waits is not shown as one that heats
- climateShadeOf gives the colour of a climate device from its own status, the same as its tile.

### Fixed

- A weather station opened on the Watch lists every reading it has, each with its name and unit, instead of three numbers without a name.
- A value that rounds to zero is shown as 0, never as -0.

## [0.1.158] - 2026-12-26

### Added

- New text variable for occupancy rules: the occupancy summary, the count with the count before and how long the zone had been free or occupied.
- notification-output: `undrawnBody`, the body for the members of a group that draw no content
- The request census reports the size of the largest WebSocket message per method.

### Changed

- A notification can carry two new blocks: figures (a few big numbers side by side) and steps (what happened one after the other, with its times).
- New header name CLIENT_KEY_HEADER: what the hub counts a client's attempts against, handed to addon routes
- A data plane can declare a device gate for recorded media: footage, clips, detection pictures, exports.
- A capability method can declare callerReach, and a vector search can be limited to a list of devices.
- The reads of the training review set declare callerReach.
- The writes that move frames between training collections declare callerReach.

## [0.1.157] - 2026-12-26

### Changed

- Found devices say which integration they belong to, where they would go and whether another integration already added them.

## [0.1.156] - 2026-12-26

### Changed

- A long notification text is never cut in the middle of an emoji or an accented letter
- An addon's own route that asks for a feature is told whether the caller is a person who holds it, so it can refuse an access token
- An app can see whether the hub's model holds a conversation, with its limits and where the text goes; the default AI models carry the reason one of them does not work
- The limit an AI request of a person ran into is named: the requests of a minute or the tokens of a day

### Fixed

- Every collection capability is listed for runners, so a call that names one provider can be recognised for all of them

## [0.1.155] - 2026-12-26

### Added

- New methods for a person's own notification groups (listOwn, createOwn, updateOwn, deleteOwn)

### Changed

- CapCaller says when an administrator signed in themselves (interactive)
- notification-groups has the methods of a person's own notifiers (listOwnNotifiers, createOwnNotifier, updateOwnNotifier, deleteOwnNotifier, testOwnNotifier)
- A notifier kind declares what a person who is not an administrator may do with it
- The settings store refuses a filter with a condition it does not know, instead of ignoring it
- A motorised door asks before it opens or closes everywhere a garage door and a gate do: dashboard tiles, tile rows, phone tiles, widgets and the Watch; Stop still runs at once. In a widget its position is shown, not moved.

### Fixed

- A paused robot vacuum or mower offers Resume again on its tile and row; a vacuum returning to its base offers Pause, also when Start and pause is its chosen button

## [0.1.154] - 2026-12-26

### Changed

- A notification that carries a list keeps its rows on the way to a notifier, which now says them in its own format, cut at a whole row by its own limit

### Fixed

- In widgets that use the design the hub sends for a device, Open and Close of a garage door or a gate open the app and ask first instead of moving at one tap; Stop still runs at once, and the position is shown but no longer moved from there.

## [0.1.153] - 2026-12-26

### Changed

- A robot vacuum offers Stop while it cleans or is paused, Pause while it returns, and a robot offers Start after an error; a command its integration does not support is no longer offered
- The device hero states the device's faults and since when it is offline; a time that is not known is left out
- The device hero says which movements of a garage, a gate and a door need a confirmation, its position and tilt included
- Device history says when the words of a series are kept for administrators (wordsWithheld)
- An alarm arm that armed nothing has its own error codes: the mode is outside its schedule, or the alarm changed in the meantime
- A device tile says why an alarm was not armed: outside its schedule, changed in the meantime, or something open
- The user-management methods that check a password or a two-factor code, or issue an account link, are internal to the hub and answer no API call any more

## [0.1.152] - 2026-12-26

### Added

- An alarm button says which mode the alarm was in when its notification was sent (#1550)

### Changed

- An alarm mode change that asks for the unlock is dropped for a notifier that cannot ask for it (#1550)
- readValues answers today's minimum and maximum of a value, a gauge end can be one of them, and a grid preset has an optional title

## [0.1.151] - 2026-12-26

### Added

- Zone rules have a fourth stage, `alarm`: which detections may trigger the alarm.

### Changed

- Notifications can carry blocks: a list with sections, rows and pages that the hub draws, for addons and for POST /api/notify
- A list in a notification draws long titles, details and values on several lines, up to four
- New media-transcode capability, and media-library methods to open, keep and close a film's stream

## [0.1.150] - 2026-12-25

### Changed

- One rule for what may be read of a device by naming a field: only what the device offers, and addresses without their credentials
- The order of the sections in a dashboard's layout is documented as its reading order, to be stored and returned unchanged
- A widget of an addon can declare the host version it was built for and a form for its settings: a dashboard shows the form, and says when the hub is too old for the widget
- An addon can name its widgets and their settings in every language it ships, beside the English text
- Rules over devices and values worked out of several of them, for the new dashboard widgets
- Addresses lose their login also when they are relative, broken or inside a text; a status field declared secret is never offered for a condition or a value

## [0.1.149] - 2026-12-25

### Changed

- An add-on that offers several kinds of personal entries answers and changes an entry only for the person it belongs to

## [0.1.148] - 2026-12-25

### Added

- The question an add-on's button asks can be translated.
- A terminal session can carry the name of the saved Terminal it runs, so the node's log can name it.

### Changed

- A review answer on a training frame says when the box was called imprecise or was not touched, and a box says when its class has no macro class (#1499)
- An integration's kind can declare how its devices are added; the hub reports the devices that have no valid integration, and repairs them on request
- Device manager: the search for TVs names the add-ons that are switched off (switchedOff) apart from the ones that could not search

## [0.1.147] - 2026-12-25

### Added

- An addon can say what a notification or an event is about, and the hub asks it who may be told (capability notification-audience).

### Changed

- raiseAboutSubject and notification-send.getSupport: an addon raises a notification about something not everybody may see only when the notification centre checks it.
- Device manager: administrators can search for TVs on the network that are not added yet and add one
- Every add-on process uses about 2.5 MB less memory

## [0.1.146] - 2026-12-25

### Changed

- Adding a device answers the integration it was put in; new methods to preview that choice and to move a device to another integration
- An integration can say that its kind is not known yet, and a new child device can name its parent when it is given an integration

## [0.1.145] - 2026-12-25

### Added

- Notification actions can carry an optional alarm marker: what an alarm button does, its mode and the name of the device it leaves out
- Net tools: file info, reading a part of a file and saving a text without losing somebody else's change
- Method descriptions are plain text: no internal links and no internal decision numbers
- More method descriptions say what the method does in plain words, and the pet feeder ones name the models again
- Personal device reports may say whether the phone can report its position in the background, and a report whose trail could not be recorded is answered trail-not-recorded

### Changed

- The device status says when an online is only assumed after a restart (#1580)
- A rule on finished server updates can use the count, nodes and list variables in its text (#1580)
- Addon data planes can ask who is calling: a person, a share link, or not known (dataPlaneCallerOf)
- mediaLibrary: an age limit per person (getAgeLimit, listAgeLimits, setAgeLimit)
- mediaLibrary.browse: filter by age, with a count for each (ages)
- mediaLibrary: an age limit has a switch for what has no rating (showUnrated), set with the limit or alone
- maskUrlCredentials also hides the signature of an expiring link (sig), and addressWithoutSecrets gives a media address without its query and login
- mediaLibrary: followed titles carry their online poster, seasons and whether they ended; the calendar can include today and says what is already in the library; the follow lists and the episodes of a followed series apply hidden titles and the age limit of the administrator who asks
- The stays of a personal device can be read for up to 31 days at once
- A device says since when its current owner has it (ownerSince), and the device history read answers a non-administrator the positions of a device only from that change on
- pipelineAnalytics.getSensorEvents leaves out the presence of a linked phone from before its last change of owner, except for an administrator

## [0.1.144] - 2026-12-25

### Added

- mediaLibrary: absent episodes of a series, the trailer link of a film, and the watched state on list rows

### Changed

- mediaLibrary.browse: the full list of a home shelf (shelf) and only titles with a file to play (playable)

## [0.1.143] - 2026-12-25

### Added

- The rules of the apps say which of a rule's destinations are switched on, switched off or gone (knownTargets), and each destination to choose from says whether it is switched on

### Changed

- New capability for add-ons: an add-on can offer its own notification rules, with its own form, through one shared list (notification-source, app-rules)
- The calendars take over the calendar digest rules of the notification centre, each exactly once (calendar-digest-adoption)
- An add-on can name the fields that hold notification targets (targetFields), and a rule can say that its targets are not shown to its reader
- The examples of the app rules contract are exported for tests (@dominevo/types/testing, appRulesContractFixture)
- Add-ons that offer notification rules import what they need from @dominevo/types/notification-source, so the other add-ons do not pay memory for it
- The default seconds of a notification clip are exported for the apps (@dominevo/types/client)

### Removed

- The calendar-notifications capability is removed: the calendar reminder settings are now a rule of the calendars, reached through app-rules. Update the hub and the Calendar app together

## [0.1.142] - 2026-12-25

### Changed

- A notification rule's picture is the clean scene, a crop or nothing; the clean scene is the default for every rule.
- Contract wording: a notification sent to a person means that person's own phones and tablets; a calendar reminder with no chosen destination is sent to nobody
- Calendar reminder destinations say whether each device is switched on, and whether all devices could be read

## [0.1.141] - 2026-12-24

### Changed

- A device that is heating has its own colour, heat, instead of the amber of any device that is on: thermostats, heaters, water heaters under their target and heat pumps; a heat pump that cools is blue
- A heat pump whose gateway reports the compressor as stopped reads as idle on its page and tile
- A heat pump that runs without saying which circuit is working reads as running, in amber, instead of heating; the hero says cooling when it cools
- The recording-frame call of the retrain dataset no longer takes a verdict subject: nothing sent it
- The rule option "Ask me to confirm detections" is removed; a rule that still has it works as before without the buttons
- A list in a notification's content can turn pages
- The dashboard document: pages, sections and widgets with a grid layout per screen size, its limits, and which devices a dashboard opens to the people it is shared with
- The dashboards capability, and a view or edit level when a dashboard is shared
- A dashboard document that is too large is refused at once, and one person can own at most 50 dashboards
- A dashboard sent with a very large number of left-out members is refused at once instead of holding up the hub.
- A dashboard that names one long web address thousands of times is refused at once instead of holding up the hub
- Device tiles accept a person's own choice of value and controls with each read, and the device sections can name the source of each device and the rooms of folded children

## [0.1.140] - 2026-12-24

### Changed

- Each method in the access map says whether its route is mounted behind the admin gate

## [0.1.139] - 2026-12-24

### Changed

- A running humidifier or pet fountain is amber, like every other device that is on.
- Media: mediaLibrary.browse (filters, counts, sort, cursor pages) and mediaLibrary.searchLibrary (titles, people and episodes in groups)
- Media search answers up to 60 results per group
- The hub kernel tells its builtins when a node's applied registration changes a device's native capabilities (onClusterNativeCapsChanged).
- The hub kernel tells its builtins what each registration frame of a hub-hosted provider changed in its devices' native capabilities and which connection sent it (onChildNativeCapsChanged), which connection such a provider is on now (childConnectionOf), and what it lists for a device on that connection (childDeviceCaps). settleStoredFeatures removes a stored device feature only when its capability was retracted. capAdmission names why a capability is not offered on a device (its kind, or a missing companion capability).
- A notification's content can carry up to ten pick-one questions (the ask block), drawn by content renderer 2
- An addon can send a notification with questions to answer, and receives each answer through the new notification-answers capability
- A question, choice or label that is blank in a notification's answer block is refused when it is sent.
- isNotificationAnswersCaller: the check an addon's notification-answers provider runs first, so it takes an answer only from the notification centre.
- A raised notification can carry up to three choice buttons (choices on notification-send.raise); a tapped choice reaches the addon through notification-answers.deliver with kind choice, and a notification button can carry a code in place of a link
- Italian: a jammed lock reads Inceppata instead of Bloccata, which also meant locked
- A thermostat or air conditioner in auto or heat/cool mode is shown in amber, as a device that is on, even while it rests
- A media player in a small widget, on the Watch and in a device row keeps its volume and mute the longest, then play and pause, then previous and next
- A jammed lock in a device row offers Lock and Unlock side by side instead of only Retry; Unlock still asks for a confirmation

## [0.1.138] - 2026-12-24

### Changed

- Added readUsableMemory (types/node): the memory the process may use, the smaller of the machine total and the container limit; an unreadable limit is reported as unknown and logged once.
- media-library: a saved position records the device it was left on; new per-person playback preferences, series language and Continue watching dismissal methods
- media-library: a position read says whether its device is still reporting (recent), decided on the hub's clock
- media-library: a progress write can say whether playback goes on, so a paused or closed player is not reported as playing

## [0.1.137] - 2026-12-24

### Changed

- Calendar events carry reminders, and every person gets their own calendar reminder settings (which calendars to follow, default reminders, the all-day reminder time, mute, destinations).
- ai-assist: a policy verdict can be blocked by secret-unavailable
- A container is never offered as a pick (a camera's linked devices, a card source, a capability link): its children are, and a link already stored to a container keeps resolving to its main child
- The list of everybody's calendar reminder settings, and changing another person's, are for administrators only.

## [0.1.136] - 2026-12-24

### Added

- pipelineOrchestrator.getNodePlacementHealth: per-node open placement issues (null when the read failed)

### Changed

- A personal device's hero card shows a Where row: moving or at a place, with how long ago it left
- A personal device's card shows its battery once, as the chip; the scene no longer repeats it as a tile
- The client entry exports isNotReported and NOT_REPORTED, so a client can hide a hero caption that is not reported
- The notification-own-history cap gains inbox filters (group, unread, media, critical, search, period, order) and getOwnUnread, markOwnRead, deleteOwn, getOwnEntry
- A notification can name where the phone's open button goes (an app and a target)
- A person can keep personal notification groups: the group scope, the member-not-owned, member-unverifiable and limit-reached errors
- Add EpisodeTracker, the helper that logs a repeating condition once per episode.
- A notification delivery records every file it attached by kind (still, crop, GIF, clip, audio), stored or not
- A personal device's Where row now shows to the owner and to an administrator only; the hero reads carry the signed-in person, and a call with no person draws the card without the row
- An operator can choose a device's main value and its main and other controls; every tile, design, hero, widget and watch follows (hub side)
- The notification-own-history cap gains getOwnTrackTexts (a person's own notification title and body for tracks of one camera, for the viewer timeline); a group post's member outcome carries the reference its push named
- calendars-edit.moveEvent moves an event to another calendar (copy then delete, or the source's own move), calendar-source gains getEvent and moveEvent, and an occurrence carries seriesId
- Move losses gain private, free and colour; calendars-edit.moveEvent needs the delete access level
- The recording config exports one shared check for an Events band that can never record, plus the triggers a new Events band starts with
- A notification target can carry a debug-tools flag; the notification names a review exchange, and the verdict gains a box-off answer and a list of answers per frame.
- Tiles carry the accent, the opposite of an action, units, a solid-tone look, a pair of both directions while a state is unknown, and ordered row actions
- Fans with oscillation axes: the hub computes the span, From, To and fixed-angle controls and runs them by intent
- Fans with oscillation axes: the Devices widget gets a toggle per axis and, in the large size, the span, From, To and angle controls; a refused oscillation write is reported as refused
- A device a restore built late (a held-back config row, a retried or slowly retried device) is wired like one built at boot, and a child whose parent failed for good ends with one error instead of retrying forever
- A rule kind spec says whether it delivers another rule's pictures, and ruleKindHasPictures tells which kinds a picture can be redrawn for.
- A notification can carry its own content (rows, texts, lists) that the phone shows when the notification is expanded
- The hub can deliver a notification's own content (rows, texts, lists) once an app sends one; the phone shows it when the notification is expanded
- A new notification-send capability lets an installed addon raise a notification for named people and cancel it by its own key; the caller addon is stamped by the transport.
- net-hosts: a host carries favourite (default false) and a held shell carries deviceName.
- net-hosts: updateHost takes the favourite mark as optional with no default, so an edit that does not state it keeps the stored one
- New ai-assist capability and ai.assist feature: the surface an app a person runs uses to ask the hub's model
- The device page marks the brightness level of a light that is off as inactive, so it is no longer drawn as lit.
- A light's brightness is drawn as off only when the light's own switch reads off, not when another reading of the device does
- ai-assist: the policy verdict names the destination (provider type and address); setPolicy takes the destination that was shown and answers saved or refused (destination-changed)
- ai-assist: a destination carries an opaque fingerprint the save echoes
- A thermostat or water-heater tile leads with the measured temperature and carries the current and the target temperature as separate numbers; a device that is not a container is no longer shown by one of its children
- Camera quick controls: a thermostat and a water heater are their own families (climate, water-heater) with the tile's temperatures on the entry
- Viewer bridge API 4: holdKeys and DESKTOP_HOLDABLE_KEYS, the keys a page may keep from the desktop window's menu
- Viewer bridge API 4: downloadHubFile (the desktop window saves a hub file with the page's Authorization header and answers a typed result), holdKeys and DESKTOP_HOLDABLE_KEYS (the keys a page may keep from the window's menu)
- device-adoption candidates can say they are a group (member count, all members already here) and that their identity follows their name

### Fixed

- A record saved before a field with a default was added to its kind now reads with that default instead of without the field
- A device provider's reloadDevice reads the stored row before it tears the device down, and a create the hub refused afterwards is retried instead of leaving the device dead
- A provider whose boot restore could not read one device's stored config now restores every other device and retries that one, instead of losing the whole restore
- A device whose restore failed because its stored state could not be read, or whose parent was not back yet, is retried every ten minutes after the bounded retry, until it is live or no longer exists

## [0.1.135] - 2026-12-23

### Changed

- calendars: a listed calendar can carry readBlocked (sign-in-required or unreachable) when its events cannot be read

## [0.1.134] - 2026-12-23

### Added

- Two entries of the same phone can be merged into one: rules, widgets, automations and lists that named the old entry follow the one that stays

### Changed

- A notification rule can replace other rules: only the winning rule's notification is sent when it really reaches the same recipient for the same camera
- The wait before a replaced notification may not be 0 s (minimum 1 s).
- A device can list the forms it can take, the operator's pick is kept by the core, and an adoption can name the form (planning#1459)
- Customization: the switch of one linked reading turns off only that reading; its neighbours of the same capability keep their links, and a reading switched off shows the device's own value again
### Changed

- The saved model-load verdicts of a node are readable (pipeline-runner getAcceleratorVerdicts), and Auto tune can name a model that crashed on a device.

## [0.1.133] - 2026-12-22

### Changed

- A notification still taken by an addon is now captured through the snapshot service (also when the camera driver runs on the same node), so a fresh door-open picture is no longer dropped as stale.
- The addon entry now also exports the instance-switch, debug-interest and log-channel helpers, so a bundled code block shares them with its wrapper.
- ops_status and ops_update_check are served by the hub (clusterUpdate.getClusterStatus / checkClusterUpdates), read from the node registry instead of the topology walk; the CLI copies are gone
- A cluster accelerator report (pipelineOrchestrator.getAcceleratorReport, tool ops_accelerators) with the benchmark lookup per device
- A hub-side log read (system.readLogs, tool ops_logs) with tier, reach and bounds in its answer; the grouping rules are shared
- The automation device walker reads a notify step's app target as the phone it addresses, so folding a phone moves the automations and Actions that notify it

## [0.1.132] - 2026-12-22

### Changed

- pipelineAnalytics.getTrackFunnel input and result schemas
- pipelineAnalytics.getOccupancyAudit is the hub's occupancy_audit tool: why a zone's occupancy flipped, with a verdict per flip.
- The occupancy audit reads the parked-registry event ledger; its description points to hub_logs for log lines
- pipelineAnalytics.getTrackReviewTriage: the track_review_triage tool as a hub method
- pipelineAnalytics.getTimelineAudit and its input and result types
- occupancy audit registryEvents.incompleteReasons; track review triage input bounds and skippedDeviceIds
- track_review_triage states its hours bound (above 336 or not positive is refused)
- The adoption refresh tool is its own method (adoptionRefreshCandidates); the admin UI's adoptionRefresh keeps auto-adopt and is no longer an assistant tool
- Assistant tools: list and create export instances (Alexa, Google Home, ONVIF, HomeKit) with a preview, never with a secret
- An assistant can list areas and place a device or a room by name after the user confirms the preview.
- An assistant can read a camera's linked devices and link or unlink picked devices after the user confirms the preview.
- A scheduler or recipe automation that names a device is re-pointed when a container folds it, and a deleted device is taken out of schedules and automation commands; a save naming a deleted device says it no longer exists
- A device reference can have the effect kept (stays, marked as missing)
- A recipe automation stores a fingerprint of its generated code, so a record saved by an older generator can still be re-pointed when a container folds a device
- The hub serves ops_track, ops_events, ops_unhealthy_devices and ops_device from its MCP catalog: pipelineAnalytics.getTrackReport and searchEvents, pipelineOrchestrator.getUnhealthyDevices, deviceManager.getDeviceReport.
- searchEvents takes deviceIds (1-50) beside deviceId.
- ops_device is served at the device's own scope, and ops_events returns its object events as an explicit read / not-asked / failed state

## [0.1.131] - 2026-12-22

### Changed

- Phones can declare a widget push token, so the hub can ask a phone's home-screen widgets to reload

## [0.1.130] - 2026-12-22

### Added

- The client entry carries the grid preset input, limits and check, so an app can validate a preset before saving it

### Changed

- A device's level and position can be stepped from the Row, S and M tiles, a level reading shows beside the state, M shows up to six groups, and a toggle in a device row now turns on and off

## [0.1.129] - 2026-12-22

### Removed

- The notification bucket types and the three audiences are removed; a notification group's image is the artifact form only, and the group-post history block is groupPost

## [0.1.128] - 2026-12-21

### Added

- A camera-controls presence check (hasLinked) tells whether a device links any control

### Changed

- Add stateless live-view token claims, the adaptive share-view grant flag and cameraControls.listFor; remove the controls-view share kind.

## [0.1.127] - 2026-12-21

### Changed

- A device re-point can say what the target becomes, so a fold validates a moved customization against the folded device
- An app can declare the landing targets it accepts

## [0.1.126] - 2026-12-21

### Changed

- Removed deviceManager.applyContainerFold: a declared container fold now applies by itself

## [0.1.125] - 2026-12-21

### Changed

- Every device type now has its own tile kind, with its states, looks and actions (humidifier, water heater, washer, dryer, dishwasher, pet feeder and fountain, vehicle, energy, weather, presence, group, heat pump, gateway, workload, update, notifier, image, control); the siren gets a Sound action, and unlocking, opening or closing a garage door and sounding a siren ask for confirmation.
- A notification attachment can name a hub artifact by id; notifiers resolve it
- Test-media can answer store-refused when the hub artifact store takes no body
- A notification delivery is named by one opaque dlv_ reference; the path-spelling helpers for delivery ids are removed
- notification-own-history entries gain an optional ref; id is a stable opaque digest
- Added the node-decode-failed system event kind: a node whose video decode produces no frames is reported to the Notification Center
- A device now has a design at four levels (small, medium, large, row) built from its kind: prioritised readings, a primary control that is never dropped, and the Row slots.
- A device design is now state-free: controls and the primary action name where their current value is read, and a device whose design could not be read is reported failed, not gone.
- Per-user grid presets: a preset arranges devices in the slots of a medium or large widget grid, with a span and a label per cell.
- A device design never binds detail.*: a detail-row control with no readValues path carries no value bind and is drawn as a placeholder
- Saving a grid preset refuses a newly added cell naming a device the caller cannot view (device-not-visible, with its slot); a store failure is an error, not a refusal

## [0.1.124] - 2026-12-20

### Added

- pipeline-analytics listTrackNotifications and a trackIds filter on notificationRules getHistory

### Changed

- pipelineAnalytics.getDiscardLabelCensus: per-camera counts of the discarded-track labels, for the retrain census
- Widget designs gain the Devices widget words: list columns, conditional boxes, device buttons, a controls strip, and four Devices presets.
- A cap method can declare mcp: to become an MCP tool; the hub serves the catalog
- Widget designs now require a place (home, lock or watch) and gain the full and zones gauges, a colour scale, marker, sparkline styles, range zones and a trend window; device tiles carry a remote flag when the device has a remote
- Widget designs gain a place (home, lock or watch; a stored design without one is a home design) and gain the full and zones gauges, a colour scale, marker, sparkline styles, range zones and a trend window; device tiles carry a remote flag when the device has a remote
- Personal devices: stays derived from the position history, with geocoded addresses, places and the moving-from phrase data
- Artifacts: the hub store carries GIF and MP4/M4A media, shared by expiring links

## [0.1.123] - 2026-12-20

### Changed

- Calendar sources declare per calendar which event writes it takes (writes: create, update, delete; empty is read-only), and a new calendars-edit capability (feature calendars.edit, off for every role by default) creates, updates and deletes events, routed to the owning source with a typed refusal.
- calendar-source: CalendarInfo.writesBlocked says why a calendar has no writes; all-day startMs/endMs described as UTC midnights, end exclusive
- A container can fold into its primary child: the provider declares it, deviceManager.applyContainerFold re-points references, then removes the child
- Address lookup and map tiles are two hub capabilities (geocoder, map-provider); places.getMapSettings is removed.
- The node update notification template variables carry the node's name beside its id
- Track media-contract audit is a hub method: pipelineAnalytics.getTrackMediaAudit and auditTracksMedia (finding codes TRACK_FINDING_CODES)
- New pickable-entities capability: one typed list of devices, actions and notification targets for admin pickers.
- The pickable-entities action entry carries its step count.
- A picker device entry also carries its area, so the device pickers read areas from the one picker source
- The fMP4 sink can cut a part every N ms (LL-HLS producer groundwork)
- The LL-HLS relay refusal vocabulary is the JPEG relay's: the interim not-implemented reason is gone
- Widget designs accept the calendar presets' dense-grid tokens: text size xxs, box stretch and fillIf, text width, align and grow.

## [0.1.122] - 2026-12-20

### Changed

- Widget designs are now a tree of primitives (design version 2); node and pipeline metrics, a running-activity block on tiles and hub-served presets back the new widget engine
- A widget design may leave a device or camera source unbound, a tile's running activity always carries its end time, and an unknown colour role in a design no longer loses the design
- The Node metric and Pipeline metric widget presets show the value alone, without a sparkline, until the hub keeps metric history
- A delivery id's path-safe spelling is shared, so a push's full-content path carries it too

## [0.1.121] - 2026-12-20

### Changed

- Device search results now carry the device role, and every icon of the catalog has an English and an Italian display name

## [0.1.120] - 2026-12-19

### Changed

- A widget design can be shared with the system library: device-tiles gains listSharedDesigns, publishDesign and unpublishDesign (author or administrator)
- The Calendars feature (calendars.view) is now granted to every role by default

## [0.1.119] - 2026-12-19

### Changed

- A widget design's value can carry a caption (the row label of a multi widget), which the app's schema no longer strips
- A widget design can store a state tone (danger, muted, …) beside its palette colour.

## [0.1.118] - 2026-12-19

### Changed

- Walkie targets carry the device form (phone or watch) and a talk list of intercom cameras; the push-to-talk token is gone.

### Fixed

- The walkie-talkie and the answer or decline of a ring are the new personal-device-self capability (personalDeviceSelf.*), no longer part of personal-device-app; a phone's or watch's own credential may call it, for its own device only.

## [0.1.117] - 2026-12-19

### Changed

- pipeline-analytics gains the discarded-track methods (list, recent, get, media, label).
- The walkie-talkie targets now say whether a device is a phone or a watch, and list the cameras you can talk to.

## [0.1.116] - 2026-12-19

### Changed

- A new calendars-read capability (calendars.view feature): a person who holds it reads the hub's calendars and events (at most 62 days a call), and a phone's device credential carries it
- Media players expose one inputs helper (the typed sources without channels) that Home Assistant, HomeKit and Alexa all read
- A media player's Customize power proposal now reads an on/off load, not an appliance: the threshold sits just above the standby level, the start hold is one report and the stop hold covers the longest dip while on
- The media player power proposal puts its threshold at the midpoint between the standby and the lowest sustained on level, and ignores stretches where the plug sent nothing
- A device list row carries the parent it is listed under (groupParentId), computed once by the server

### Fixed

- Added the shared rule that says which devices nest under a parent in a device list

## [0.1.115] - 2026-12-19

### Changed

- Walkie-talkie between household devices: the app can talk to a device or a notification group through the hub (live audio, a push wakes the receivers, a per-device do-not-disturb), on a new walkie data plane of the personal devices builtin

## [0.1.114] - 2026-12-19

### Added

- The client entry exports the widget design schemas and the widgets preference namespace.

### Changed

- Watch sections list a container in place of its children and name its primary child
- A notification rule can ask for its live view over LL-HLS (media.liveTransport, media.liveProfile); the LL-HLS wire contract and the broker's offerHlsRelay capability method are defined

## [0.1.113] - 2026-12-18

### Changed

- Media player sources are one set (channel, app, input); the published state carries sources with name and kind only; a layout key may name one source

## [0.1.112] - 2026-12-18

### Changed

- Every signed-in person, and every credential minted for one, can read their own notification history, including what was sent to a group or bucket they belong to (notificationOwnHistory.getOwnHistory, moved out of notificationRules).
- WidgetDesign schema (v1) and the viewer.widgets account namespace value for native widgets; resolveReadingDisplay, the one unit and precision rule of a reading
- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered
- A remote layout source key may carry the id of one declared source (sourceId); how the source is reached stays in the command map.

## [0.1.111] - 2026-12-18

### Changed

- A media player's role commands, sources and power style are the new media-player-commands cap; the remote keeps only its layout link, and remote.listCommands is removed
- The watch notification history: a device credential reads its own delivered notifications through notificationRules.getOwnHistory

## [0.1.110] - 2026-12-18

### Changed

- Device tile sections: each room carries its icon
- Two-way audio: tiles, the watch live answer and the live-view grant carry a talk flag, drawn from the intercom binding the talk plane refuses by
- device-tiles.getDetail and hero-layout.getDetail: a device's whole hero (facts, badges, rows, controls) for small surfaces
- deviceTiles.runControl and hero-layout.resolveControlCall: run any control of a device detail through the model's own call
- callGuarded: a lock or alarm call is guarded whatever device exposes it

## [0.1.109] - 2026-12-18

### Changed

- A stored composition that lacks a command for a method a cap gained in a release (media-player sendKey) is planned and refuses only that method, instead of going offline
- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).
- A notifier group can be posted to by a scoped token or a per-group magic code, with an optional image URL

## [0.1.108] - 2026-12-18

### Added

- listNotificationTargetsFrom reads the notification targets from a given instance source.

## [0.1.107] - 2026-12-18

### Changed

- Notification groups gain colour and image look fields; the shipped-preset image method is removed

## [0.1.106] - 2026-12-17

### Changed

- A device removal hook can now move what it holds from one device onto another (re-point), with a shared hook for exporters
- The notification-groups capability gains the group look-image methods (upload ticket, https import, crop, preset, clear)
- The media-player capability can carry a cast load (start position, subtitles, audio track, title and image) and report the formats a player accepts
- The media-player capability can carry a cast load (start position, subtitles, audio track, title and image) and report the formats a player accepts; the subtitle track type is exported
- media-player: the accepted-formats schema and type are exported
- A new media-cast capability: start a library item on a media-player device and follow it
- Media-player status gains idleReason (why an idle receiver went idle); media-cast refuses audio-track and receiver-unavailable
- Media players take navigation and transport keys by remote role (sendKey, listKeys) and the remote vocabulary gains the four colour keys

## [0.1.105] - 2026-12-17

### Changed

- A personal-device report carries locations, a batch of 1 to 500 fixes, instead of one location; device-history gains recordCapSamples
- An action now has a run mode like an automation (default: a new run interrupts the one in flight) and any numeric step input can be bound to a number variable of the action; waits take a unit
- Added the notification-groups capability: post to a notifier group, read its post history, and a catalogue of look presets

## [0.1.104] - 2026-12-17

### Changed

- A watch's talk session now lasts up to 10 minutes (was 60 seconds); the 5-second idle stop is unchanged.

## [0.1.103] - 2026-12-17

### Changed

- The watch live session response carries an optional audio url (HLS audio-only playlist) when the camera has sound

## [0.1.102] - 2026-12-17

### Changed

- Watch talk protocol (planning#1282): the talk plane's session, audio and refusal schemas, and a 'talk' device gate for data planes

## [0.1.101] - 2026-12-17

### Changed

- A notification attachment may carry its size in bytes (sizeBytes), absent when unknown.

## [0.1.100] - 2026-12-17

### Changed

- Pairing a watch: new personalDeviceApp createWatchPairing and cancelWatchPairing methods, and a watch surface on the device token mint.

## [0.1.99] - 2026-12-17

### Changed

- Device tiles: a device or a camera's linked action is one small card (glyph, state, one primary action, two controls) the notification, watch and widgets draw; the device-tiles capability lists them and runs an action as the caller
- The stream-broker capability gains offerJpegRelay (a node offers its JPEG picture of a camera to the hub as a node stream)
- A data plane can declare deviceGate 'live-media': the hub then serves it only to callers a WebRTC live view would serve, per camera and per request.
- Watch live-image protocol (session, frame, refusal wire) exported from the client entry; the getJpegLiveGrant method and its schemas are removed
- Device tiles: ifChangedSince is an opaque revision string, a linked action's tile is stamped with its link record

## [0.1.98] - 2026-12-16

### Changed

- The WebRTC session debug answer carries the receiver's bandwidth estimate (receiverEstimateKbps)

## [0.1.97] - 2026-12-16

### Changed

- New artifacts capability and artifact types: the protected image store addons keep a record's images in: ids, a read policy, and writes limited to the owner or an admin
- Device controls in a notification now carry the same icon as the device panel
- The live view opened from a notification can talk back on a camera with two-way audio, when you may talk on it
- The app learns the hub's public address for notification media at registration, so pictures load on the lock screen away from an https connection

## [0.1.96] - 2026-12-16

### Changed

- App push contract: rule buttons are codes, media and live view are addressed by delivery id for the device credential; signed links for app pushes are gone
- A notifier group member no longer has a content filter (event kinds / classes); every member receives what its other conditions allow
- A send result can report 'skipped' (accepted, deliberately not sent); the personal-device-app capability gains listMyGroups and setGroupMute; the mute interpreter is shared as muteAt

## [0.1.95] - 2026-12-16

### Changed

- A notification group with no icon or image sends no sender face: the phone shows the app icon and the plain title

## [0.1.94] - 2026-12-16

### Added

- Notification quick controls can list the hidden linked devices and actions (`camera-controls.list` `includeHidden`), and a camera's linked actions can be hidden from the notification (`notificationHiddenActionIds` on the action links).

## [0.1.93] - 2026-12-16

### Changed

- The phone app can ask for a fresh extension credential when its slot is empty or the credential was refused as expired or rotated, so its notification extension recovers on its own.

## [0.1.92] - 2026-12-16

### Changed

- A phone's native extensions get a device-bound credential: new device-extension scope, device-token mint and revoke methods, and a phone-locked refusal for guarded camera controls

## [0.1.91] - 2026-12-16

### Changed

- The linked-devices slot value and LinkedDevice carry the per-camera Show in notification choice

## [0.1.90] - 2026-12-15

### Changed

- remote: holdStart, holdRenew and holdStop let the hub repeat a held key at the protocol period; a binding may set holdPeriodMs
- The {{item}} template variable is available in scheduled summary templates

## [0.1.89] - 2026-12-15

### Changed

- Notifications gain a typed action form and a push-action method on the notification rules capability.

## [0.1.88] - 2026-12-15

### Changed

- A camera's JPEG live picture can be requested as a signed, expiring link (cameraStreams.getJpegLiveGrant) for surfaces that cannot run WebRTC.
- Notification categories gain Home; System is shown as Admin with a gear icon, and Detections no longer carries an icon
- Notification snooze buttons now default to 30 minutes, 2 hours and 24 hours when a rule does not choose its own

## [0.1.87] - 2026-12-15

### Changed

- A notification bucket can be muted until a chosen time, not only forever; the mute lifts by itself

## [0.1.86] - 2026-12-15

### Changed

- New audit-source collection capability (listAudit) and hub audit capability (list): one audit record merged on read from the rows each owner keeps

## [0.1.85] - 2026-12-15

### Changed

- Composition aggregates can require every member (complete), round, and publish labels; a cover group carries a cover feature with the mean position and tilt
- New lock-credentials capability: a lock's users and their PINs and other credentials (list, create, rename, enable, delete, set or clear a credential)
- New lock-guest-access capability: temporary guest PINs on a lock, created, listed and revoked by schedule
- A notification rule can be limited to who operated a lock (a user, or the way: keypad, fingerprint, app) through two new conditions, lockUsers and lockMethods; text variables lockUserName and lockMethod name who and how
- An automation's device-becomes leaf on a lock can filter by who operated it (principal: users, methods) and hands the run principalName, principalMethod and principalUserRef

## [0.1.84] - 2026-12-14

### Changed

- A self-test push can be sent as if posted to a notification bucket, so the phone shows that bucket's identity
- Personal devices can ring their own phone as a test doorbell call (sendSelfTestCall)
- net-hosts gains listMyShells and closeShell, so a person can see and end the terminal shells the hub holds for them

## [0.1.83] - 2026-12-14

### Added

- Notification rules: onSchedule.verbatim and an applianceCycle condition (minDurationSec, minEnergyKwh)

### Changed

- system.info gains an optional serverVersion and AppInfo an optional addonVersion
- Object-array form columns accept kind copy.
- New PublicHubAddressesSchema for auth.getHubAddresses.
- PublicHubAddresses documents that hub id and version, like the LAN origins, are answered only to LAN callers.
- net-reach gains protocol-neutral share methods (list, stat, mkdir, rename, remove, offers, write with create or replace, probe); net-files gains mkdir; testConnection takes an optional protocol.
- net-files gains the transfer methods (startTransfer, listTransfers, resolveConflict, cancelTransfer, retryFailed, dismissTransfer)
- net-tools capabilities gain the SMB share arm, shareBackends, retryShareBackend, tcpProbe and listReachNodes.
- A device whose only capabilities are diagnostic (battery, link, resync) is no longer offered as a pick; an unknown capability list keeps the old answer
- A device whose only capabilities are diagnostic (battery, link, resync) is no longer offered as a pick; the hub reports it per device (`DeviceInfo.hasFunctionCap`) and an unknown answer keeps the old one
- A device whose only capabilities are diagnostic (battery, link, resync) is no longer offered as a pick once the device has been probed; the hub reports it per device (`DeviceInfo.hasFunctionCap`), and a device that has not been probed keeps the type-based answer
- A device whose secret was lost from the keychain is now built anyway, shows the secret as not set and reports it needs credentials, instead of failing to restore
- An integration instance can state what its provider refuses (allows: edit, delete), so lists stop offering actions the server rejects.

## [0.1.82] - 2026-12-14

### Added

- A discovered camera can carry a 'may be multi-lens' hint (a container with one camera per lens once added)

## [0.1.81] - 2026-12-13

### Added

- alertLevel sorts every alert into running, important or informational; a failed operation is always important
- Device-grouping predicates (isStructuralContainer, isGroupingDevice, isPickable, hasOwnStateType) answer the container questions in one place
- A notification carries a category (alarm, detections, media, system), and the Dominevo target offers recipient audiences: everyone, admins only, whoever sees the device
- New pipelineExecutor.getActiveModelDownloads method: which model downloads a node is running

### Changed

- A viewer test push that asks for the live view now carries a live view link, like a rule notification
- net-hosts: new updateShare method; a share's kind and protocol are one protocol field

## [0.1.80] - 2026-12-13

### Added

- The client entry exports the notification bucket target id helpers

### Changed

- Notification bucket glyphs alarm and door now draw an icon
- The client barrel also exports bucketIdOfTarget.

## [0.1.79] - 2026-12-13

### Added

- A notification-buckets capability and the bucket shapes (system and personal buckets, grants, per-person state)
- Notification buckets: external posts are recorded and shown in the History; https-only click links; new error codes

## [0.1.78] - 2026-12-13

### Added

- Event media can carry an audio kind, with typed reasons when it is omitted, and a rule can ask for the event audio

## [0.1.77] - 2026-12-13

### Added

- Node streams: types and bounds for a duplex byte session between nodes, opened through the hub
- Added the internal node-streams capability (open an offered node stream) and the caller stamp it reads.
- net-reach gains sshOfferShell, sftpOfferDownloadStream and sftpOfferUploadStream so a hub can reach a host through its node

## [0.1.76] - 2026-12-12
### Changed

- A notification group member still delivering is reported as pending instead of failed

## [0.1.75] - 2026-12-12

### Added

- A share link can carry camera controls (new camera-controls capability): list and run a camera's linked actions and devices

## [0.1.74] - 2026-12-12

### Changed

- IR library: Flipper IR files that open with comment lines (or a BOM) before the Filetype header are now read instead of rejected as not an IR file.
- net-hosts and net-files methods are per-person (net-tools.use feature, caller required); net-tools.browse, checkOffers and probePorts are removed; data planes carry the verified user id header

## [0.1.73] - 2026-12-12

### Changed

- net-files gains listProtocols and a share may carry an optional protocol (sftp)

## [0.1.72] - 2026-12-12

### Fixed

- A notification carries the id of the outbox row that delivers it, so a group recognises a retry of one delivery and never confuses two.

## [0.1.71] - 2026-12-12

### Changed

- A notification rule on consumable events can now name which consumables it speaks about, or leaves out, so one rule can report only food and water while another skips them

### Fixed

- A secret setting an addon no longer declares is ignored at boot instead of logging 'secret unavailable' errors on every start; its stored marker is left untouched.

## [0.1.70] - 2026-12-12

### Added

- The media library can search TMDB series by title (searchSeries), marking the ones already followed.

### Changed

- Added readingValueOf, the number a device-reading gate compares, read under the same freshness rule as the gate.

## [0.1.69] - 2026-12-12

### Changed

- Notification rules can carry a numeric device gate (deviceReading), for example only while the rain rate is above a floor; an unreadable or stale reading never passes
- Notification rules gain a deviceReading condition catalog entry: fire only while another device's number compares true
- media-library capability: new movieDestination and lookupMovies methods

## [0.1.68] - 2026-12-11

### Added

- Season and holiday site modes: a system setting, and a modes clause on time windows and notification schedules
- Followed series and movies carry their library poster path
- Notification rules can have a sensorDwell condition: a sensor staying open, closed, on or off for a set time

### Changed

- net-hosts gains testConnection and net-reach file entries carry permissions
- The energy balance and counter-total derivation moved to @dominevo/types so the device card and scheduled reports share it
- New internal live-view-link capability and a live-grant notification attachment type
- A notification schedule window accepts endMinute 1440 (the end of the day), so a window can cover the whole day

## [0.1.67] - 2026-12-11

### Added

- The phone test push can carry an image, a gif or a video of a chosen camera, and says per kind why one was left out

### Changed

- Added the ir-library capability and the irLibraryFile setting of a remote
- Unraid broker kind: the state payloads, topics and action payload of an Unraid server served as a broker instance are declared here, each state carrying the time it was polled
- The IR library source entry carries the file format its files use.

## [0.1.66] - 2026-12-11

### Added

- The attachment type `live` (a watch-only live page) is accepted and never downloaded; every notifier kind drops it today, and delivery from real notifications comes later
- Button and knob presses are recorded: each press is a row of the device's Interactions list, and a fast run of the same event (a knob turn) is one row with a count

### Changed

- Capabilities for Net tools: net-hosts, net-files and the node-hosted net-reach connector
- Network files: rename, delete and upload methods, and a read-only browse feature a viewer role can hold
- Device adoption refuses an empty integrationId or addonId
- Device adoption refuses an empty integrationId or addonId
- Hardware slots (gpu/npu/coral/nvidia) are read in one compat adapter that turns them into compute units; every other reader asks the units (planning#1002 P5a)
- The rule editor's tab model also names the tab of each field both editors author (NC_RULE_EDITOR_COMMON_FIELD_SECTION)
- Automations and linked triggers can start from what a camera hears: picked sounds (with an optional minimum score), a loudness threshold in dBFS, or either
- createUser and updateUser refuse the retired allowedDevices and allowedProviders fields with an error naming userManagement.setUserAccess; a user record no longer carries them
- createUser and updateUser refuse the retired allowedDevices and allowedProviders fields with an error naming userManagement.setUserAccess; a user record no longer carries them Intended widening: a non-admin is now notified for every device their access scopes let them see (the old per-user map could narrow it); an `{addon: '*'}` map is frozen at the devices that exist today, later devices need a new grant.
- personal-device-app gains sendSelfTestPush: a signed-in user sends a test notification to a phone they own (protected, rate-limited).
- Doorbell call list: a doorbell can ring chosen users and phones as a call, a notification or both (the doorbell-call capability and its device form; the phone app registers a call token and answers or declines a ring).
- doorbell-call: each candidate says whether it can be rung as a call (canBeCalled)
- A signed-in user who is not an administrator can read the hub's public endpoint (localNetwork.getRoleEndpoints with roleId publicEndpoint); the internal, app-connection and notification-tap roles stay unreadable there.

## [0.1.65] - 2026-12-10

### Added

- media-library: new getPlaybackLinks method mints signed, expiring links to an item's video and subtitles for players that cannot send a credential
- Brightness gains stepBrightness (brighter, dimmer, change by) and fan-control gains toggleOscillating; a refused step names the unknown state instead of guessing
- Internal: code comments cite the renumbered heat pump decision (D1152); no behaviour change.
- The Motion Sources option for a device that reports it is working now reads "While the device is working"
- A Send notification step of an automation or an Action can carry up to three buttons, each running one device command on a tap (planning#1102).

### Changed

- Notification rule templates now offer the climate window-open event to the viewer (viewer 0.1.58 understands it).
- One exported composition, withStoredSystemEventForm, gives a system rule its stored form (recovery classes and delivery modes)
- ncPackageDeliveryProblem states why a package class on a track delivery can never fire
- A notification-rule schedule window may carry a sunrise/sunset range (between) with its clock minutes as the fallback.
- Desktop viewer bridge gains cancelAuthSession; a sign-in timeout reports failed with reason timeout
- An addon manifest can declare its data folders with a backup policy (never, optional, always); backup.listLocations lists the optional ones and backup.trigger takes dataFolders to carry them.
- media-library capability: follow takes kind series|movie, and listFollowed, wanted and calendar answer series and movies told apart by kind.
- setLocation is documented as legacy over areas
- Mesh node diagnostics carry unreadReason, saying why a node has no figures
- A linked trigger can send the commanded device any vocabulary action it offers, with its args (a button press, a fan oscillating, a brightness level); only switch.on can be held on for a time
- Added a read-only "what refers to this device" query (deviceManager.getDeviceUse), answered by each addon that holds references to a device
- Settings forms can declare a node-path field: a folder on a node's disk, picked by browsing it.
- event-emitter gains the double-press opt-in (getOptions and setSettings, shown as a device setting)
- Device runtime state accepts a write filter per cap, used to keep a held press out of the event-emitter slice

## [0.1.64] - 2026-12-08

### Added

- Personal-device app capability gains registerPush, updatePush and unregisterPush for relay-based push, plus a personal-device.push-changed event

## [0.1.63] - 2026-12-08

### Changed

- webrtcSession.handleOffer takes server-injected clientNetwork facts, getSessionState reports connectFailure, and zero viewport hints read as absent.
- A Customize trigger's limit is now one condition tree (time, device states, any mix); existing time-window and device-state limits are migrated at start
- A shared same-origin path rule for post-login next targets.
- stream-broker lists the recent WebRTC connect failures with their cause (listRecentWebrtcConnectFailures)

## [0.1.62] - 2026-12-08

### Changed

- Viewer bridge API 3: appVersion, updateStatus, onUpdateStatus and installUpdate for the desktop viewer
- Viewer bridge: prepareHub reports a held certificate that no longer matches as pin-mismatch, apart from declined
- The generated API types carry auth.onboardingStatus and auth.createFirstAdmin
- getNodeInferenceDevices rows carry an optional stored flag: whether the enabled bit comes from a stored entry or only from the derived default
- isClusterApplicableAddonUpdate: the one rule for which addon updates the cluster update applies
- The daylight sensor rule needs the new condition to hold for the whole dwell (minDwellMin), so a single stray 0 lx reading no longer flips day to night.
- New personal-device-app capability: the Dominevo app registers its own device and reports its position, battery and network as the signed-in user
- Personal devices: network-link also applies to a personal device, and a personal-device-app error code for an installation that already has a device.

## [0.1.61] - 2026-12-08

### Changed

- Desktop viewer bridge API 2: openAppView, setAppViewBounds, closeAppView and onAppViewState for framed hub apps
- The device-ops removeDevice method is internal: it is no longer in the API, the generated hooks or the method access map

## [0.1.60] - 2026-12-07

### Changed

- Added the read-only lookupSeries method to the media library capability.

## [0.1.59] - 2026-12-07

### Added

- user-management gains renameUser and transferBreakGlass (generated hooks and proxy updated)

## [0.1.58] - 2026-12-07

### Added

- media-library capability: follow, unfollow, listFollowed, wanted, calendar, destination and rescanPath (admin) for series the household follows
- Added the ComputeInventory contract (units with kind, vendor, openable, evidence) and hardwareInfoFromInventory

### Changed

- Homematic and Dreame faults carry catalog keys, so a notification words them in the operator's language
- media-library capability: wanted episodes carry an absolute number, new followEpisodes (admin), follow accepts a tvdbId
- The accelerator views (supported runtimes, UI device list, node default, dispatch enumeration) now read one availableDevices answer computed from the compute inventory and a runtime-to-unit rule table; their results are unchanged
- A node's runtime and device lists now come from one rule: a Coral that does not open or an NVIDIA card without CUDA no longer hides the OpenVINO CPU target, CoreML is offered on Apple Silicon only, WebGPU needs an opened adapter, and an Intel NPU is used even without an iGPU
- An Intel iGPU node no longer lists the OpenVINO CPU target as a choice; an operator pin on it keeps dispatching while the host opens it, and an unopenable pin stays absent

## [0.1.57] - 2026-12-07

### Changed

- Every notification target form has a Max concurrent deliveries field (empty = unlimited).
- OSD manager: virtual layer methods (setVirtualLayer, removeVirtualLayer, getVirtualOsd) and the osd.virtual-changed event.
- The `update` status gains `updateAvailable`, set through `hasFirmwareUpdate` (both versions known, neither 0.0.0, and they differ); `updatable` now means only "supports firmware updates", so a rule or automation that wants "an update is available" must use `updateAvailable`
- media-library listRecentlyAdded entries carry reason (new / newEpisodes), newEpisodeCount and targetEpisode
- media-library: albums and videos (new item kinds, listVideos, listAlbumVideos)
- A create of an NVR / Home Hub integration can answer that the typed address was a standalone device added to another integration (integration-instances redirectInstance)
- An OpenVINO CPU device is enumerated only on an x64 node with no accelerator, and a model build can be marked last-resort

## [0.1.56] - 2026-12-06

### Added

- Input helper spec (toggle, number, select, text, date/time) with named write refusals

## [0.1.55] - 2026-12-06

### Changed

- A climate left running with a linked window open is a device-events notification kind (climate-window-open) a rule can pick

## [0.1.54] - 2026-12-06

### Changed

- A new device event, climate.window-open-while-running, is raised when a climate runs too long with a linked window contact open.
- Media library: a season now carries its own poster, and a continue-watching entry says when it is the next episode of a finished one.

## [0.1.53] - 2026-12-06

### Changed

- Device selectors, grants, action targets and device search can name an area; a parent area includes its sub-areas.
- A cap history field can keep its raw points longer and skip rollups (location latitude/longitude: raw for a year, never averaged; wind bearing, dishwasher and consumables remaining: never averaged)
- A climate can keep window contacts and an alert threshold per device (new climate-window capability).
- MediaItemDetail carries intro and credits markers for episodes

## [0.1.52] - 2026-12-06

### Changed

- Areas: a recursive area model and one inclusion function (an area includes everything inside it)
- Areas: the device manager lists, creates, edits, deletes and assigns areas (an area can sit inside another); devices carry an areaId
- Device selectors, grants, action targets and device search can name an area; a parent area includes its sub-areas.

## [0.1.51] - 2026-12-06

### Changed

- The addon page section doc comments name the Cameras, Connections and System groups

## [0.1.50] - 2026-12-05

### Changed

- A data-plane endpoint can declare websocket: true with an upgrade handler, and frameable: true for HTML the hub frames

## [0.1.49] - 2026-12-05

### Changed

- A personal device (phone, tablet, e-reader, watch) is now a device type with battery and presence
- A notification action can carry a direct unlock variant, and notifier kinds declare whether they can demand a phone unlock
- A places capability: named places with a radius, plus the map source

## [0.1.48] - 2026-12-05

### Changed

- A device can have an owner (deviceManager.setOwner); an owned device is visible only to its owner, admins and the users it is shared with
- Every notification target has an owner: the creator, stamped by the server (an admin may name another user, a user never sets it)
- A notification target created without a session is owned by the break-glass admin (the instance door takes a breakGlassAdmin resolver)
- One notification-target builder: every notify-* provider's targets are caller-scoped and owner-stamped (buildNotificationTargetInstances / notificationTargetParts now take an ownership argument; buildUserScopedNotificationTargetInstances is removed).
- buildNotificationTargetInstances takes an optional userScoped flag (default true); a provider whose targets only an admin manages passes false and its targets are still owner-stamped.
- A bare create (or an owner hand-over) of a notification target no longer runs the kind's save rule: the owner stamp is not a form save.

## [0.1.47] - 2026-12-05

### Added

- New generic sharing capability: a resource's owner or an admin can share a device or notification target with other users.

### Changed

- A network page can rename a node (meshRenameNode), optionally in the external system it is mirrored to.

## [0.1.46] - 2026-12-05

### Changed

- SafeUser carries hasPassword, email, displayName, disabled and breakGlass

## [0.1.45] - 2026-12-05

### Changed

- The slim client entry exports the notification rule, snooze, taxonomy, target-kind and tag schemas and constants a client bundle needs, plus the locale list.
- Media library capability gains searchElsewhere (titles outside the library with the subscribed streaming services)
- A user record can now have no password, an email, a display name and a disabled flag; one admin is marked break-glass and cannot be disabled or deleted while it is the last.

## [0.1.44] - 2026-12-04

### Changed

- Imported calendars: a shared CSV / Excel table parser and the importCalendarEvents capability method

## [0.1.43] - 2026-12-04

### Changed

- A person with granted access previews as able to operate their devices but never to create or delete them, and curating track flags and relations is admin only
- New pipelineAnalytics.setTrackFavourite lets any person who can use a camera favourite a track; the other track flags stay admin only

## [0.1.42] - 2026-12-04

### Changed

- Capabilities can declare features, and cap methods name the feature a person needs; the viewer app's face, plate, scene, retrain and media-library methods now name features instead of an addon
- Effective-scope summaries and the access model carry features instead of per-addon app grants.
- The device remote is now available to every viewer by default (feature device.remote, revocable per person) and its button layout is read through remote.getLayout.

## [0.1.41] - 2026-12-04

### Changed

- A person's access is now a list of grant items (a device, all devices, an addon's app) instead of a viewer row with named features; setUserAccess replaces setUserScopes

## [0.1.40] - 2026-12-04

### Changed

- MediaItemDetail carries trickplay (status and the WebVTT index path)

### Removed

- Removed every hub data migration and the migration-only helpers; the engine stays, and old ledger rows for removed migrations are inert

## [0.1.39] - 2026-12-03

### Changed

- An app can now be a React Native plugin (entry kind rn-plugin) that the viewer downloads from the addon and runs.

## [0.1.38] - 2026-12-03

### Changed

- Internal: the admin-scope helper is no longer exported; authorization asks authorize()
- Media library capability: items carry chapters and external subtitles
- An addon can declare snoozeKey on an event kind: the payload property that names the subject its notifications' snooze buttons silence

## [0.1.37] - 2026-12-03

### Changed

- media-library: watchlist (listWatchlist, setWatchlisted) and item details with cast (getItemDetails)

## [0.1.36] - 2026-12-03

### Added

- Egress routes: the new egress-routes capability (routes, runtime, acquire) for VPN and proxy exits

### Changed

- The server default language can now be any language the library catalogue is translated into, not only the interface languages

## [0.1.35] - 2026-12-03

### Changed

- media-library read methods accept an optional language
- system info reports the default language as unknown (null) when it could not be read

## [0.1.34] - 2026-12-03

### Added

- The API types include the three sign-in approval methods (approve a sign-in from another device).

### Changed

- Schema field editable-array gains reorderable and fixedRows options

## [0.1.33] - 2026-12-03

### Changed

- Added MediaEpisodeSummarySchema: mediaLibrary.listEpisodes episodes carry their overview
- Addon routes and custom actions can declare a viewer tier; a non-admin viewer account reaches only what is declared viewer (route access and custom action auth gain 'viewer').

## [0.1.32] - 2026-12-02

### Changed

- Each exposed device of a device-export target can carry its own pairing block

## [0.1.31] - 2026-12-02

### Added

- llm capability: provider catalog, providers (list, save, delete, test) and per-model defaults on the model listing

## [0.1.30] - 2026-12-02

### Changed

- Addons can declare their own connection kind of the hub address palette (address-role-source); the hub address book lists them with their flags.
- devicePath is the single builder of the device page URL
- AI-assisted drafting: a new ai-actions capability and a staged slot-filling draft runner for automations and notification rules

## [0.1.29] - 2026-12-02

### Changed

- The device-export unexposeDevice call takes an optional forgetPairing flag; without it an unexpose keeps the external pairing.
- device-export: unexposeEntity takes the optional forgetPairing flag, like unexposeDevice

## [0.1.28] - 2026-12-02

### Changed

- Added the media-library capability and the media viewer feature, for the self-hosted series and movies library

## [0.1.27] - 2026-12-02

### Changed

- Notification templates now offer the addon-event variables to the app as well (the app understands them since viewer 0.1.18).

## [0.1.26] - 2026-12-02

### Changed

- A notification snooze can silence one value of an addon event's payload, for a bounded time

## [0.1.25] - 2026-12-02

### Changed

- Mesh join state carries an optional list of recent join steps

### Removed

- The device-mesh capability, its join-progress event and the MESH_SCAN_TIMEOUT_MS constant are removed; the mesh schemas stay as plain types.

## [0.1.24] - 2026-12-01

### Added

- Added the mesh page protocol: custom actions and a scan tracker an addon uses to serve its own network page

## [0.1.23] - 2026-12-01

### Added

- An addon can declare its own event kinds (defineAddonEvents, emitAddonEvent); a declared kind can trigger a notification rule

### Changed

- The network-link capability now covers Thread and Zigbee links, with the raw link quality (lqi) and the device the node reaches the network through (parentDeviceId)
- Provider fault and consumable words carry a catalog key, so a notification words them in the recipient's language

## [0.1.22] - 2026-12-01

### Changed

- A bundled addon now finds the framework translation catalogs next to its own build, so notification nouns stay translated

## [0.1.21] - 2026-12-01

### Changed

- The addon entry exports the capability definitions an addon registers providers for, so an addon outside the repo no longer imports the full barrel.

## [0.1.20] - 2026-12-01

### Changed

- AddonPageDeclaration gains an optional utilitiesCss, and the page list carries its versioned utilitiesCssUrl
- New addonSettings.listSettingsIndex method: the searchable index of system and addon settings

## [0.1.19] - 2026-12-01

### Changed

- Customize kinds gain a provider kind and a stamp that may say it is not needed.

## [0.1.18] - 2026-12-01

### Changed

- Groundwork: capability and vocabulary wording can be translated from catalogs shipped with the package (no visible change yet).
- Vocabulary texts are read through one VocabText reader (no visible change)
- Capability vocabulary texts are English on the cap and Italian is read from the framework catalogs; a text is a catalog phrase instead of an inline pair
- State words and event-kind names now read from the vocab catalog; stateLabel and eventKindLabel take an optional catalog lookup
- Remote key names and the built-in remote component names read from the vocab catalog; remoteRoleLabel takes an optional catalog lookup
- Sensor transition sentences ("starts" / "finishes") read from the vocab catalog
- Event category labels are read from the vocab catalog instead of inline pairs
- Device template catalogue descriptions, examples and time-pattern labels are read from the vocab catalog
- Source clock-field labels are vocab catalog entries
- Hero texts (device card and row labels, actions, states) are now read from the vocabulary catalog per language; the wire the apps receive is unchanged
- Framework catalogs are located once per process instead of on every text, and a stale translation can be listed (frameworkCatalogDropped); a doorbell with one ring reads 'squillo' in Italian
- The bilingual pair type (VocabL10n) and the t(en, it) helper are gone: every vocabulary text is English plus catalog data, and VocabLocale is now an alias of Locale

## [0.1.17] - 2026-12-01

### Changed

- AddonDataPlane gains proxy() and AddonDataPlaneProxyOptions
- Capability wording is English on the capability and its other languages are catalog data (caps and vocab catalogs shipped with the package); a translation whose English source changed reads English until it is redone.

## [0.1.16] - 2026-11-30

### Added

- A device can now confirm or clear one of its faults through the new error.acknowledgeFault method; devices that cannot answer unsupported.
- A fault type can declare itself acknowledgeable; a device fault notification offers Confirm only for those.
- Customize kind registry types (kinds, pieces, gaps, spec shapes) now live in @dominevo/types
- Customize: Used by helpers for the stored records that read a device (compositionUsages, withoutUsage)

### Changed

- A manifest row can carry a nameKey, which the hub swaps for the translated addon name

## [0.1.15] - 2026-11-30

### Added

- Added the desktop viewer bridge types (window.dominevoDesktop)

### Changed

- DeviceBindingEntry no longer has a kind field; the generated API drops the three unused device-capability override methods
- Added isWrapperBinding and the collectionSource field on device binding entries
- The pipeline runner, stream parameter, cluster step and instance-link settings carry catalog keys, with Italian
- The cluster model steps declare catalog keys for their label and description.

## [0.1.14] - 2026-11-30

### Changed

- App icons are now a glyph or an image the providing addon ships (breaking: the plain string form is gone)
- user-passkeys: listPasskeys reports rpId and status per passkey; new previewRpIdChange read.

## [0.1.13] - 2026-11-30

### Changed

- localNetwork.rotateLocalCa capability method (operator-triggered local root rotation).
- The list of languages is read from one registry instead of being repeated; no behaviour change.
- A web viewer on another origin can sign in through the hub: the app sign-in flow accepts an allow-listed https callback.

## [0.1.12] - 2026-11-30

### Changed

- mDNS hub advertisement keys for the LAN http and public addresses

## [0.1.11] - 2026-11-30

### Changed

- A new event, integration.instances-changed, announces an instance created, deleted or updated

## [0.1.10] - 2026-11-29

### Changed

- Automations keep their stable-id map in memory and re-read it only when a device is added, removed or changed, instead of reading the whole device listing every 15 seconds

## [0.1.9] - 2026-11-29

### Changed

- Source comments now cite the viewer checkout at viewer/ instead of its previous path (no behaviour change)

## [0.1.8] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.7] - 2026-11-29

### Changed

- A Zigbee mesh Scan no longer fails after 60 seconds on a large network.

## [0.1.6] - 2026-11-29

### Changed

- A single locale registry (en, it) now backs the page and catalog language schemas; user accounts can carry a profile language
- device-mesh: nodes carry identity and an image reference, availability can be unknown (null), and getNodeDiagnostics can address any node of the mesh by nodeKey

## [0.1.5] - 2026-11-29

### Changed

- device-mesh gains getFeatures, openJoin (with a secret join credential), getJoinState and removeNode, plus a join-progress event
- A method argument a capability schema declares secret can be masked for logs and errors (redactZodSecrets)

### Fixed

- The portable Python on Linux now repairs its pip scripts when the data folder is moved or renamed, as it already did on macOS, so the detection group starts again after a move.

## [0.1.4] - 2026-11-29

### Changed

- fan-control: oscillation axes report minSpan, and the horizontal and vertical angle and sweep bounds are scene actions

## [0.1.3] - 2026-11-29

### Fixed

- Portable Python on macOS keeps working after the data folder is moved (the interpreter stub and pip scripts no longer embed an absolute path).

## [0.1.2] - 2026-11-29

### Changed

- The Dominevo app link and the hosted viewer are now viewer.dominevo.app.
- Credential sessions list last use: address, client and use count (never used reads as never)

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- The browser entry no longer pulls Node built-ins: egressTranscodeSharingKey, calendarRecordId, moveCalendarIdsToRecords and resolveModelsDir now come from @dominevo/types/node; the protected BaseAddon.resolveModelsDir() method is removed (call resolveModelsDir(ctx.nodeDataDir))

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/types, restarting at version 0.1.0.

## [1.2.644] - 2026-11-27

### Changed

- getMotionEvents can return a motionTimeline: the motion region boxes sampled each second over the episode
- device-mesh now derives a Mesh network tab on every device that carries it
- A device-mesh topology now names its network: id, name, technology and channel
- A sensor with two or more readings can have the Ambient monitor role, and an air-quality sensor now lists each of its readings (CO2, VOC, PM2.5, PM10, AQI) as its own measurement.
- A device that is not a sensor but has temperature or humidity bindings now carries its readings in the hero model
- The device-mesh network technology gains zigbee.

## [1.2.643] - 2026-11-27

### Changed

- New device-mesh capability: the radio mesh a device family lives on (topology, node diagnostics, read now, refresh)

## [1.2.642] - 2026-11-27

### Changed

- A heat pump can take its electrical power from the energy system's heat pump reading (Customize source picker).

## [1.2.641] - 2026-11-27

### Added

- Added the jobs ledger capabilities (jobs, job-source) and the jobs.changed event

## [1.2.640] - 2026-11-26

### Changed

- Heat pump status gains working time, heat demand, heat source type, compressor state, a solar circuit entry and each circuit's device id; new controls set a circuit's control type, target temperature and hot-water level temperature; the per-circuit history series is gone (the climate and water-heater children keep theirs)
- Heat pump status gains an hour average: the average thermal and electrical power and the COP over the last step of the lifetime energy counters, for gateways that publish no live power

## [1.2.639] - 2026-11-26

### Changed

- Core blocks no longer carry a placement: they run on the hub, and stored blocks that still hold one load unchanged

## [1.2.638] - 2026-11-26

### Changed

- Cluster detection defaults: rule-v1 recommender and plan/apply contract for the detection stream profile and rate

## [1.2.637] - 2026-11-26

### Changed

- A time can be set as day or night plus minutes after it began (a new 'phase' time kind), and a day/night window can be judged on a light sensor reading

## [1.2.636] - 2026-11-26

### Changed

- Customize: power source, lock door sensor and follow-switch entries now name their kind, and saving linked devices, camera actions or linked triggers refuses a stale write instead of overwriting another edit

## [1.2.635] - 2026-11-26

### Changed

- RtpSource.videoCodec is nullable: an unmeasured codec stays unknown
- appSourceCapability is exported from the light @dominevo/types/addon entry

## [1.2.634] - 2026-11-25

### Changed

- Prices per volume (EUR/L, ct/L) are a reading quantity, so a fuel price can be stored and converted
- Device adoption has an adopt mode (manual or auto), an adopted-by record and an offered or withdrawn state

## [1.2.633] - 2026-11-25

### Changed

- A device's construction status is marked as a presumption (unknown) until its driver reports

## [1.2.632] - 2026-11-25

### Changed

- A notification rule button can require a confirmation: the tap opens a confirm page and only its confirm runs the Action

## [1.2.631] - 2026-11-24

### Changed

- timed-run: setSettings is allowed to whoever may operate the device, and the derived settings form is gone.
- Long-term history now records more readings: the battery camera's sleeping state, presence, charge state, media/vacuum/mower states and a host's temperature
- device-status carries an optional unknown marker for a device its provider has not answered yet
- The sensor model carries every reading in order, the device's own role first, with motion and light as readings.

## [1.2.630] - 2026-11-24

### Changed

- device-adoption candidate metadata carries an optional mac, matched against a scan hit's sourceInfo.uniqueId

## [1.2.629] - 2026-11-24

### Changed

- A timed run (on for N) is offered on every device that has a switch, not only heaters and pet fountains

## [1.2.628] - 2026-11-24

### Changed

- Settings forms can declare a time-window field (type: 'time-window'), stored as a TimeWindow.
- TimeWindowDraftSchema: the shape a time-window editor holds while editing (a day list may be empty)
- Apps for the viewer shell are declared through the app-source capability and listed, filtered by role, by the apps capability.

## [1.2.627] - 2026-11-24

### Added

- An automation step can hold a device on for a time: it turns off only what it turned on, a new event restarts the time, and the hold survives a restart. The linked trigger gains motion and camera-detection sources and a time window; the "Motion → light" template is retired.

### Changed

- device-manager gains the admin method repairMigrationSecrets; migrateDevice reports the secret scopes it exchanged.
- The source-restart event carries urlChanged and kicked.
- Rooms and tags are records with an id: tagIds on devices, blocks, schedulers, templates and actions, derived read-only location and tags names, and migrations that move existing rooms and tags.
- A capability can declare where a status field's values come from (status.fieldEnums); error.code and the event type use it
- The device-removal-hook documentation now says the implementers are called concurrently.
- A camera that just moved to a pipeline node now stays there for at least 10 minutes, so on-motion cameras stop hopping between nodes every few seconds
- A switch kind carries its own run limit (heater 3 h, pet fountain 5 min, siren 10 min), shared by timed runs and on-for holds.
- A daily time window is one model: clock or sun range across midnight, day/night presets and weekdays, judged by one evaluator
- A duration settings field kind: one number stored in the declared unit (ms or s)
- A notification schedule and a recording band read their clock window through the one shared time-window evaluator; behaviour is unchanged
- A clock time window is judged on the wall clock: both passes of the hour a fall-back change repeats match, and a window inside a skipped spring-forward hour stays empty
- A clock-range automation window now reports its next change at the real wall-clock boundary on a daylight-saving change day, so it re-evaluates on time

## [1.2.626] - 2026-11-22

### Added

- Notifier group members can be a fallback for an earlier member and can filter by event type and detected class
- linkedTriggerParamsOf reads a linked trigger's stored values back into its typed parameters

### Changed

- Wake-on-LAN helper: a pure magic-packet builder and a UDP sender for addons that wake a device from their own node
- History series can be recorded in metres (unit m), for distances such as an odometer
- Consumables: a remaining life can be a distance (metres), e.g. kilometres to the next service
- New device roles: lock-vehicle, climate-vehicle (a car's lock and cabin climate) and media-player-tv
- A new Vehicle device type, with a car icon, that can carry lock and climate accessories
- A new location capability: the raw GPS fix (latitude, longitude, accuracy, heading, speed) any device can report, recorded in the device history
- A new vehicle capability: odometer, range, doors, windows, tyre warnings and 12 V battery of a connected car, read-only, with an optional admin refresh
- The Buttons → devices built-in automation template is retired: a button press that commands a device becomes a linked trigger on that device
- Device transitions: stored outcomes are ok or failed; the notification command outcome filter follows.
- The automatic public endpoint keeps the public tunnel address it last resolved to while the tunnel row is absent (boot, a restarting tunnel); a role's source can now read auto-remembered
- An addon that builds an instance helper after its migrations ran no longer re-declares a clashing switch migration: the catalogue keeps stable ids and seqs across declarations
- A linked trigger is a built-in automation template: a device is commanded (on, off, toggle) when another device fires an event
- A device fault opens an alert at its own tier (a warning fault is no longer a critical alert), and a failed alert write is retried on the next reading
- A device fault at its warning tier is announced as a device-attention event; a notification rule can filter on fault severity

### Fixed

- A notifier group test is never skipped as already delivered, and the test panel lists every member's outcome (sent, skipped with the reason, failed with the error)

## [1.2.625] - 2026-11-22

### Changed

- A whole capability can be linked to another device's with one link; the per-device group mechanism is gone and getCapLinks is readable by viewers.

## [1.2.624] - 2026-11-22

### Changed

- Every capability method has a description in the API explorer

## [1.2.623] - 2026-11-22

### Added

- The node benchmark has a decode measurement and a per-node capacity verdict: the smaller of decode and detection capacity, naming which one limits.

### Changed

- Capability methods carry a description (the cap's own JSDoc or an explicit option), served by the API catalog

## [1.2.622] - 2026-11-21

### Changed

- classifyCpuModel names the hardware class of a machine from its CPU string, before any hub exists.

## [1.2.621] - 2026-11-21

### Changed

- Default reading format is at most two decimals with trailing zeros trimmed

## [1.2.620] - 2026-11-21

### Changed

- A device capability, or a slot of it, can be served by another device as one whole-capability link; core-blocks reads and migrates them (getCapLinks, migrateCapLinks).

## [1.2.619] - 2026-11-21

### Changed

- A unit entered on a command inside a choose branch, a parallel or repeat body or an else is converted on save like a top-level one
- An action can now hold every step an automation's Then can (notify, http request, probe, wait until, set, stop, choose, parallel, repeat and a call to another action), except a code step; a save that would make actions call each other in a circle is refused.
- Customize specs can declare a source group, so one device can fill several scalar targets of a cap at once
- New notification variable faultsDetail: every active device fault as label (code)

## [1.2.618] - 2026-11-21

### Changed

- Addon bundles now carry only the part of the types package they reach: the types build is tree-shakable (one ESM file per module, pure-marked initializers), which cuts addon heap by 35-75 MB and BaseDevice.state reads a schema-free cap-name table
- Export panels report an Alexa link whose proactive updates are paused as linked, with a push status that can be unknown

## [1.2.617] - 2026-11-21

### Added

- Automations get two new steps, Ping / reachability (TCP probe) and HTTP request, each with an optional expectation and a bounded retry window; runs keep the attempt count and last result.

### Changed

- Automation rows "a device fault is raised" and "a device has a fault" match a device's whole fault list.
- A fault condition in a draft must name an existing device that serves the error cap, and a fault trigger offers the fired code as a step variable

## [1.2.616] - 2026-11-21

### Changed

- Notification templates: the alert, device-attention, rule-health, package-confirm, device-command and storage-drain system-event kinds are served to the viewer again
- A camera provider can register its control-plane reachability probe with the hub's state refresh (registerReachabilityRefresh) instead of running its own timer

## [1.2.615] - 2026-11-20

### Added

- A notification-target instances spec can name the edit-dialog widgets of a kind.
- Notifier group schema: per-member policy (when, fields, templates, priority, throttle) and the group target kind

## [1.2.614] - 2026-11-20

### Changed

- connectionEpoch is documented as changing on every reconnect; any change makes the hub read every device once.

## [1.2.613] - 2026-11-20

### Changed

- Alert episodes carry the alert's whole action, and notification rules gain offerAlertAction

## [1.2.612] - 2026-11-20

### Added

- The error capability lists the fault types a device can raise (listFaultTypes), declared by its integration
- Automation steps carry an enabled flag and a notify step kind; stream sources can declare a maximum session length (maxSessionMs)

## [1.2.611] - 2026-11-20

### Added

- An integration kind can be marked not creatable, so Add never offers it

## [1.2.610] - 2026-11-20

### Added

- A heat pump's electrical power and energy can be read from a device you pick in Customize

## [1.2.609] - 2026-11-20

### Added

- Migration edits for records and devices: recordUpsertEdit, recordDeleteEdit, rekeyDeviceEdit, tombstoneDeviceEdit.

### Changed

- Schema-free per-capability state-field presence fact for addons
- Auto tune knows an NVIDIA GPU (CUDA) column: an estimate for a mid-range card, replaced by a real benchmark

## [1.2.608] - 2026-11-20

### Added

- Recording bands accept an optional battery range (min/max percent); configs without it parse unchanged.

## [1.2.607] - 2026-11-20

### Changed

- Valve positionable is now derived from the bound valve capability instead of a driver's own claim

## [1.2.606] - 2026-11-20

### Changed

- A crop camera helper kind (a one-cell derived camera over one source) with the shared crop geometry: seed rectangle, ratio presets and ratio-locked resize.

## [1.2.605] - 2026-11-20

### Changed

- Battery status now carries the cell state (charging, full, idle), current in mA and temperature in °C beside the existing level, source and voltage

## [1.2.604] - 2026-11-20

### Changed

- Energy systems now record the storage capacity next to the other storage series

## [1.2.603] - 2026-11-19

### Changed

- Unit preparation no longer throws on a command step with no action chosen yet
- Every event category now has a catalogue entry (group, English and Italian label, noise and deprecated flags); the event-ring deny list is derived from it

## [1.2.602] - 2026-11-19

### Changed

- An instance's on/off switch is now kept only in the hub registry row; addons learn it at boot and from the hub's notification

## [1.2.601] - 2026-11-19

### Changed

- An automation run trace records a run-level error, and a hold's pending row is folded into the run it became.

## [1.2.600] - 2026-11-19

### Changed

- installPythonRequirements accepts exclusiveOf: pip distributions to uninstall before the file is installed

## [1.2.599] - 2026-11-19

### Added

- Broker stats carry the effective encode of a derived stream (encoder, fps, GOP, bitrate target and cap, audio mode).

### Changed

- Node inference devices report whether the default engine is excluded; stateless step refusals gain 'no-eligible-device'.
- FFmpeg rate control accepts an optional ABR target fraction on a capped encode.
- Derived-stream encode profiles accept video codec source and audio none; new DerivedEncodePreview schemas for the stream-broker previewDerivedEncode method.

## [1.2.598] - 2026-11-18

### Changed

- pipelineExecutor.getInferenceDeviceHealth reports an optional absentReason, and the inference device exclusion reasons gain no-gpu-device

## [1.2.597] - 2026-11-18

### Added

- Each integration instance now states what Add device offers inside it (scan, children or none), decided by its provider
- Pipeline steps can be switched per cluster (off, on, opt-in), per node and per accelerator; new pipelineOrchestrator methods setClusterStepMode, setNodeStepEnabled, setDeviceStepEnabled and getStepSwitches.

### Changed

- InferenceDeviceExclusionReason gains 'root-switched-off' (D1065).
- A host or container card shows its running state instead of a dash.

## [1.2.596] - 2026-11-18

### Changed

- fetchDevice accepts a fresh option that bypasses the per-context binding cache

## [1.2.595] - 2026-11-18

### Changed

- An NVIDIA GPU is no longer offered as a cuda inference device unless the node's ONNX Runtime has the CUDA execution provider (it ran on the CPU before).
- Hardware info reports an NVIDIA GPU in its own slot (present, usable, and why not), so it no longer replaces the Intel or AMD iGPU.
- power-meter may be served by a Workload device (a PoE switch reports the PoE power it delivers)
- New device role Ups for an uninterruptible power supply
- power-meter gains an optional deliveredPower (power passed on to downstream loads, such as PoE) and a netPowerOf helper for the device's own draw

### Fixed

- A polled device is re-read for the whole time a command is held, not only for its first 10 seconds

## [1.2.594] - 2026-11-18

### Changed

- Devices can declare what is attached to them (a PoE port's wired client), and two devices matched on declared identifiers are linked: identity-link records, decisions and events.
- power-source refusal reasons link-lost and link-unknown
- An operator edit of a link-contributed Customize feature drops its stamp; new composition problem link-contribution-removed

## [1.2.593] - 2026-11-18

### Added

- New device-state-refresh capability and state-refresh policy types: a provider declares how its devices are read, the hub decides when (D1062).

## [1.2.592] - 2026-11-18

### Changed

- A command's vocabulary names every field it sets (a fan speed set in a preset also leaves the preset; a thermostat's fan mode, preset and range), and a device provider can say at registration that a command is never held, or held for another time.
- Media players, pet feeders, pet fountains, pump cycles, scripts and automations declare the state each command leads to, a toggle leads to the opposite of what was shown, and a number set through a slider is confirmed within its step.
- Lock and alarm commands are held as locking/arming (not the final state); Feed and Run are held as feeding/running for 10 s so a double tap sends one command.
- A pump run or rest time set in minutes is held as the seconds the device reports, so two quick + taps make two steps.

## [1.2.591] - 2026-11-17

### Changed

- Exports NormalizedRectSchema, the wire shape of a normalized rectangle.
- runPipeline accepts motionRegions; the pipeline trace carries rootSource (which pixels the object-detection root ran on).
- The pipeline trace's root-source reason can now also be subject-too-large or roi-missed

## [1.2.590] - 2026-11-17

### Changed

- A camera that sleeps now says so through its own capability (low-power-sleep) — a device that only reports a battery is no longer treated as sleeping; Re-sync is offered by the devices that can do it

## [1.2.589] - 2026-11-17

### Changed

- Locks and alarm panels report whether a PIN is needed in one state field, codeRequired (unknown = null); the lock-pin-required / alarm-pin-required device features are gone.
- New API catalogue schemas (ApiCatalogEntry, ApiCatalogListOutput, ApiCatalogInputSchemaOutput) for the API explorer.

## [1.2.588] - 2026-11-17

### Changed

- device-manager.listIdentityCandidates lists devices of different integrations that share hardware identifiers (auto / proposal confidence); read-only, no links yet

## [1.2.587] - 2026-11-17

### Added

- New workload device type (roles vm, app-container, lxc, app, host) with one workload capability: state, start/stop/restart/pause/resume/force stop, resources with history, and started/stopped/crashed/recovered events
- PoE ports: a switch device can carry the poe-port role (worded Power on / Power off), and network-link reports a port's link speed and whether the link is up
- Siren plays mode: a siren trigger takes a duration in seconds or a number of plays (never both), getOptions declares the plays a siren supports, the status reports a plays activation with an estimated end, and a rule can sound a siren N times

### Changed

- A workload host that answers again after going down is worded 'Back online'
- The workload device type is drawn by its own card kind instead of the placeholder
- A camera grid or Terminal camera block's device is served by its engine on the composer's row; the engine alone reports its status and feature probe (engine-hosted blocks).
- network-link's link speed is speedKbps, the bitrate quantity in kbit/s, shown in the system's bitrate unit
- A host that comes back after going down raises a "Came online" event (the workload recovered event, host wording).
- A switch can say it only reports its state and can power-cycle natively (switch getOptions / powerCycle); the hero then hides on/off.
- The workload capability reports memory as a percentage (memoryPercent) for a source that has no byte count, recorded in its history
- A rule can trigger on a number grouped under an object in a device's status (a workload's CPU, memory or temperature above or below a threshold)
- A workload restart needs the same permission as start and stop (it was admin only); force stop stays admin
- A command whose argument is a list the device answers is not offered when the device answered an empty list (a siren that counts no plays is not offered 'sound N times'); a list that could not be read keeps it offered
- A switch that only reports its state (getOptions supportsSetState: false) is offered no on/off/toggle in automations (new offeredWhen action gate), and a forced restart whose switch options could not be read is refused as switch-options-unreadable.
- A device powered by a switch that only reports offers no power on / off: power-source getStatus answers switchSettable, and powerSource.on / .off are gated on it (D1058)
- Devices carry typed identifiers (MAC, serial, vendor id, machine UUID, hostname, IP) declared by their provider, separate from the editable metadata.
- setIdentifiers keeps the stored value of every kind the provider lists as unread (a failed read), and an unchanged value keeps its first readAt, so a re-declaration on every boot writes and emits nothing.
- A provider declaration that read some identifier kinds and found nothing now removes those stale kinds; only a declaration where every kind is unread is skipped
- videoclips.dialClipStream accepts the operator wake, and clip refusals gain wake-timeout for a woken camera that did not come up in time.

## [1.2.586] - 2026-11-16

### Added

- Notification rules have an optional tags field and a setRuleTags method; tag counts include notification rules

### Changed

- terminalSession.listSessions names who opened each session (openedBy) and when it last saw input or output (lastActivityAt).
- Summaries, timelapses and calendar-events rules carry tags too; the tags list shows an unreachable owner's count as unknown

## [1.2.585] - 2026-11-16

### Changed

- A kind that does not say whether it can be tested now follows its own provider, so Calendar, Alexa, Matter and Home Assistant integration rows no longer offer a Test that answered 'no connection test'
- Device Interactions can record which ecosystem principal an exporter acted for.
- A device proxy command accepts an optional call origin, so an exporter can state who it acted for.
- New timed siren capability: sound a siren for a chosen duration and read until when it sounds

## [1.2.584] - 2026-11-16

### Changed

- A device row says when its primary control is gated (read-only)

## [1.2.583] - 2026-11-16

### Changed

- Camera metrics carry an optional nativeCropMisses counter and the health digest an optional per-camera runner signals list

## [1.2.582] - 2026-11-16

### Changed

- pipeline-orchestrator gains getHealthDigest (the latest health digest findings)

## [1.2.581] - 2026-11-15

### Changed

- The WebRTC session hints accept an optional intent (live or clip).

## [1.2.580] - 2026-11-15

### Fixed

- A session-lost alert always opens the providing addon's integration page on the instance: addonId is required on SessionHealthTracker and IntegrationSessionReporter.bind

## [1.2.579] - 2026-11-15

### Changed

- Session-lost alerts link to the integration's real page (/integrations/<addon>?instance=<id>) through the new shared integrationPageHref, and can be raised as critical

## [1.2.578] - 2026-11-15

### Changed

- Device template functions declare typed value sources (units of the piped field, choices, ranges) for their parameters

## [1.2.577] - 2026-11-15

### Changed

- Capability history declares which fields share a chart (group) and which series a device card trends (primary, priority)

## [1.2.576] - 2026-11-15

### Changed

- Tags: owner records carry optional tags, and the new tags capability lists, styles, renames and removes a tag everywhere in one call
- OSD static overlay text may be up to 1024 characters, same as named templates.
- Device templates share one catalogue of filters, functions and variables; the renderer allow-list is derived from it.

## [1.2.575] - 2026-11-15

### Changed

- energy-system: documented that house excludes the heat pump when one is reported

## [1.2.574] - 2026-11-15

### Changed

- The weather station records its own readings with history and also reports feels-like, VPD, daily maximum gust, average wind bearing and 24 h, weekly, monthly and yearly rain
- Weather station: vapour-pressure deficit in kPa, UV on its own index unit, and a Customize section that lets any reading be assigned from another device or a device become a station

### Removed

- The consumables capability no longer declares a device-page widget; consumables are shown by the device card.

## [1.2.573] - 2026-11-15

### Changed

- plate-gallery and face-gallery: sample mediaId / key frame + box, PlateInfo.cropMissReason, moveVehicleSample and moveIdentitySample

## [1.2.572] - 2026-11-15

### Added

- The device picker and the admin search share one matcher: an exact name ranks above a typo.

## [1.2.571] - 2026-11-15

### Added

- terminal-session reports whether a node's server shell is enabled, and why it is refused.

### Added

- Notification templates can use {{sensorState}}, the sensor, button or lock state in the notification language.

## [1.2.570] - 2026-11-14

### Changed

- A device can report a fault through the new error capability; its start and resolution reach the notification rules (no default rule)

## [1.2.569] - 2026-11-14

### Added

- A physical weather station is its own device type, with one nullable reading for temperature, wind, rain, pressure, UV and dew point.

## [1.2.568] - 2026-11-14

### Added

- control cap: next/previous/first/last for select controls (script- and automation-driven cycling with wrap-around)
- Added two system events for a draining storage location: a regular progress ping (#538) and a one-time completion event.

### Changed

- Thermostats can report what they are doing (heating, cooling, idle) and a room sensor can be linked to replace a thermostat's temperature and humidity

## [1.2.567] - 2026-11-14

### Changed

- Remote: the source last sent by an infrared remote is no longer kept as state

## [1.2.566] - 2026-11-14

### Changed

- Automation templates: a group row can hold groups, so the Buttons → devices template takes several events and several actions per button (automations made from the old shape must be recreated)
- Automation templates: an optional time-window input and a gate binding wrap an automation's condition as all[time-is, original] only when filled
- The Buttons template's When and Actions are the automation's own triggers and steps, copied verbatim; a button's action can target every device of a type or room

## [1.2.565] - 2026-11-14

### Changed

- The hub device type is gone. A stored hub value is unknown and is not read as a gateway.
- An addon can declare migration ids it removed on purpose, so their applied ledger rows are not read as a newer database

## [1.2.564] - 2026-11-14

### Changed

- A sensor that is offline now carries an empty measurement, so its card shows a dash instead of falling back to the old card; automation rows carry the enabled switch
- A TV remote without a mute readback (infrared) offers mute as a momentary key; the muted state and label are no longer shown or kept
- A grid frequency and a signal-to-noise or quality ratio are readings of their own, shown in Hz and dB
- A numeric sensor's hero reading names the unit of its quantity
- The energy-system storage slice includes battery health.
- A media player says whether it reads mute back; without that flag mute is a momentary key

## [1.2.563] - 2026-11-13

### Added

- Device search can require vocabulary actions, so a command picker lists only devices that offer the command.
- A switch offers Toggle, which flips it from its current on or off state.

### Changed

- Notification templates can use {{headline}}, the subject and the place of a detection.
- Notification templates can count how many devices or nodes went offline and came back in a summary.
- A disarm notification can name who disarmed the alarm.
- Notification history can show the title and body that were sent.
- Email images travel as peerBytes tickets on smtp-provider.sendEmail.
- A cluster update can name a server install that stalled or hit its time limit.

## [1.2.562] - 2026-11-13

### Added

- Automation templates: a template kind with typed inputs and bindings, an expansion that fills them in, and instance flagging when a template changes
- Built-in automation templates ship with Dominevo: Buttons → devices, and Motion → light with an off delay

### Changed

- An integration kind can declare the other function caps it serves (a Google account also sends mail) and carry its brand icon.
- New Energy system device type and its read-only energy-system capability: solar, grid, house, heat pump and home storage on one model, with history

## [1.2.561] - 2026-11-13

### Added

- Automations can now save a PTZ preset, set or capture the PTZ home position and its idle return, and change heat-pump circuit and hot-water settings, picking the circuit from the ones the heat pump reports

### Changed

- An IR transmitter remembers its last send and its last learn, including a refusal. A learn the transmitter cannot do is not recorded.

## [1.2.560] - 2026-11-13

### Changed

- Settings info fields can carry a translated content key (contentKey), so a hint shows in the operator's language

## [1.2.559] - 2026-11-13

### Changed

- Devices draw one icon from their type and role everywhere (a light switch is a light); a sensor that has not reported shows its normal card with an empty — and its unit instead of Unknown

## [1.2.558] - 2026-11-13

### Changed

- New switch role switch-light: a relay driving an on/off-only lamp, drawn and exported as a light with power only
- Switch sub-role accessors (isOutlet, isSwitchFan, isSwitchHeater) and a light group accepts a switch-light relay as an on/off member.
- A device type retired since a record was written (thermostat) is read as its live type in stored grants, automation targets and composition targets instead of failing the parse
- The device-type wire schemas stay strict; stores rewrite the retired thermostat type where they read rows back, and the hero layout of a retired type is the climate one

## [1.2.557] - 2026-11-12

### Changed

- The device model carries the one reading of a simple sensor (value, unit, band, level, state word, since, history), with its number and quantity so every surface converts it through the display preferences; a control device offers an unbounded number field and an editable text field
- An automation, Action or scheduler step that calls a device is now a command step naming a vocabulary action; a step naming a device that does not offer the action is refused when it is saved.
- An automation or Action step whose action id the vocabulary no longer knows fails at that step, traced and logged with its device, instead of failing the whole run before any step runs; the alarm-step rule is on the client entry
- device-export gains setExposedName and an exposedName on exposeDevice / listExposedDevices: a per-instance device name that never changes the exported id.
- setExposedName takes dryRun (check only) and an export instance states its naming rule (nameRule).

## [1.2.556] - 2026-11-12

### Changed

- The Notification Center has a device-command event kind: a rule can notify when a command such as a power restart is given to a device, filtered by command, outcome and who asked.
- Notification templates can say {{deviceLabel}} for the device name with its type; {{deviceName}} stays the bare name.
- A sensor reading that repeats the device title also trails the compact row.

## [1.2.555] - 2026-11-12

### Changed

- IR transmitters can learn a code and replay device-native (Tuya) codes: ir-transmitter gains learn, send takes a native code, and a remote command can store one

## [1.2.554] - 2026-11-12

### Changed

- A notification rule can group the deliveries that arrive within a few seconds.

## [1.2.553] - 2026-11-12

### Changed

- A new integration is prefilled "<provider> - Home", and a new gateway is named "<brand> <model>".

## [1.2.552] - 2026-11-12

### Fixed

- An on-demand stream that stops because nobody is watching is not a stream outage.
- A battery connection error means the whole camera stayed down for the sustained outage window. A short dial failure is not stream offline.

## [1.2.551] - 2026-11-12

### Changed

- Comment only: the per-instance OAuth comparison now has its first caller (the Alexa export)
- Automations: a 'device fired' trigger row runs on one button and one kind of press of a remote, once per press, and hands the button and the press to the steps

## [1.2.550] - 2026-11-12

### Added

- Automations gain a stop step, a set-variables step and "continue if this step fails"; a wait in an automation or an action may last up to one hour, a wait in a scheduler point still at most five minutes
- Automations: a `choose` step runs the first branch whose condition is true (up to 6 branches, optional otherwise list); a branch that cannot be read runs nothing
- Automations: a `wait-until` step pauses a run until a condition is true, under a mandatory timeout of at most six hours; on timeout the run goes on (step traced `timed-out`) or stops as a failure
- Automations: a parallel step starts two to five device commands, actions or waits together and waits for all of them
- Automations: a repeat step runs its steps a number of times, while or until a condition (with a mandatory maximum), or once per device
- Automations: a choose or repeat step may hold one more level of choose, repeat, parallel and wait-until steps; a third level is refused at save
- An event device declares its events as a vocabulary: a label, a shared kind (press, long press, release…) and, on a multi-button device, the button each event comes from
- Event names that many integrations share for a button are recognised by convention
- Automations: a 'device fired' trigger row runs on one button and one kind of press of a remote, once per press, and hands the button and the press to the steps
- An addon route can be declared per instance: the hub serves it at /addon/<addonId>/instances/<instanceId>/<path>, and the address without an instance stays the default one
- An account can be linked to one instance of an integration: /api/oauth2/authorize takes instance= beside integration=, and the link, its tokens and oauthVerifyAccessToken name the instance

### Changed

- A schema device-select filter's clauses must all hold, and suggestLocation is gone (the picker suggests the host's room)
- A template with a dotted name in saved step text, such as {{vars.a.b}}, now resolves to the variable of that name (or to nothing when it is not set) instead of staying as literal text

## [1.2.549] - 2026-11-11

### Changed

- Devices are typed by their controls and told apart by role: a plug-in heater is a switch with role switch-heater (timed run included), a plug-powered fan a switch with role switch-fan, and the thermostat type is folded into climate with climate-* roles (AC, thermostat, radiator, floor, heater, heat-pump circuit).
- A device provider can now rebuild two device classes that share one type (BaseDeviceProvider.deviceClassForRow), so a radiator valve and a room climate can both be climate devices.
- Customize refuses a power source that is the device's own actuator switch (power-source-is-actuator); power-source actions refuse such a stored link (switch-is-actuator).
- A power source that points at the device's own actuator switch is now refused (power-source-is-actuator at Customize, switch-is-actuator when a power action reads a stored link); link a real supply plug as the power source instead.
- A humidifier, media player, climate unit, water heater or pet fountain now declares how it powers on and off, and registerPowerSwitch gives such a device its on/off switch from that one declaration.
- Fans gain per-axis oscillation (oscillationAxes, setOscillationAxis) and a Customize spec on fan-control whose axis fields and preset the operator can link to sibling devices.
- Fan presets are a desired fan-control state (speed, preset, direction, oscillation axes) instead of a list of steps; a Customize source whose value can be a number or a string is linkable and judged by the kind it reports now.

## [1.2.548] - 2026-11-11

### Added

- Automations can gate on the time of day: a new 'time is' condition (a window such as 22:00 to 06:00, and/or chosen weekdays) that also starts a state-only automation when the window opens. A window bounded by a sun event is refused at save when the site has no location.
- Automations: a "Started by" condition tells which trigger row started the run, so one automation can run a different step per trigger
- Automations: a "device becomes" trigger hands the run the device, the value before the change and the new value (vars.deviceId, vars.from, vars.to)

## [1.2.547] - 2026-11-11

### Changed

- Discovered selects can declare pickManyOnCreate and multiple, so a create form ticks several candidates at once.

## [1.2.546] - 2026-11-11

### Changed

- One catalogue of automation row kinds (category, event or state, where it may be used, texts, blank row); a new kind without an entry does not compile.

## [1.2.545] - 2026-11-11

### Changed

- Retired the unused device-discovery capability; the shared discovered-candidate schemas now live with device-adoption (same exported names).
- A pet feeder's history now records its feeds and when the pet eats, so the Meals button opens what it names

## [1.2.544] - 2026-11-11

### Changed

- A node picker field can name a capability; nodes without it are listed disabled with the reason

### Removed

- Retired Hub device type: no live capability accepts it any more; the value stays readable for the hub-to-integration migrations

## [1.2.543] - 2026-11-11

### Changed

- Automations: a condition can now be held ("for N s", held or stable ± tolerance) on a device value that becomes, a device state and an expression; thresholds and ranges are supported, a hold fires once per episode at its deadline, and a hold survives a restart without firing

## [1.2.542] - 2026-11-10

### Changed

- Device rows can carry extra inline controls: climate mode and temperature, a robot's return to base, a player's volume and remote

## [1.2.541] - 2026-11-10

### Changed

- Hub id format and the hubId key of the hub's LAN announcement
- New deviceManager.search contract (DeviceSearchInput, DeviceSearchResult, DeviceValueOption) for the device-to-value picker
- A power source (switch, restart) can now be driven by any user who has access to the camera it powers, not only by administrators
- New cluster-update capability: preview, start and follow one cluster update job
- A notification rule's per-target settings now also carry the picture kind (none, image, clip, GIF) and a no-buttons switch, and timelapse, summary and calendar rules accept them.
- A container can declare which children stand for it, most preferred first (primaryChildPreference); the framework uses it after the operator's own pick and before the type rule
- The hero model marks scene-placed rows so a client draws their controls beside the animation instead of as rows

## [1.2.540] - 2026-11-10

### Added

- Device templates can use now (server time, the time filter) and the reserved camera alias with thisDevice on renderDeviceTemplates and checkDeviceTemplates; checkDeviceTemplates reports reads and readsClock; the OSD manager capability drops getSourceCatalog and gains previewTemplate.

### Changed

- OSD texts migrated onto device templates now cut decimals like before (new trunc filter), skip one bad row instead of blocking every camera, and read the same whether or not the device is online
- Device features are now derived from the capabilities a device is bound to; bindings report which optional methods a provider implements
- The kernel tells hub builtins whether a node is online in the cluster registry
- Notifier kinds declare which texts they deliver (caps.text), and rules gain optional per-target overrides (targetOverrides).

## [1.2.539] - 2026-11-10

### Changed

- holdVarSlots: the one helper that sets aside the {{ vars.x }} slots of a step text

## [1.2.538] - 2026-11-10

### Changed

- A notification rule or button now runs existing Actions by id; the rule's own action steps and shared sequences are gone
- An action run can carry the notification rule fire that started it, out of band, so a device command stays attributed to that match

## [1.2.537] - 2026-11-09

### Changed

- Renaming a composed device keeps the new name after a restart.
- Renaming a composed device keeps the new name after a restart, whether the rename was made on the device page or in the composition editor.
- A device type can declare which child it stands for; a heat pump stands for itself, so its hero stays its own
- The heat pump hero shows the instantaneous COP as — when thermal or electrical power is unknown
- Choosing the child a device stands for requires that device's type

## [1.2.536] - 2026-11-09

### Added

- Action step arguments may carry device value templates, rendered at run time
- An action step can carry an if condition and an else list; a state that cannot be read runs neither side
- A device row shows a running timed run, with the time left and Run or Stop.

## [1.2.535] - 2026-11-09

### Changed

- Device hero: the integration name is a chip, climate modes and fan speeds carry readable labels, and the scene caption names the mode and the fan
- The device hero model gains an end clock time, a timer tile, fan oscillation and mode, tank and volume tiles, and a valve caption
- Device hero: the vacuum gets a Suction row and tile, media, lock, alarm, cover and light carry their own tiles, and the climate mode picker ends with Off
- Device hero model: media-player shuffle/repeat/next/previous and progress, washing and dishwasher cycle rows, phase and started tiles, hero args with a dotted value path, update cap read-only
- A heat pump is a device type of its own, with a heat-pump-status reading of every circuit and typed heat-pump-control setters

## [1.2.534] - 2026-11-09

### Changed

- A user's writes to their own notification targets are audit-logged
- A user's own notification targets are now integration instances scoped to the signed-in user; capability methods can declare caller-scoped access
- Integrations: update accepts enabled only for a fixed builtin (the hub's own switch, which works while its addon is down); any other row is switched through setInstanceEnabled, and a row whose addon did not answer is marked switchUnknown
- SMTP: the duplicate smtp-provider verify call is removed; test a relay from its instance (Test connection)
- integrations.delete is back: it deletes an integration from the hub side, so an addon that is installed but not running can still be removed.
- smtp-provider getStatus adds an optional verified flag (true, false, or absent while the relay has not sent).
- A provider's refusal of a caller (a user touching a target that is not theirs) answers FORBIDDEN instead of a server error.

### Removed

- addonSettings.getIntegrationFormSchema, BaseAddon.integrationFormSchema and IntegrationInstanceRef are removed; an instance form is integrationInstances.instanceFormSchema

## [1.2.533] - 2026-11-09

### Changed

- Removed the unused claimAction from the account-sign-in config field.

## [1.2.532] - 2026-11-09

### Changed

- A calendar names the integration-instances record that owns it (calendar-source CalendarInfo.instanceId, passed through the calendars listing)
- Remote: an infrared source may leave its emitter out (the remote's default one is used), the power mode setting is gone, and the colour keys have one set of roles

## [1.2.531] - 2026-11-08

### Changed

- The integrations.create method is gone: every instance is created through integrationInstances.createInstance, and an addon seeds its own fixed integration with its seed field
- Removed the LegacyStorageLocationDefault schema (the retired isDefault key is migrated in the ledger)

## [1.2.530] - 2026-11-08

### Changed

- Device heroes now complete for locks, alarm panels, fans, vacuums, mowers, pet feeders and fountains, groups, automations and scripts: look, status line and controls
- Device heroes now read their own state for lights, covers, valves, humidifiers, alarm and motion sensors, doorbells, weather, updates and buttons instead of a generic power state
- Climate, thermostat, water-heater, heating-valve and sensor devices now carry their mode, setpoint, measured values, readings and controls in the device hero instead of showing an unknown state
- Climate and water-heater state now remembers the last mode the device ran (lastActiveMode), and climate, sensor and water-heater heroes get their own icon, tone and headline
- Capability definitions can name restoredStateFields, so a restored capability persists only those fields of its state.
- Enum sensors no longer persist a restore only because the timestamp flag changed
- Device heroes: a channel row for media players and IR TVs, light colour presets, and a value slider or picker for generic controls

## [1.2.529] - 2026-11-08

### Changed

- Remote: Flipper .ir parsing and NEC, NECext and Samsung32 encoding for importing codes

## [1.2.528] - 2026-11-08

### Changed

- The device Customize tab reads a power-source or running-state row an earlier version stored (explicit dwell sample count, zero off-seconds) as the source link it is, instead of showing it as a custom formula.
- A remote source can be a raw infrared code (raw timings or Pronto hex) sent through a transmitter, next to digits and key sequences.
- A remote with one unreadable infrared source still opens: that source is left out and named, the rest loads.
- A composed device that binds a plain switch advertises it as the switch feature, so a viewer can offer a heater its on/off

## [1.2.527] - 2026-11-08

### Changed

- integration-instances: instanceFormSchema takes the wizard mode and discovery candidate, createInstance takes the originating candidate
- A declared integration can be given a name-only instance record that is seeded once and never overwritten
- Device hero: every device type now names an animated scene, and a batch read returns the list rows of many devices in one call

## [1.2.526] - 2026-11-08

### Changed

- New device-transitions capability and transition types: a device's changes can be recorded with who asked for them
- A device call can state why it is made (commandOrigin) so the transition audit can tell an action run or a scheduler from a plain addon call.
- Added the device hero model: a look per device type and role, fixed row layouts, and the hero-layout capability that serves it (nothing draws it yet)
- A remote declares its sources explicitly: digits sources (name and channel number) and sequence sources (name and bound steps), with a step delay
- Remote layouts can place a Sources key (source_select): a widget that opens the source picker; it can never be bound or used as a source step

## [1.2.525] - 2026-11-08

### Changed

- Media players now start the running-state power threshold with a 10 s start dwell, a 10 s stop dwell and one sample instead of 30 s / 3 min / 2 samples; other device types are unchanged
- integration-instances: describe().kinds and every instance's kind are required; a record provider with one kind stamps it.
- A provider whose kindOf names a kind its description does not declare is refused with the offending id

## [1.2.524] - 2026-11-08

### Changed

- The addon-level settings API is deleted: addons keep their values in cluster, node, device and instance scopes only (D986). getGlobalSettings, updateGlobalSettings, getIntegrationSettings, globalSettingsSchema and integrationSettingSections are removed.
- A device has an editable alias; device value templates (nunjucks) gain their vocabulary, and a stable id now resolves per addon

## [1.2.523] - 2026-11-08

### Changed

- A device can carry the timed-run feature, derived from the capabilities bound on it

## [1.2.522] - 2026-11-07

### Changed

- A heater or fan composed on a plug now counts as running while its own switch is on, and a timed-run device reports a configurable quick-run duration

## [1.2.521] - 2026-11-07

### Changed

- New {{sensor}} template variable for sensor rules: the name of the sensor the notification is about
- A settings surface can ask an addon which scoped settings it serves (addonSettings.listScopedSettings), so a generic mount no longer needs the global-settings form.

## [1.2.520] - 2026-11-07

### Changed

- A system-event notification rule can speak when a condition starts, when it clears and on a schedule, in any combination

## [1.2.519] - 2026-11-07

### Changed

- Scalar overrides expose the dwell sample count (the 4th dwell argument) as an editable default

## [1.2.518] - 2026-11-07

### Changed

- Doc comment on ConfigManager.getSection no longer refers to config.yaml

## [1.2.517] - 2026-11-07

### Changed

- Terminals are now instances on the Terminal page: the list is kept as records, migrated in place with the same ids and cameras

## [1.2.516] - 2026-11-07

### Changed

- Addons get a typed scoped settings API (cluster, per-node, device defaults, per-node state) beside the old global settings calls, which keep working.
- The addon test context accepts a writeAddonStore override.

## [1.2.515] - 2026-11-07

### Changed

- New addon.unsupported-version and addon.unsupported-resolved event categories for an addon running below the server's minimum.
- Storage location row switch: a draining location is never switched back to active by the switch.
- Notification targets are only the instances of notification-output: the target list/get/upsert/delete/enable methods are removed from the notification-output capability
- Integration instances can refuse a write with a readable reason (validateWrite)
- The llm capability drops listProfileKinds, listProfiles, upsertProfile, deleteProfile, testProfile and migrateRawSecrets; instance kinds may name provider widgets.
- mesh-network.testConnection is removed; the tailnet instance's Test is the connection check
- The storage capability drops upsertLocation, deleteLocation, testLocation, testConfig and listProviders; the location instances replace them
- The oidc-connections capability is removed; OpenID Connect providers are integration-instances of the login-method function

## [1.2.514] - 2026-11-06

### Changed

- Records errors are now recognised across copies of the types package, so an addon in a grouped runner can catch a conflict or refusal thrown by the host's records door.

## [1.2.513] - 2026-11-06

### Changed

- mqtt-broker no longer has testConnection; use integration-instances.testInstance.
- Removed the connection-test capability and integrations.testConnection; integration-instances.testInstance is the only connection test
- Notification targets are instances of the notification function: Telegram, Home Assistant, Alexa and the rest keep their ids, switches and secrets, and rules naming them keep dispatching

## [1.2.512] - 2026-11-06

### Changed

- Pet fountain: the tank is also a Water consumable derived from its level; the drink counters and Clear daily count are removed
- optionalLinkField declares an instance link that may stay empty
- Removed the broker-select field type; every broker link is now an instance-select field on the one link primitive
- Removed the deprecated broker-named in-use helpers; a delete refused for a linked instance is the one InstanceInUseError
- An instance's on/off switch is written only by setInstanceEnabled: saving an instance form can no longer flip it, and addons read it through one helper (isInstanceEnabled)
- An integration is switched on or off in one place, its record, for every kind of integration; a switch that was off in the old registry is carried over
- An integration whose switch could not be carried into its record now keeps its addon from starting (retry the migration, then restart) instead of coming up switched on
- An action run now has a 60-minute ceiling: a longer run is stopped and reported timed-out, and an action whose waits add up to more is refused when saved.
- The media-player status gains positionUpdatedAt, the time the playback position was read (null when the driver does not say).

## [1.2.511] - 2026-11-06

### Changed

- Notification templates: the {{graceMin}} variable is gone (a planned-update offline is now worded without a grace)
- addon-crash-loop notification templates can use {{cause}}
- A running-state power threshold now needs a second power sample above the threshold (dwell's new optional 4th argument minSamples), so one isolated standby reading no longer starts a run when the timer fires over the held value.

## [1.2.510] - 2026-11-06

### Changed

- An instance-select field can word its empty choice (noneLabel)
- linkFieldDescriptor takes required: false for an optional link
- Calendars are instance records linked to their account; a composed instances provider now reports the links of every kind

## [1.2.509] - 2026-11-06

### Changed

- Instances can now declare links to other instances (declareLinkKind, linkField, instance-select) and a delete of an instance that is still linked is refused with the users named

## [1.2.508] - 2026-11-06

### Changed

- Customize cardinalities, event shapes, apply authorities and stored link kinds are now one exported list each
- integration-instances kinds now name the function they serve (functionCap, role, canTest) and one provider can compose several record kinds
- The broker capability is now the message bus only (publish, subscribe, unsubscribe, getState, getBrokerConfig, getStatus); brokers are listed, created, edited, tested and removed as instances of their addon's integration-instances provider
- A broker listed through another addon's rows can be checked for users with fieldUserFinder
- A broker-backed service now binds to its broker through one shared primitive (broker link kind, form and users query); removing a broker still in use is refused with a typed error naming its users
- The integration role `both` is removed; an addon with a connection and device integrations declares the connection as a broker and its integration as `devices`
- pipelineAnalytics.getMediaLocationCensus: stored media rows and bytes per storage location, answered from indexes
- A stable, append-only migration API (MigrationApiV1) that addon migrations call, so an old migration keeps running after a version-jump upgrade
- Migrations: ctx.migrationApi, a stable append-only migration API (V1), and runMigrations(catalogue, bindPorts)
- Migration API V1 gains a devices namespace (scoped list, get, setIntegrationId)
- Adapters that bind a catalogue's ports over the migration API (secrets, records, integration rows, default integration)
- A migration log line is delivered in order and a refused delivery no longer surfaces as an unhandled rejection; runMigrations refuses a mixed array of bound and catalogue entries

## [1.2.507] - 2026-11-05

### Changed

- Add-Device asks the provider per integration: a Reolink Home Hub / NVR integration no longer offers a manual add by IP

## [1.2.506] - 2026-11-05

### Added

- A device provider can say which parameters a discovered device still needs, and receives the integration a device is added to.

### Changed

- Vendor login proxy: drop Subresource Integrity pins from proxied pages so rewritten scripts and styles are not refused

## [1.2.505] - 2026-11-05

### Changed

- An integration instance is reachable by its Integrations-page id as well as its record id, so the Config form shows and saves the stored record of an account whose record id differs

## [1.2.504] - 2026-11-05

### Changed

- Addon settings: the per-node keys, the secret tree and the restart check read the scoped schemas (cluster, node, fleet defaults) of the capabilities an addon declares.
- Addon settings: a form is served from the scoped schemas when an addon declares no global schema.
- Addon settings: a section answered by two capabilities is served once in the generic form.

## [1.2.503] - 2026-11-05

### Fixed

- Addon authors can import InstanceChange and statusInstanceOf, take fakeAddonContext from @dominevo/types/testing (optional @trpc/client peer), and a device-export provider can omit the per-device settings methods.

## [1.2.502] - 2026-11-05

### Fixed

- Added a validated process time zone helper (an empty TZ no longer yields Etc/Unknown)

## [1.2.501] - 2026-11-05

### Removed

- The per-integration settings methods are removed; leftover rows are read only by the migration door

## [1.2.500] - 2026-11-05

### Changed

- An appliance run now ends at its last real active instant and a short anti-crease pulse no longer keeps a run alive; the running-threshold proposal ignores pulses, bounds pauses and reports pulses found

## [1.2.499] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.498] - 2026-11-04

### Changed

- Device addons whose integrations hold real settings move them into typed instance records through one shared migration (rows to record, secrets verified before the legacy rows are cleared)
- Entry record kinds can declare a larger body size for a kind that keeps device descriptions

## [1.2.497] - 2026-11-04

### Changed

- An addon that moves its legacy integration settings into a record can now ask the hub to clear the old rows and their keychain values
- Added the shared migrations for a device addon whose integrations hold no settings: integration rows to a name-only record, and claiming un-stamped devices to the default integration
- Added the device-claim migration alone and its hub ports, for an addon that moves its settings later
- The device claim gives a child its parent's integration, skips allocation reservations and reports what it could not resolve

## [1.2.496] - 2026-11-04

### Changed

- The migration ledger entry carries ownerNotLoaded for an applied row whose owner catalogue the answering process has not loaded
- An addon runs a phase of its migrations with runMigrations(whole, { only }) instead of declaring a filtered catalogue

## [1.2.495] - 2026-11-04

### Changed

- Integration instances state a role and a discovery in describe(); a record secret may sit in a map of the body; a migration helper moves an integration's legacy settings rows into its instance record

## [1.2.494] - 2026-11-04

### Added

- The kernel context lists every addon that declares storage locations, loaded or not (listStorageLocationDeclarers), so a failed load is not read as a removal

### Changed

- device-export: instanceId on reads (optional) and writes (required), listInstances, and the export-instance-unknown refusal
- The integration instance health hook receives the instance id
- Added flattenNestedRecords and flattenPortsOver, a D987 helper that moves a kind's nested connection object to flat top-level fields under the same ids, reading every secret back before the nested copy goes; makeInMemoryRecords exposes its spec keychain.
- Entry kinds can name retired secret paths, so a body that moved its secrets keeps its keychain refs released with the old shape

## [1.2.493] - 2026-11-04

### Changed

- Connection instances can now declare kinds, a sign-in or connect action, a status label, a last-checked time, an old-id restore and a provider-minted id (all optional)

## [1.2.492] - 2026-11-04

### Changed

- The client entry exports the remote-key vocabulary (role labels, legends and icons) so the viewer can show a symbol for every key

## [1.2.491] - 2026-11-03

### Changed

- Log tags gain source, user, platform, appVersion and clientSessionId; the data-plane gate names the authenticated caller in x-dominevo-user
- FFmpeg encode plans can name -fps_mode explicitly; callers that do not are unchanged

## [1.2.490] - 2026-11-03

### Changed

- Every remote key role now has a name in English and Italian and an icon, shared by the admin and the viewer

## [1.2.489] - 2026-11-03

### Changed

- The log-destination capability can name a destination instance (instanceId) on read and describeRead

## [1.2.488] - 2026-11-03

### Changed

- The appliance and heater helper templates are gone: the helper kinds are the aggregators only, and a device type is a naked composed device grown through Customize.
- Running state: a pure proposal of the running threshold and dwells from a device's own power history, verified by replaying the real dwell expression

## [1.2.487] - 2026-11-03

### Changed

- The power-meter capability shows its reading as a hero line under every device's hero card
- A composed device may have no feature: a device can be created naked and gets its facets from Customize

## [1.2.486] - 2026-11-03

### Changed

- Clearing a list of rows that carry secrets (addon settings) now stores an empty list instead of the clear instruction

## [1.2.485] - 2026-11-03

### Changed

- A media player can step its volume and channel (volumeUp, volumeDown, channelUp, channelDown) and be turned on or off, and a composition may serve it through the remote
- A switch that never reported its state reads as unknown (on: null) instead of off; session-lost alerts gain a broker-unavailable reason
- The IR codec encodes a Samsung frame (data and bit count) into the pulse train a transmitter sends

## [1.2.484] - 2026-11-02

### Added

- New template variable {{changes}} for the combined alarm body: the sensors of the incident and what each did

## [1.2.483] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.482] - 2026-11-02

### Changed

- An addon blocked by its migrations now throws a typed AddonMigrationsBlockedError naming the migration ids.

## [1.2.481] - 2026-11-02

### Changed

- Notification rules: the template catalog now serves the default text of an appliance cycle finish, so editors can pre-fill and rebuild it

## [1.2.480] - 2026-11-02

### Changed

- Every integration instance carries its own on/off switch: IntegrationInstance.enabled and the integrationInstances.setInstanceEnabled method
- A discovered select field can declare noneLabel and missingLabel to be an optional picker.
- Adds the smtp-inbound broker schemas (settings, config, filter, message).
- Addon declarations can state integrationRole (devices, services or both) so a dual entry is listed on Integrations
- New board-key-source capability: where a device board's API encryption key can be read from.
- The pet fountain's pump on/off cycle moved to its own optional pump-cycle capability; maintenance cadences are consumables

## [1.2.479] - 2026-11-02

## [1.2.478] - 2026-11-02

### Changed

- Fix: the integration instances routes answer again; a public capability can no longer be left without a server route.
- A cover can declare cover-stoppable; a cover group offers stop only when every member has it.
- power-source: a device's own provider may call forceRestart as a bounded self-recovery (comment only).
- A notification rule's media policy gains wakeSleepingCamera, letting a sensor rule opt out of waking a sleeping battery camera for its linked still
- The snapshot capability documents force as a demand with a named principal, including a notification rule that allowed the wake
- A discovered select field can declare noneLabel and missingLabel to be an optional picker.
- Adds the smtp-inbound broker schemas (settings, config, filter, message).
- Every integration instance carries its own on/off switch: IntegrationInstance.enabled and the integrationInstances.setInstanceEnabled method

## [1.2.477] - 2026-11-02

### Changed

- The integration-instances capability is public and admin-gated, so a function page can edit a service connection
- smtp-provider sendEmail, verify and getStatus take an optional instanceId that picks one relay of a multi-relay provider

## [1.2.476] - 2026-11-02

### Changed

- Connection-holding addons can be integration instances: a new integration-instances capability and a shared record-backed helper

## [1.2.475] - 2026-11-02

### Changed

- A composed running state that uses a start/stop delay now keeps its last value across a hub restart instead of reading unknown until the delay passes

## [1.2.474] - 2026-11-02

### Changed

- Scoped addon settings: a capability provider can declare cluster, node and fleet-default schemas, and a device's settings resolve as device, fleet default, schema default with the source per field

## [1.2.473] - 2026-11-02

### Changed

- The debug emitter is exported from the light addon entry, so addon runners stay small

## [1.2.472] - 2026-11-02

### Changed

- Addons can emit device debug lines with ctx.debug, evaluated only while an operator watches that device; log channels carry a kind and system.debugWatch starts, renews and stops a watch.

## [1.2.471] - 2026-11-02

### Changed

- AI calls can override the profile's reasoning effort per call
- Model features carry a reasoning flag (null when the endpoint does not say)
- Stationary-present conditions accept a minimum count; the trigger variables of a condition are listed from one place
- New do-not-disturb capability: a read and write Do Not Disturb switch for speakers
- server-management launch overrides now carry the hub RSS budget (rssBudgetMb)

## [1.2.470] - 2026-11-01

### Changed

- fan-presets: capturePreset without steps proposes every sibling switch and control, ordered, with a review group per step.
- A plug-in heater is a new device type, and a new timed-run capability turns a heater or a pet fountain pump on for a set time and then off again.
- Entity drafting: schemas, vocabulary slice, prompt, validator and comparator for describing an automation, action, scheduler or composition in words.

## [1.2.469] - 2026-11-01

### Changed

- Power and energy can now be added to a device that has no native power meter (the optional reading is simply left out while its source is unavailable)
- A finished appliance cycle can name its duration and energy in a notification (new {{duration}} and {{energy}} variables)
- Removed the addons.installFromWorkspace, isWorkspaceAvailable and listWorkspacePackages methods; a workspace build reaches a node through dominevo deploy.
- Keychain key source kinds config-file / previous-config-file are now mounted-file / previous-mounted-file
- Added the device-runs capability: a durable record of each washer, dryer and dishwasher cycle.
- Washer and dryer resolve to the new appliance control kind

## [1.2.468] - 2026-11-01

### Changed

- The migrations ledger rows carry their catalogued meta (description, body kind, store, dependsOn) as an optional field
- Notification templates: the {{camera}} variable is now {{device}} (the camera for a track, the appliance or sensor for a device event); the system text for an agent that went offline during an update declares {{graceMin}}
- New admin-only read userManagement.getAdminBootstrapStatus: whether an admin account still has the first-boot password, as one boolean

## [1.2.467] - 2026-11-01

### Changed

- The Notify when choices read When it starts and when it finishes, and a catalog says what start and finish mean for each sensor kind

## [1.2.466] - 2026-11-01

### Changed

- Customize can now replace a device's native running state with an assigned source such as a plug's power
- A Notification Center rule can now fire when an appliance starts or finishes (kind 'appliance-cycle' on any device with running-state)

## [1.2.465] - 2026-11-01

### Changed

- An appliance helper can name the smart plug that powers it, so a forced restart can cut and restore that plug

## [1.2.464] - 2026-11-01

### Changed

- An integration deleted while its provider was down now has its orphan devices removed after two concordant reads of the integration list

## [1.2.463] - 2026-11-01

### Changed

- Packages can declare the minimum versions they need (dominevo.requires), with typed unmet-requirement reasons
- Rain-rate readings spelled mm/Hr or in/Hr by a weather station are now accepted instead of refused as an unknown unit
- Removed the unread logging, retention, storage, ffmpeg, providers and eventBus runtime defaults

## [1.2.462] - 2026-11-01

### Changed

- Addons can declare migrations (plan and procedure bodies) that run under the shared ledger, snapshot and rollback
- A terminal sign-in approval lands on the existing completion page (new cli-login outcome).

## [1.2.461] - 2026-10-31

### Changed

- A washer, dryer, dishwasher, pet fountain, fan, humidifier, climate or water heater can now be given a power source in Customize

## [1.2.460] - 2026-10-31

### Changed

- Added the migrations capability and the migration model (id, order, plan edits, ledger) behind boot-time migrations

## [1.2.459] - 2026-10-31

### Added

- A device can be powered by a smart switch linked in Customize, with manual power on, power off and force restart (switch off, wait, switch on).

## [1.2.458] - 2026-10-31

### Changed

- An integration instance can have its own settings form: a Reolink NVR / Home Hub shows its connection only, the default integration keeps the full form

## [1.2.457] - 2026-10-31

### Changed

- A new integration remembers the discovered device it was set up from (originStableId), and the backend refuses a second instance of a single-instance addon
- A lock can link a door contact in Customize: while the door is open the lock reports the new door-open state.
- A lock's linked door contact is read from its stored customization by a shared helper

## [1.2.456] - 2026-10-31

### Changed

- Notification attachments named by a root-relative path are resolved against the hub's public address
- Schedulers: a scheduler's profiles hold edge, hold and release points on a day timeline, with the schedulers capability to author, preview and check them

## [1.2.455] - 2026-10-31

### Changed

- Notification verdicts carry the subject and reach the retrain listing (new optional verdict fields on retrain frames and tracks)
- An automation or notification step now names its devices as a target (named devices, or every device that offers an action, optionally in one room), and a stored step is read in that shape
- Schedules take a time spec: a clock time, a sun event (sunrise, sunset, dawn, dusk) with an offset, or a date; the site now reports its time zone

## [1.2.454] - 2026-10-31

### Changed

- Remote layout groups accept an optional size and hideTitle for dividers

## [1.2.453] - 2026-10-30

### Changed

- Terminal instances report nodeInCluster and updateInstance accepts targetNodeId to re-point an instance.
- Notification targets pick a broker and list their options inside the add/edit form; the page-wide Find devices dialog is gone

## [1.2.452] - 2026-10-30

### Added

- Discovery modes: a device provider can declare how it is found on the network and classify the hits the scan engine returns; candidates can say they set up an integration or sit behind a gateway

### Changed

- An editable-array config field can now hold keychain secrets per row
- A discovered child device can name the gateway it sits behind (parentStableId)
- The vendor login proxy can keep a sign-in's vendor cookies server-side (serverCookieJar)
- Hub: a stale-data audit finds record kinds and settings keys an addon no longer declares, read-only, with an operator-triggered cleanup
- Automations are one 'when' tree: an event starts a run, states must hold at that instant, and a detection is a macro class with an optional label (dog, a known face, a plate); stored recipes convert on read, and step traces now show the arguments they sent.

## [1.2.451] - 2026-10-30

### Changed

- New Gateway device type for the physical bridge box of an integration (reboot and admin link allowed on it)
- Broker kinds can advertise several sign-in methods (signIn.methods: device-code, proxy)

## [1.2.450] - 2026-10-30

### Changed

- prepareRecipeUnits: the automation save boundary that stamps a unit on a bare quantity number, now shared by the admin editor and the public MCP

## [1.2.449] - 2026-10-30

### Changed

- Built-in remote components show icons on rocker, D-pad and media keys, and colour keys carry only their colour

## [1.2.448] - 2026-10-29

### Changed

- The node-restarting and node-updating events carry what is being updated, and both can be used in notification templates
- Remote templates gain section dividers, titled panels, button shapes and tones, and a palette of components (D-pad, rockers, keypad, colour keys, media row) that addons can extend

## [1.2.447] - 2026-10-29

### Changed

- Numbers tied to a physical quantity can be entered in a unit you pick: automation conditions and steps accept { value, unit }, converted to the stored unit, and a bare API number is accepted with a warning
- node-restarting and node-updating are offered in the served notification template catalog again

## [1.2.446] - 2026-10-29

### Changed

- The server-management capability reports the desktop app's version and update state and can ask it to install a downloaded update.

## [1.2.445] - 2026-10-29

### Added

- server-management can read and set a node's launch overrides

## [1.2.444] - 2026-10-29

### Added

- Device exporters can declare that they also expose actions and notification targets (device-export entity methods).
- A composed device of a new type can now be commanded: each method of its capability forwards to one method of a source device
- A pet fountain device type with a pet-fountain capability (water level, drinking totals, pump controls)
- A preset to build a pet fountain device from loose entities, with forwarded pump commands and a resettable filter

### Changed

- Node memory is nullable on the metrics and topology contracts: a failed read is unknown, not 0 or 100
- server-management gains getLaunchOverrides / setLaunchOverrides, the per-node heap-ceiling override

## [1.2.443] - 2026-10-29

### Added

- The vendor login proxy writes a names-only trace line per proxied sign-in request (parameter, form-field and cookie names, never values) to show where a sign-in loses a parameter
- Added the no_authorization_code reason to the OAuth result page codes
- Comments on the placement flags now say a role defaults on for every node

### Changed

- A node-removal-hook capability: addons are told when the operator forgets a cluster node

## [1.2.442] - 2026-10-29

### Changed

- A transcode of a local restream starts its first frame sooner (bounded input probe)

## [1.2.441] - 2026-10-29

### Added

- Streams re-encoded for Alexa, HomeKit and other live viewers start sooner because ffmpeg no longer probes the local restream for seconds first
- New ir-transmitter and remote capabilities for infrared control, and media-player status now says whether its state is reported or assumed
- Remote: a generic template collection, a remote Customize extension for media players, and media-player commands that run a bound IR/Actions binding first

### Changed

- Pet feeder: the status carries the last manual-feed portion so a client can start from it

## [1.2.440] - 2026-10-28

### Changed

- Agents advertise their display name over mDNS so a hub can show which machine is which

## [1.2.439] - 2026-10-28

### Changed

- An alert action can now run an addon's custom action as well as link to a page

## [1.2.438] - 2026-10-28

### Changed

- A pet feeder shows whether it runs on mains or on its battery
- Pure IR/RF codecs: pulse-train and transmit-settings schemas, Pronto decoding and SmartIR media_player import.
- Added the ir-transmitter capability: send an infrared or RF pulse train with per-call settings.

## [1.2.437] - 2026-10-28

### Changed

- The vendor sign-in proxy keeps the vendor's session cookie when the vendor also deletes a same-named cookie on another domain
- An AI profile can turn the model's thinking off or set its effort

## [1.2.436] - 2026-10-28

### Changed

- Addon manifest entries can declare which Integrations block they belong to (integrationSection)
- A notifier can declare extra delivery parameters (type, options, default) and a rule target can carry them to it.
- Vendor sign-in proxy: form fields carrying a proxied address are sent back to the vendor with the vendor's own address
- A temperature or humidity group can include thermostats and climate devices, read from their current temperature/humidity

## [1.2.435] - 2026-10-28

### Changed

- Device value fields are named after their quantity (power, level, speed, signal...) instead of their unit; run the quantity-field migration after updating

## [1.2.434] - 2026-10-28

### Added

- Automations can start on a parked object appearing or leaving, filtered by camera, class and zone, and check whether one is present

## [1.2.433] - 2026-10-28

### Changed

- Unknown event kinds, state words and class names read as words instead of raw ids
- Automations can start on, and be conditioned by, a parked object (appeared or departed, with class and zone filters)

## [1.2.432] - 2026-10-28

### Changed

- The vendor login proxy is served on one shared vendor-login prefix that cannot shadow an addon's own routes
- Unknown event kinds and state words now read as a humanized label ("Delivery truck") instead of the raw id

## [1.2.431] - 2026-10-27

### Changed

- Addons can now offer a vendor sign-in that opens the vendor's login page through the hub and finishes on the Dominevo result page.

## [1.2.430] - 2026-10-27

### Added

- Actions: declared list entries (action-source, actions caps), an action step for automations, and run traces kept in the hub ledger
- Automations gain detection and interval triggers, per-automation run modes (single, restart, queued, parallel, cooldown), condition reads from an in-memory mirror, and a ring of run traces

## [1.2.429] - 2026-10-27

### Added

- pet-feeder reports bowlFood, eating and supportsMarkRefilled

## [1.2.428] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.
- Cloud integrations raise one alert when their session is lost and clear it when it is back

## [1.2.427] - 2026-10-27

### Added

- Dominevo Types: Shared types, interfaces, and model catalogs for the Dominevo detection ecosystem.
