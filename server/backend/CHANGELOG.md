# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.286] - 2027-01-02

### Added

- Routes for the notification row actions: silence a row's device, take a device out of a rule with a preview and an undo
### Changed

- A media connection carries the cameras whose values its person may read today through the event path; a notification pass, a device credential and a share link read none, and the connection ends when that reach shrinks

## [0.1.285] - 2027-01-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.284] - 2027-01-02

### Changed

- An administrator's attention read says which consumables can be marked as replaced

## [0.1.283] - 2027-01-01

### Added

- A person limited to the apps granted by name keeps that limit through a save: an access that leaves it out is refused unless the limit is removed on purpose, and a stored access this server cannot read gives the person nothing until it is saved again

## [0.1.282] - 2027-01-01

### Added

- Two methods serve the settings page of an app: the sections an addon flagged for it, and a person's own values, checked against the declared fields before they are stored.

### Changed

- Reading the home settings of an addon through a session is for administrators.

## [0.1.281] - 2027-01-01

### Fixed

- The slow call line says how long the hub had been up

## [0.1.280] - 2027-01-01

### Changed

- Carries the offline copies of Media and the temperature and humidity helpers

## [0.1.279] - 2027-01-01

### Changed

- An addon package whose addons moved into another package of the same author is no longer loaded beside it, and is removed once the new one runs
- A package replaced by another is removed, and the update's backup cleared, only after the moved addon has really started; uploading the replaced package is refused

## [0.1.278] - 2027-01-01

### Changed

- An administrator can list a hub's live-protocol connections and run a short live-protocol test

## [0.1.277] - 2027-01-01

### Changed

- An administrator can give a film or a series another folder: the new media library methods are served
- The server closure ships werift 0.29.5, with the patch that writes each protected packet once

## [0.1.276] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.275] - 2027-01-01

### Changed

- Author keys of native apps: an administrator can list, accept and forget them

## [0.1.274] - 2027-01-01

### Changed

- A device credential revocation that found nothing to revoke is no longer logged at info
- Administrators can manage the files of a film or series in Media: a bin with restore and a history.

## [0.1.273] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.272] - 2026-12-31

### Changed

- A device fault can declare that it only says the device is not reachable.
- A call from a separate add-on process to a system-only method (for example the snapshot diagnostics read while linked stills are taken) no longer lands on the camera driver and fails with 'method not found'

## [0.1.271] - 2026-12-31

### Changed

- The live protocol no longer needs to be switched on; the hub says which protocol to use when the app has no choice (WebRTC with a TURN server, otherwise its own).
- Links and the automations made in the app now run in one shared process instead of one each, so they use less memory and are ready sooner after a restart; an error in one is logged and it goes on, a process that stops answering is restarted and you are told, and a setting brings back one process each.
- A signed-in person can choose, from the app, how a doorbell reaches their own phones (doorbellCall.getMine / setMine)
- A doorbell calls or notifies a phone only while its owner may see that doorbell

## [0.1.270] - 2026-12-31

### Changed

- Fixed: after a hub restart, a feature added to a device whose target was not ready yet no longer waits for every composed device to be declared, and composed devices are declared several at a time.
- Fixed: a doorbell or lock feature that is rebuilt no longer loses a press made meanwhile, rings for a switch that was already on after an outage, or goes back to an older state.
- Discarded tracks: the threshold report and the labelling queue are served by the hub, replacing the label census.

## [0.1.269] - 2026-12-31

### Added

- Administrators can correct a wrong film or series match through the media library API.

## [0.1.268] - 2026-12-31

### Changed

- Fixed: a doorbell (or other added feature) fed by a linked switch no longer stays deaf for a couple of minutes after a hub restart, and a device link waits quietly for its source device to come up.

## [0.1.267] - 2026-12-31

### Changed

- The detail of a light, blind or other device group now lists the ids of its members that the person asking may see, so a phone dashboard can show them.

## [0.1.266] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.265] - 2026-12-31

### Changed

- A test notification with camera media attaches it only when the phone's owner may see that camera; four hub and administrator methods are declared as administrator-only.

## [0.1.264] - 2026-12-30

### Added

- The hub writes one log line for each request that takes more than two seconds on its side.
- An Android phone can register for doorbell calls and be rung; it receives calls only, no other notification.
- A person who was given only some cameras can now set up notifications and answer calls on their own phone.

### Changed

- The signed-in app can ask for the camera of a ringing doorbell call, also on a home reached over http.
- A doorbell call answered in the app can be hung up from the same phone: declining it ends the call and its live view.

### Fixed

- The doorbell device page names the phones registered for calls only, which a notification never reaches.

## [0.1.263] - 2026-12-30

### Added

- A live-view pass of a doorbell call stops working, and its open streams close, as soon as the call ends for that phone.

## [0.1.262] - 2026-12-30

### Changed

- A notification file can be announced before it is ready, and the hub answers when it is expected.
- A page of another origin may send the talk session in a header

## [0.1.261] - 2026-12-30

### Fixed

- A device that finds out what it is made of while it is being added offers its forms at once, not after the next restart
- A device removed while its new settings were loading no longer comes back
- A device that is built again because it found out what it is made of keeps its new form; half a second later the old one could turn it back or cancel the change
- An ESPHome or Homematic device that could not be built again after its parts changed is tried again the next time it connects, not only after a restart

## [0.1.260] - 2026-12-30

### Added

- The preview of a change of form lists what is lost: dashboards and people's access that name the part, its tags and its name in templates

### Fixed

- An addon that also runs on another node lists its widgets once, and a call meant for one addon of a node is no longer answered by another
- Making a device one of its parts moves the groups and customised devices that use the part; they were refused before
- A device that becomes one of its parts is still never proposed by the assistant when the part's name says gate, garage or door; for one changed earlier, give the device that name or role
- A change of form that stops half way, because an addon could not write, is finished by itself
- The role you gave a part goes with it when the device becomes that part, and leaves again when you change the form
- A refused change of form lists each reason once

## [0.1.259] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.258] - 2026-12-30

### Changed

- The hub answers why a change of form is refused or waits as codes the page translates; reasons noted by an earlier version stay readable

### Fixed

- Changing the form of a device is refused without a confirmed preview whenever it would join or separate a part

## [0.1.257] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.256] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.255] - 2026-12-30

### Added

- The live view inside a notification can use the live video connection, for its one camera, and ends with its link

### Changed

- Setting up a live video connection stops as soon as the app that asked for it leaves
- The hub names the login behind a request and a connection to an addon, and counts waiting media tickets once per person for the app and once for live views
- Starting to talk through a camera whose speaker is taken answers 409, in the language of the request

### Fixed

- A socket ticket of a phone's own credential keeps the phone it is of

## [0.1.254] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.253] - 2026-12-29

### Added

- The models folder of every node is a storage location: its size, the free space of its disk and a limit on the space to keep free, which stops downloads and never deletes a model.

### Changed

- A model sent to a node is refused before anything is written when it does not fit above the free space limit of that node.

## [0.1.252] - 2026-12-29

### Added

- A push names the camera of each live view it carries, and gives up the second live view before any picture when it is too long.

### Changed

- Deleting a person also removes their AI accounts with the keys and the models they chose, and what an addon could not remove at once is retried until it is done
- What belongs to one person, such as the key of their AI account, is not shown on the Secrets page or in the storage browser
- Deleting a person goes on by itself also after a start in which it could not be read what was left; the settings-store methods of the API do not serve the tables of the keychain, and a refused reveal is in the audit

## [0.1.251] - 2026-12-29

### Changed

- The API serves ai-engines and ai-engine-runtime in place of the engine methods of llm

### Fixed

- A model sent to a node gets its name there only when all of it has arrived, and a file the hub lacks is named in the log
- A detection model larger than 1 GiB is not sent to a node: the answer says its size and the limit
- A package or model prepared for a node that never collects it leaves the memory of the hub after 5 minutes

## [0.1.250] - 2026-12-29

### Changed

- The hub answers an app that asks for its proof at once, also after a pause and on a hub without a tunnel; the addresses on the Network page no longer wait for the tunnel
- A tunnel event always wins over a status answer that was asked before it, and a change of the hub's addresses during a read of them is read a few seconds after it

## [0.1.249] - 2026-12-29

### Changed

- The card of an action asked for in chat says when what it turns on goes off again.

## [0.1.248] - 2026-12-29

### Changed

- An app that shows live cameras also gets the cameras its person is given meanwhile, without being opened again
- The hub has an identity key of its own and proves with it, at each of its addresses, that it is your hub (GET /api/hub-proof, GET /api/hub-identity); auth.getHubIdentity also tells a signed-in app whether calls from home come through a gateway

## [0.1.247] - 2026-12-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.246] - 2026-12-28

### Changed

- API routes for AI abilities, ability tests and personal model choices
- An app at home or on the mesh network can open the live connection over an encrypted data channel where a secure WebSocket cannot open

## [0.1.245] - 2026-12-28

### Added

- The notification rules capability lets a signed-in person list and set the cameras whose notifications they stopped for themselves

### Changed

- An ordinary person may place a chart on a dashboard for the devices they may view, and reads the widgets add-ons bring to dashboards. A device that is not theirs is refused like one that does not exist.

## [0.1.244] - 2026-12-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.243] - 2026-12-28

### Changed

- The assistant tells blinds and shutters, curtains, awnings, gates and garage doors apart: all the curtains moves no shutter, and a cover of unknown kind is left out and named
- When a name or a room is not found, the assistant names what there is; garage doors are always left to the hand of the person

## [0.1.242] - 2026-12-28

### Changed

- The names of the apps follow the language the app is shown in, also when the profile of the person has another one
- The assistant shows the first four cameras when all of them are asked for, and for a place no camera has it names the ones there are

## [0.1.241] - 2026-12-28

### Changed

- The assistant can show the current picture of a camera to the person who asks, with that person's own permissions
- The names of the apps in the menu, with their sections and groups, are in the language of the person who asks

## [0.1.240] - 2026-12-28

### Changed

- The values of a service are read through the services of the hub, with the access of the signed-in person
- The API reads and sets the name Dominevo keeps for a lock's user.

## [0.1.239] - 2026-12-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.238] - 2026-12-27

### Changed

- The media library can find, read, follow and stop following a TMDB movie collection (searchCollections, listCollections, getCollection, getMovieCollection, followCollection, unfollowCollection, refreshCollection).

## [0.1.237] - 2026-12-27

### Changed

- A node compares its container image with the newest released image, no longer with the npm version of the server.
- An update check with no answer, or a node still loading its addons, no longer clears the updates already found.

## [0.1.236] - 2026-12-27

### Added

- The assistant can propose changes of the home: the hub checks each one with the person's own permissions, shows what would change, and carries it out only after that person confirms. Locks, alarms, sirens, valves, doors, gates and garages are never proposed by themselves; a script the hub cannot read is, with a notice on its card.

### Changed

- The assistant's weather function says it is for outdoors and points a question on a room to the devices.

## [0.1.235] - 2026-12-27

### Changed

- A notification kept in front makes the others reach the same phone without a sound for a few minutes; alarms, dangers and urgent ones still sound. Calendar rules have the choice too.
- An app file can be asked for by its SHA-256: the hub answers exactly those bytes, which a device may keep for ever, or says that the file is another build.

## [0.1.234] - 2026-12-27

### Added

- An addon can serve many cameras on one secure socket: the hub tells it what the person may watch, checks it again every 30 seconds, and ends the connection when a camera is taken away.
- Addon sockets take a one-time ticket from a page without an origin of its own.

### Fixed

- Dashboard widgets now show the online nodes and each node's load, temperature and disk, and the hub's own records are no longer listed as leftovers.
- A node's processor load on a dashboard widget is the average of the last 5 minutes.
- A slow or silent node no longer delays the other dashboard values, and stays listed as online with its figures unknown.

## [0.1.233] - 2026-12-27

### Changed

- The MCP and the Chat app can ask short questions about the home, each answered with what the person who asks may see
- Questions about the home are answered in time also when a part of it does not answer, and leave out what sensors and sound reported when asked what the cameras saw
- Questions about the home name the devices whose node is away as not known, and leave out devices that have no state to read

## [0.1.232] - 2026-12-27

### Added

- Phone widgets can ask for low batteries, consumables, offline devices and, for administrators only, the state of the system, the cluster and the recordings (planning#1667)

### Fixed

- Calendar digests: a digest set for an hour that a clock change repeats is sent once, one set for the hour it skips is sent that day too, and one with a time window longer than a day and a half, which was never sent, is now sent when the window ends. One that is more than a day and a half late is not sent; the log names it when no newer one is due. A calendar that does not answer no longer stops the other digests.

## [0.1.231] - 2026-12-27

### Changed

- Weather forecast for home, for places an administrator adds for the house and for those each person saves, from a built-in source that needs no key. Phone and watch widgets can read it.
- Deleting a user also removes the weather places they saved.
- A condition that cannot be read is now "not known" instead of false, in every automation and scheduler, the ones you already have included: "NOT (the door is closed)" no longer counts as true while the door cannot be read, so the automation does not run, and its run list says what was not known. Active after the update, nothing to save again.
- In a condition, "is different from" a number or an on/off value no longer counts as true while the device says it has no value, so an automation that ran for that no longer does. The trigger "becomes different from" is unchanged. It does not count as false either: the same value coming back does not start the automation again.
- "Else" no longer runs when a number or an on/off value of the condition is empty: neither side runs, and the run says why.
- A loop ends, and its run says why, when a number or an on/off value of its condition is empty; it used to go on.
- "Any of" is true as soon as one part that can be read is true, and "all of" is false as soon as one is false, whatever the order of the parts; one that could not be read could stop the whole rule.
- The condition of a dashboard widget follows the same rules: the widget is hidden when what can be read already says no, and still shown when nobody can say. A condition that needs a number the device has no value for hides it, unless it says NOT or "is different from".
- A "for 10 minutes" in a condition no longer counts the time in which the value could not be read: it goes on from where it was when the value is back. A value the device says it does not have starts the time again, except for "is different from", which waits.
- The hub has one place to read what add-ons know beyond the devices, with the access checks in it. No add-on offers anything there yet, so nothing changes on screen

## [0.1.230] - 2026-12-26

### Changed

- A counter that did not move for more than a week keeps its last value in the history charts
- The media contracts carry the conversion slots and the reason detection-busy, for Media Conversion's new limit; ships together with Media Conversion and Media Library

### Fixed

- An API answer keeps its status and content type when it is compressed, so a tunnel, a proxy or a monitor sees a refusal as a refusal

## [0.1.229] - 2026-12-26

### Fixed

- A weather station opened on the Watch lists every reading it has (temperature, humidity, pressure, wind, rain, sun), each with its name and unit, instead of three numbers without a name.
- A value that rounds to zero is shown as 0, never as -0.

## [0.1.228] - 2026-12-26

### Added

- The request census also shows the largest message received for each method, never its content.

### Changed

- The API socket takes messages of up to 64 MiB. A larger one ends that connection only, and nothing in it runs.
- The size of preferences, stored records and the arguments kept in a device's command history is checked before they are written out, not after.
- The types a client notes beside a request are checked against its content before they are applied; one that does not fit is refused.
- The log of an unknown request keeps only the start of its name.
- A call an agent's addon makes through the hub is recorded under that agent
- The calls an agent passes to the hub leave out installing, rolling back or deploying an addon, restarting a node or the server, or reading the hub's logs and the raw settings of addons. An addon on an agent can still ask for a restart of itself, and the update buttons of a notification still ask for the latest version
- An update is refused when the version asked for is neither a version number nor the name of a release tag
- An agent whose declaration the hub finds invalid says so in its log and waits for the next change, instead of sending the same one again for ever
- A sign-in that arrives through a reverse proxy the hub was not told about is treated as coming from outside the home network: it always asks for the second factor. The log names the proxy once; add it under Trusted reverse proxies on the Authentication page
- A hub bound to one address with DOMINEVO_HOST says once in the log at start that its tunnels cannot reach it there
- Attempt limits count an IPv6 client by its /64 network, and pending command-line sign-ins count like every other sign-in
- Recorded footage, stills, clips, detection pictures and exports follow each person's camera access on every request; the People, Plates and export lists show the rows of the cameras a person may view.
- Open media sessions follow a change of a person's cameras within 30 seconds.
- A media session played from a named node follows a change of a person's cameras, and ends at sign-out, like one on the hub.
- Who watches live, and which connections failed, are listed for the cameras a person may view.
- A media session that a node could not close after a change of a person's cameras is closed at the next review.

### Fixed

- A request the hub cannot read gets its own answer over the socket; the other calls sent with it are no longer left waiting.

## [0.1.227] - 2026-12-26

### Changed

- A device found on the network that another integration already added is shown as already added and cannot be added twice; one whose integration is off cannot be added until it is turned on; dismissed devices can be restored.

## [0.1.226] - 2026-12-26

### Fixed

- An addon's own web page or stream is told whether the signed-in person holds the permission it asks for, and a token never counts as that person there; apps of people need this version for the chat with the hub's model
- The audit log shows each source's own rows: a source was answered with the rows of another one

## [0.1.225] - 2026-12-26

### Changed

- A person who deletes something still in use is told so without the names of what uses it; only an administrator sees them
- A stored password or key belongs to one addon, also when addons share a process. Update the agents together with the hub: until an agent is updated, addons that share a process there cannot read their stored keys; nothing has to be entered again.
- A motorised door is treated as a gate in a camera's notification: shown by default, and run from a phone only while it is unlocked. A choice you already made for the camera is kept.

### Fixed

- An agent can speak only for the addons that may run on agents, and provides only what those addons declare: never a way to sign in, the device list or the shares. What it is refused is named in the hub log.
- A registration the hub cannot read is refused and named in the hub log; it no longer stops the hub from starting, and the other agents are not affected.
- An agent can no longer change the settings of a device through an addon that runs inside the hub.
- A function provided both by the hub and by an agent is answered by the hub, unless you chose the agent's.
- The settings store no longer accepts the names of the storage engine's own tables, from any addon, and it refuses an input that does not match its definition.

## [0.1.224] - 2026-12-26

### Added

- The sign-in audit names the session a one-time code opened, and records a passkey an administrator adds for a user.

### Changed

- A paired agent can no longer use the hub's functions for users, passkeys, sign-in tokens and device certificates; it can still read the user list.

## [0.1.223] - 2026-12-26

### Added

- The sign-in audit now records a sign-in code created or used for another app or browser, and a passkey being added

### Changed

- People without administrator rights can read the history charts of the devices they were given access to; any other device is refused.
- A robot vacuum offers Stop while it cleans or is paused, Pause while it returns, and a robot offers Start after an error; a command its integration does not support is no longer offered
- The device page is told the device's faults and since when it is offline; a time that is not known is left out
- Opening or closing a garage, a gate or a door from its device page asks for a confirmation first
- A person who is not an administrator no longer sees, in a device's history, words learned from other devices; places and presence are shown to their owner and administrators only, and free text to administrators only.
- A history chart with too many points for its period no longer starts with a line drawn from an older value, and the hub logs which device was cut
- The first bar of an energy chart with too many points shows the growth since the bar before it, not 0
- Arming the alarm in a mode outside its schedule now fails and says that nothing was armed, instead of answering done: the remaining steps of an action that does it do not run
- A device tile, the watch included, says why an alarm was not armed instead of a plain not possible

### Fixed

- The sign-in steps for passwords, two-factor codes and account links can no longer be called over the API with a token; signing in and linking an account work as before
- The API no longer returns a password hash to anybody

## [0.1.222] - 2026-12-26

### Added

- An alarm notification too large for a phone gives up the other alarm modes before a picture (#1550)

### Changed

- An alarm notification too large for a phone keeps Disarm as its last button (#1550)
- A widget can use the least and the most a value was today, on the hub's day, only for values the person can already read
- Grids of devices can have a title of their own; an app that does not know titles does not remove it

### Fixed

- An account link gives only what was consented to: signing in, passkeys, two-factor sign-in and the password need a real sign-in

## [0.1.221] - 2026-12-26

### Changed

- POST /api/notify takes blocks, a list the app draws; the body may then be left out
- Log lines about a refused request name the addon's plane only, never the token in the address
- A device heard on the network without its address no longer replaces the known address with a name the hub cannot resolve: cast TVs are not reported offline while they are on

## [0.1.220] - 2026-12-25

### Changed

- A formula of a dashboard never gets the credentials in an address
- The names, descriptions and settings of addon widgets are answered in the reader's language
- The hub works out the automatic widgets of a dashboard, each person seeing only the devices they may see
- People who are not administrators no longer receive the login inside relative or broken addresses of a device

## [0.1.219] - 2026-12-25

### Fixed

- An access token without administrator rights no longer reads the personal notification settings of people, and cannot switch them off or delete them. Administrators see and change them as before.

## [0.1.218] - 2026-12-25

### Changed

- Deleting an integration is refused, and says which devices, when some of its devices could not be removed: before, it left them without an integration

## [0.1.217] - 2026-12-25

### Added

- New capability notification-audience: an addon with limited content is asked before each notification who may see it.

### Changed

- A group member who may not see what a notification is about is reported as skipped for that reason, and its fallback member is notified.
- Hub: administrators can search for TVs on the network that are not added yet, and add one

## [0.1.216] - 2026-12-25

### Changed

- A device is always added under an integration: the hub picks the default one, creates it when the addon has none, and refuses with a reason instead of leaving the device without one

## [0.1.215] - 2026-12-25

### Changed

- A node that restarts for an update reports the version it really runs, and an online nobody confirmed after a restart is marked as assumed (#1580)
- Walkie-talkie: the live audio socket of a phone or watch reaches the walkie with the device it was opened from. The hub never sent it before, so the walkie refused every such socket
- A WebSocket to an addon also carries the device a device credential is bound to, and an addon route never receives a caller header written by the client
- The media library API reads and sets the age limit of a person
- The live and recent event streams tell a non-administrator that an add-on's event happened, and no longer what it says: the title of a film that is ready could name one hidden from them

### Fixed

- What the hub itself answers for an addon's file route (sign-in needed, not allowed, too many requests, an error) is never kept by a browser cache
- The images and fonts of the web app are kept by the browser and no longer downloaded again at every opening
- A sign-in renewal can carry a retry key: asked again after a lost answer, it gives the same new token instead of ending the session
- After a change of owner, the location history of a phone that has not moved starts at its first report instead of staying empty until it moves

## [0.1.214] - 2026-12-25

### Changed

- Calendar digests and reminders: a destination that is still owed is logged when it starts, changes and ends, not at every retry; a digest or reminder that is given up names each destination that missed it with its own reason, and a switched-off destination has its own
- A calendar digest or reminder no longer goes to a destination that could not be checked: a person who is no longer an administrator cannot reach somebody else's device while its add-on starts
- The media library API lists a series' absent episodes, a film's trailer and what was watched

## [0.1.213] - 2026-12-25

### Changed

- The API has one door for the notification rules of every add-on; the separate calendar notification calls are gone
- The hub serves the rules of the apps (app-rules): one door that decides who may read and change a rule an add-on offers
- A digest or a reminder is not sent when its owner is deleted, disabled or no longer allowed to see the calendars; one app rule that cannot be read no longer hides the others; the refusals and the errors of a rule are in the language of the person

## [0.1.212] - 2026-12-25

### Changed

- Rebuilt against updated dependencies.

## [0.1.211] - 2026-12-24

### Changed

- The sign-in pages for the app follow the lighter orange button with dark text in the light theme
- A water heater under a camera takes the heating colour only while it heats
- The hub answers which devices a person reaches when they save a dashboard
- Dashboards are open to administrators only until the dashboards app ships
- The dashboards changed hint reaches only the people who may open that dashboard
- A dashboard that names a device removed from the hub is told the device is not visible, instead of being asked to try again without end.
- A removed device is recognised as gone also when the hub missed the removal of another one
- Each person can choose which value and controls of a device they see in the app, without changing the operator's choice; device lists can be grouped by source and by the rooms of folded children

## [0.1.210] - 2026-12-24

### Fixed

- Reviews load again, and notifications and personal devices again reach the non-admin users who may see a camera. Addons could not ask the hub who may see it.

## [0.1.209] - 2026-12-24

### Fixed

- People who are not administrators see their cameras and tiles on the Apple Watch and in phone widgets again; phones and watches already paired are corrected when the hub starts
- A stream between two nodes opened by an addon no longer fails with "socket hang up" on Node 24.24, and one that gets no answer fails after 10 seconds instead of waiting forever

## [0.1.208] - 2026-12-24

### Changed

- A device keeps a feature (PTZ, audio, reboot ...) while its capability is only not registered yet at hub start, after a provider restart or an agent reconnect. A provider that stops, restarts or crashes no longer costs a device a feature. A feature is removed 30 seconds after a provider running on the hub withdrew the capability, if that provider is still connected and the capability is still absent; when the operator switches off a capability only an add-on wrapper provided, once the device's connected provider is known not to serve it itself; or when the capability it depends on was removed. Not covered: a capability withdrawn by a provider on an agent, a switch-off on a device hosted by an agent or composed from others, or a capability that disappears across a provider restart, keeps its feature.
- The notification-answers capability is known to the hub (routing, caller stamp, API explorer and catalogue)

## [0.1.207] - 2026-12-24

### Changed

- The npm download cache of a node no longer grows without bound: it lives in the data directory and is emptied after an install when it is over 1 GB

## [0.1.206] - 2026-12-24

### Changed

- The hub serves the calendar reminder settings and the reminders of a calendar event to the apps

## [0.1.205] - 2026-12-24

### Changed

- The phone's open button gets a typed destination and icon from the hub (detections open the camera at the event moment)
- A personal notification group stops posting (token and magic code) once its owner is deleted or disabled, a group owned by a non-administrator is always personal with members checked against the new owner, the 50-group limit holds under concurrent creates and hand-overs, a person's history reads through an index, and image URL imports are throttled per person
- POST /api/notify with a token narrower than the whole scope (an administrator's narrow token included) now posts as its own user and reaches only the groups that user owns; a group with no owner, or another person's group, is refused. To post to such a group, use that group's magic code or a full-scope token
- An addon update, a deploy or a server-update convergence no longer makes a starting runner die once on a missing package.json: the new copy is built beside the folder and swapped in by two renames, a swap killed half-way (a rollback included) is repaired at the next boot, and a failed manifest write after a swap puts the previous copy back
- A disabled customization whose target device is gone is logged at debug instead of error.
- An operator can choose a device's main value and controls: the choice is stored on the device and drawn on every surface
- Moving a calendar event to another calendar copies it first, asks what a copy would lose before writing, and never moves one occurrence of a series alone
- Device tiles offer both directions while a device state is unknown; camera controls carry a tone
- A caller who may not run a fan's oscillation no longer sees its controls, and an oscillation write the device refuses is reported as refused instead of ok. An app that predates the oscillation fields shows "—" for the angles, no selection, both groups drawn, and a press that does not apply does nothing
- A new notification-send capability lets an installed addon raise a notification for named people and cancel it by its own key; the caller addon is stamped by the transport, also for addons in a grouped runner.
- New ai-assist API (availability, generate, translate, cancel, policy, people usage) behind the ai.assist feature
- A thermostat, plug or shutter that kept firmware or diagnostic children is shown as itself on tiles, widgets and the watch, not as its update child; climate tiles show the current temperature
- A thermostat or water heater linked to a camera appears in the camera's quick controls and notification controls: one tap turns it off, or back on in the mode it last ran (with none recorded, the mode its page's button starts)

### Fixed

- An addon update reports a failed start (with the reason) when the new runner crashed or the crash breaker tripped, instead of logging that the addon restarted
- A notification sent to a group no longer loses the person whose phone push failed on a brief network error: that member alone is retried with backoff, and a failed push now logs its cause (host, addresses and ports hidden); a member already reached by its fallback is not retried
- A device is no longer built from a stored-metadata or config read that failed: it waits for a retry instead of appearing as a generic device with its name reset or its config overwritten
- A provider's boot restore no longer drops every device when one config read fails, and a device list that was unreachable at boot is retried

## [0.1.204] - 2026-12-23

### Changed

- Rebuilt against updated dependencies.

## [0.1.203] - 2026-12-23

### Added

- New hubs and updated hubs install the core native apps addon by default; the apps it carries stay off until the viewer supports them.

### Changed

- A personal push now carries a neutral visible line (New notification, open the app to see it, in the hub language) under Dominevo, so a banner shown when the phone could not open the sealed content is never empty.
- A personal push whose rule or event id has a space or a non-ASCII character is collapsed by a hashed id, so the relay no longer refuses it and switches collapsing off.
- A container that folds into its child now also takes the child's room, area, name and icon when the container has none of its own; the child's history and per-device settings are dropped with it
- A container device can be changed to another form it lists, or adopted in one; the choice survives every register and a refused change stores nothing (planning#1459)
- A device that offers several forms now keeps the operator's choice even when the provider registers with an older reading of it, and a form change racing an automatic fold can no longer overwrite an applied fold
- A device whose container folded a child into itself no longer logs a warning on every probe for the skipped child
- A device that changes every few minutes no longer uses up a phone's widget refresh allowance: each device has its own small share, so a light still refreshes in seconds

## [0.1.202] - 2026-12-22

### Changed

- A notification still taken by an addon is now captured through the snapshot service (also when the camera driver runs on the same node), so a fresh door-open picture is no longer dropped as stale.
- Code blocks are bundled against the lean types build, so each block's process needs about 300 MB less memory; blocks restart with the next hub start. A multi-file block can now import zod and other packages (it failed to compile before).
- A block whose build is current starts without recompiling, and a block whose compile fails on a node still runs its last good build of the same source (the failure is shown on the block)
- ops_status and ops_update_check moved to the hub: the node list comes from the cheap registry, a failed read answers a fixed reason code, and the latest CLI version is read from npm by the hub (timeout, cached)
- Hub-side accelerator report method
- The hub answers ops_logs: ring first, then the persisted destination, grouped with counts, around-an-id context, scrubbed, bounded in window, rows and bytes
- The Calendar and Intercom apps get their own default addon, which carries their bundles once the apps are ready; nothing changes for the operator yet.
- The app list shows one entry per app id; a hub-served app wins over a built-in one, whatever the load order.

## [0.1.201] - 2026-12-22

### Changed

- The generated API routers serve pipelineAnalytics.getTrackFunnel and getOccupancyAudit.
- An assistant's refresh of adoption candidates refuses while auto-adopt is on for the integration; a half-finished exporter creation, room placement or camera link edit names what was done and what was not, and a candidate list cut at the page cap says so
- An assistant can list an integration's adoption candidates (bounded page), refresh them, and adopt devices a person picked by id (at most 20 per call, with a preview)
- An assistant can place a device in a zone or room, or move a room under a zone, by name, after the user confirms.
- An assistant can link or unlink picked devices on one camera, by id, after the user confirms; a container is refused and its children listed.
- The camera controls version now changes when the linked order changes, so the viewer app refreshes its list after a reorder.
- A person restricted to some cameras sees ops_events in the MCP catalog, and the call still needs named cameras inside the grants

## [0.1.200] - 2026-12-22

### Changed

- A phone's home-screen widgets now reload when a device they show changes state (door, light, lock), within a per-phone push ration

## [0.1.199] - 2026-12-22

### Fixed

- A device tile answered right after a command now shows the state the hub holds for it, not the one before the tap
- The Calendar app appears in the viewer's app drawer: apps declared by a built-in addon now carry its id

## [0.1.198] - 2026-12-22

### Changed

- A notification group whose stored image is the retired form can be edited again, and the retired notification-bucket purge no longer fails the boot when a delete is refused

## [0.1.197] - 2026-12-21

### Changed

- A notification's live view and linked devices are now read with the phone's own credential (GET live/<ref>, GET controls/<ref>); the live view token is stateless and the linked-devices pass is gone.

### Fixed

- A notification about a device with no linked controls no longer carries an empty linked-devices block

## [0.1.196] - 2026-12-21

### Changed

- Matter locks with a door-sensor customization now fold into their device
- The Calendar app appears in the viewer's app drawer

## [0.1.195] - 2026-12-21

### Fixed

- Matter locks and other declared folds now merge into their device even when the lock had a customization

## [0.1.194] - 2026-12-21

### Fixed

- Phone notifications show their picture and GIF again: the app push had kept only the live links since media moved to the hub store

## [0.1.193] - 2026-12-21

### Changed

- A container the provider declares foldable (a single-lock Matter node) is folded automatically once its references can all be re-pointed; the manual deviceManager.applyContainerFold method is removed
- Automations triggered by a remote button (any action beyond on/off/toggle) are no longer reported as unreadable when a device is re-pointed or removed

## [0.1.192] - 2026-12-21

### Changed

- A phone reaches a notification's live view, linked devices, rule buttons and full push content through one opaque delivery reference; the camera and the internal delivery id no longer appear in any path (old forms are refused)
- Notification deliveries persisted before this update answer unknown on their live, controls and button paths until they age out (up to 24 h)
- New deviceTiles.getDeviceDesigns answers the design of up to 32 devices at once, each with a version that changes only when its design does.
- Each user can keep grid presets on the hub (deviceTiles list, get, save and delete); a removed device is dropped from every preset.
- Saving a grid preset refuses a newly added cell naming a device the caller cannot view; a store failure is an error
- The grid-preset removal reconcile is armed once the hub is ready, so its first pass reads device-manager's tombstones instead of failing at boot
- The doorbell call list is shown again on a doorbell camera's device page when its provider runs forked, and a failing device-config section is logged once per episode instead of on every poll.

## [0.1.191] - 2026-12-20

### Added

- Generated routers carry the geocoder and map-provider capabilities.
- listTrackNotifications is served on the pipeline-analytics cap (admin)

### Changed

- MCP tools are thin layers over backend cap methods
- A personal device's position history now yields its stays (where it stayed, for how long, with an address) and whether it is moving on from the last one
- Artifacts can now hold GIF and MP4/M4A media on the hub's artifacts storage, streamed with byte ranges, resized on request, and shared through short-lived public links that expire after use.

## [0.1.190] - 2026-12-20

### Added

- Generated routers carry the geocoder and map-provider capabilities.

### Changed

- Calendar events can be created, edited and deleted from Dominevo (calendars.edit feature, off by default); Google calendars need a new sign-in to become writable
- A container can fold into its primary child: the provider declares it, deviceManager.applyContainerFold re-points references, then removes the child
- Applying a container fold now requires the Matter broker to carry the endpoint's settings onto the node first.

## [0.1.189] - 2026-12-20

### Changed

- readValues answers node and pipeline metrics to administrators; a widget presets list is served
- Saving the viewer.widgets preference now refuses a widget design that is not valid or is over the size limits, and a pipeline fps/dropped read fails instead of showing a partial total

### Fixed

- A builtin addon's asset URL now serves only files under its own assets folder; package.json and dist files of the closure are no longer readable without a session
- An installed addon's asset URL serves only assets/, dist/rn-app/ and its manifest icon; package.json and server code answer 403

## [0.1.188] - 2026-12-20

### Changed

- Rebuilt against updated dependencies.

## [0.1.187] - 2026-12-19

### Changed

- The hub keeps a bounded library of shared widget designs (device-tiles listSharedDesigns / publishDesign / unpublishDesign); a cap change, the server needs a force-publish
- A phone or watch credential's device-access answer follows the same owner-reach rule the API enforces
- A phone or watch credential minted before a new grant existed is re-minted at the next registration, so the calendar widget works without waiting for a rotation

### Fixed

- A watch or phone tile tap on a device that is already in the commanded state now answers ok instead of a stale refusal, and a command whose tile still shows the old state is reported pending.

## [0.1.186] - 2026-12-19

### Changed

- Rebuilt against updated dependencies.

## [0.1.185] - 2026-12-19

### Fixed

- A phone's or watch's own device credential is granted the personal-device-self capability (walkie-talkie, answer and decline a ring), never registration, adoption or unregistering.

## [0.1.184] - 2026-12-19

### Added

- Pipeline analytics serves discarded tracks: births retracted as near-misses are kept for a week, with the same structure as a track, and can be labelled.

### Changed

- Walkie-talkie wakes a phone through its call push and a watch directly; the PushToTalk token is gone, and the targets list the cameras with an intercom.

## [0.1.183] - 2026-12-19

### Changed

- Rebuilt against updated dependencies.

## [0.1.182] - 2026-12-19

### Added

- The iPhone Intercom screen has its entry in the app drawer.

### Changed

- A person holding the new Calendars (calendars.view) permission can read the hub's calendars from a phone widget, 62 days at most per call

### Fixed

- The Watch device list folds a device's children under it the way the admin Devices table does, so a switch's ports no longer appear as separate devices

## [0.1.181] - 2026-12-19

### Changed

- Walkie-talkie between household devices: the app can talk to a device or a notification group through the hub (live audio, a push wakes the receivers, a per-device do-not-disturb), on a new walkie data plane of the personal devices builtin

## [0.1.180] - 2026-12-19

### Changed

- Watch sections list a device container in place of its children; a container's tile answers from its primary child and keeps the container's name and icon.

## [0.1.179] - 2026-12-18

### Changed

- Rebuilt against updated dependencies.
### Changed

- The Watch device sections list a container instead of its children, and reading a container answers its primary child's tile
### Added

- The hub's tRPC router exposes the stream broker's offerHlsRelay method (answers not-implemented until the LL-HLS producer lands)

## [0.1.178] - 2026-12-18

### Changed

- Rebuilt against updated dependencies.

## [0.1.177] - 2026-12-18

### Changed

- Watch thumbnails load again, and the watch lists its rooms: rooms now come from the areas.
- Every signed-in person, and every credential minted for one, can read their own notification history, including what was sent to a group or bucket they belong to (notificationOwnHistory.getOwnHistory, moved out of notificationRules).
- A paired phone or watch can read the values a widget shows (value, quantity and the unit and precision to draw it in) for the devices its owner can see, in one call
- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered

## [0.1.176] - 2026-12-18

### Changed

- Personal devices and terminal are builtins of the server closure; the retired installed packages are removed on every node

## [0.1.175] - 2026-12-18

### Changed

- A paired watch reaches its own notification history (notification-rules view grant); the admin reads stay refused

## [0.1.174] - 2026-12-18

### Changed

- Device tile sections: each room carries the icon picked in the admin UI (map-pin when none)
- Live-view grant offers talk only for a camera the talk plane accepts (intercom binding), and the answer says whether talk was granted
- deviceTiles.getDetail answers one device's whole hero under the getTiles access rules
- deviceTiles.runControl runs a device detail control under the same guards and refusals as deviceTiles.run
- deviceTiles.runControl refuses a locked phone any lock or alarm call, not only a guarded device's

## [0.1.173] - 2026-12-18

### Changed

- A paired watch or phone credential now reads the devices its owner can see (an admin: all, a user: their shared devices); its tiles are no longer refused with 'outside your device scope'
- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).
- New POST /api/notify route posts into a notifier group with a scoped token or the group's magic code

## [0.1.172] - 2026-12-18

### Fixed

- The hub no longer runs out of memory when notification targets are read while a notification group exists

## [0.1.171] - 2026-12-18

### Changed

- Notification group form: the look section (icon, colour, image) is shown only when a Dominevo app is a member, the colour is a #RRGGBB field, the image is edited through the group image methods, and look presets carry an image link imported once when picked
- A package folded into the server (same addon ids) is now removed from every node at healthy boot, skipped by agent scans, refused by install/update and never re-delivered; agents can run isolated any-node builtins from the closure

## [0.1.170] - 2026-12-17

### Changed

- Generated routers carry the new device re-point methods
- A device fold also re-points compositions (Customize links included), action steps and camera action links
- A notifier group's look image is stored in the artifact store (upload, https import, crop, preset, clear on the notification-groups cap); the old image format is still read
- Device pickers that require a capability (light sensor in Day and night, battery, temperature...) list devices again
- Media players take navigation and transport keys by remote role (sendKey, listKeys); the remote gains the four colour keys
- A media player's keys are answered at dispatch: listKeys merges the remote's bound buttons with the driver's own keys, sendKey presses the remote's first

## [0.1.169] - 2026-12-17

### Changed

- The device-history API gains recordCapSamples (a device records a trail of past readings at their own times); a personal-device report carries a batch of locations.
- Added notification-groups: an administrator posts to a notifier group from outside, with the same send limits as buckets, a 30-day post history and a look presets catalogue

## [0.1.168] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.167] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.166] - 2026-12-17

### Changed

- A public data plane (a token in the path) refuses a client address after 60 credential failures (401/403/404/410) a minute; successful requests are never limited

## [0.1.165] - 2026-12-17

### Changed

- The hub gates the watch talk plane on intercom create for the camera, in its own rate bucket

## [0.1.164] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.163] - 2026-12-17

### Changed

- A watch pairs through a one-shot grant and holds its own revocable device credential.

## [0.1.162] - 2026-12-17

### Changed

- Notification controls: a siren and a plain cover are off by default, a lock, gate and garage are on behind the unlock; each entry says whether it is guarded; device-tiles is served by the hub
- Live-media data planes are gated per camera by the same check as a WebRTC live view (refusal and unknown camera answer the same 404), with their own 420/min rate bucket per credential.
- The snapshot media plane answers only what live view would: the WebRTC live-view check runs on every request
- Watch live pictures: a gated live-media plane is now also enforced on its WebSocket upgrade, with the same 404 and rate limit as HTTP
- Phone push credentials keep the pictures of a notification under the gated live plane: their live-view reach is their owner's, checked on each request (a narrowed owner takes effect within 30 seconds), so no re-pair is needed
- Device tiles: a read answers a revision token, so an unlinked, hidden or newly forbidden device or a language switch is never reported unchanged; a view-only caller is not drawn controls it cannot run

## [0.1.161] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.160] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.159] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.158] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.157] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.156] - 2026-12-16

### Changed

- The artifacts capability is mounted on the hub
- Device controls in a notification now carry the same icon as the device panel
- The live view opened from a notification can talk back on a camera with two-way audio, when you may talk on it

## [0.1.155] - 2026-12-16

### Changed

- The phone group mute methods are served

## [0.1.154] - 2026-12-16

### Changed

- A notifier group member no longer has a content filter (event kinds / classes); a stored filter is ignored

## [0.1.153] - 2026-12-16

### Changed

- A group's app members each receive their own media list: the group's attachments no longer reach a phone as signed links

## [0.1.152] - 2026-12-16

### Changed

- A notification group with no icon or image sends no sender face: the phone shows the app icon and the plain title

## [0.1.151] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.150] - 2026-12-16

### Added

- A camera's notification can leave out chosen linked actions; hidden actions and devices are listed on request and still refused when run.

## [0.1.149] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.148] - 2026-12-16

### Changed

- The phone app can ask for a fresh extension credential when its slot is empty or the credential was refused as expired or rotated, so its notification extension recovers on its own.

## [0.1.147] - 2026-12-16

### Changed

- Native extensions of a phone authenticate with a hub-issued device token: rotation, revoke on unregister or removal, typed 401 reasons and a per-token rate limit

## [0.1.146] - 2026-12-16

### Changed

- An image upload with Content-Type image/png reaches the addon instead of being refused with 415
- A camera's linked devices can be chosen for the notification controls (Show in notification); a camera's own function switches are off by default
- A notification shows only the camera controls meant for it: a camera's own function switches (PIR, chime, night vision…) are off by default, and the per-camera Show in notification choice is stored (its editor follows)

## [0.1.145] - 2026-12-15

### Changed

- A held remote key repeats on the hub at the IR protocol period (about 108 ms), so a TV sees a held key and accelerates a scrub
- A notification group has a look (icon and colour) that its app members show as the sender, and a live view through a group is minted per member for that member's owner
- Automations can be run by hand: Run now on the Build page skips the trigger and optionally the conditions, and the run is recorded as manual
- A manual run of an automation is kept until the automation takes it, so a run requested while its engine restarts is not lost; a request older than a minute is dropped
- A notification group's look can carry an image, and the notification-buckets capability can set or clear the image of a bucket or group (requestImageUpload hands out a one-shot upload path).

## [0.1.144] - 2026-12-15

### Changed

- The notification rules capability serves typed push actions (snooze, delete) for the app push.

## [0.1.143] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.142] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.141] - 2026-12-15

### Changed

- A camera's live picture can be served as a signed, expiring JPEG link for surfaces that cannot run WebRTC

## [0.1.140] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.139] - 2026-12-15

### Changed

- A single audit list on the hub merges the audit rows every addon keeps (auth, media library ...), newest first, and names any source that did not answer

## [0.1.138] - 2026-12-15

### Changed

- A group of covers now reports a position (the mean of its covers, rounded) so Alexa, HomeKit and the app show a percentage for it; the position stays unknown while any cover in the group reports none.
- Smart locks: a Matter lock operation now carries who did it (the lock's user slot, its name from the lock's own table, and how: PIN, RFID, fingerprint, face), on the fire, the device history row and the lock's last operation
- Lock users and credentials: a new lock-credentials capability lists a lock's users on request, creates, renames, enables and deletes them, and sets or clears their PINs (the PIN is never stored or logged)
- Temporary guest PINs for a lock: a new hub-only lock-guest-access service writes the PIN to a disabled user, enables it at the start and removes it at the end, retries a lock that was offline at expiry and alerts on a stuck revoke or an expired guest's unlock
- Automations can trigger on a lock only when a given user or method operated it, and rules judge the user the lock names even when its operation arrives just after the state change

## [0.1.137] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.136] - 2026-12-14

### Changed

- Rebuilt against updated dependencies.

## [0.1.135] - 2026-12-14

### Changed

- The hub routes the new personal-devices test doorbell call (sendSelfTestCall)

## [0.1.134] - 2026-12-14

### Changed

- Viewer update checks no longer fail with 'Failed to parse manifest JSON' when no update matches the app
- The hub reports its server version in system.info and every app in the apps list carries the version of its owning addon
- New public auth.getHubAddresses: the hub id, version and its origins by kind (LAN https, LAN http, public, other public); the LAN ones only to a caller on a private address.
- auth.getHubAddresses is rate limited and returns the LAN origins, hub id and version only to a caller provably on the LAN, never to an internet caller behind an untrusted reverse proxy.
- A device whose secret was lost from the keychain no longer blocks its settings form; the field reads not set and saving it restores the device
- A web client served from another origin, such as the desktop viewer, can open an addon WebSocket with a one-shot ticket (auth.mintSocketTicket)

## [0.1.133] - 2026-12-14

### Changed

- Device lists report whether a device has a function capability, and the linked-devices slot refuses a device that only reports on itself (battery, link) once its probe has finished
- Device lists report whether a device has a function capability, and the linked-devices slot refuses a device that only reports on itself (battery, link), but only once the device has been probed; a device without a probe keeps the type-based answer
- Viewer update checks no longer fail with 'Failed to parse manifest JSON' when no update matches the app
- The hub reports its server version in system.info and every app in the apps list carries the version of its owning addon
- Forgetting a cluster node also purges its device-history series, and forgetting an id that is not online cleans its data even when no row was left; the hub cannot be forgotten.
- The expanded notification lists a camera's linked locks, lights and sirens again.
- The linked-devices slot refuses a device that only reports on itself (battery, link) when its capabilities are known

## [0.1.132] - 2026-12-14

### Changed

- Desktop app: the launcher puts the packaged Resources/node_modules on NODE_PATH, so core addons load on a fresh macOS install

## [0.1.131] - 2026-12-14

### Changed

- Rebuilt against updated dependencies.

## [0.1.130] - 2026-12-13

### Added

- Exports and model downloads show as progress cards in the bell; a failed one raises an error notification, and one interrupted by a restart is closed only after its producer confirms twice that it is no longer running
- The hub serves native viewer OTA updates from separate beta and stable tracks, picked by the app's channel; stable moves only by promotion of the same signed bundle

### Changed

- The hub also warns when a server update, a model or a boot back-fill is staged for an agent without a certificate pin

## [0.1.129] - 2026-12-13

### Changed

- An agent now verifies the hub's HTTPS certificate when it pulls an addon bundle, and refuses the pull when the hub sent no certificate pin

## [0.1.128] - 2026-12-13

### Changed

- Camera pickers that ask for cameras by their stream binding list the cameras again

## [0.1.127] - 2026-12-13

### Changed

- Rebuilt against updated dependencies.

## [0.1.126] - 2026-12-13

### Changed

- Rebuilt against updated dependencies.

## [0.1.125] - 2026-12-13

### Added

- A person can now mint an API token narrowed to one capability whose methods they already reach (baseline or a held feature, never admin or device-scope); it is dropped whole if they later lose that reach.
- New notification-buckets capability, mintable into a person's scoped token
- Notification buckets: list no longer exposes other people's buckets or grants to non-managers

## [0.1.124] - 2026-12-13

### Added

- Event media can include the camera audio for notifications (new audio kind on the stream broker capability)

## [0.1.123] - 2026-12-13

### Added

- Node streams: the hub serves the node-streams capability and the /_kernel/node-stream route, so an addon can open a duplex byte session to an addon on another node; every dial proves possession of the node's mesh key.

## [0.1.122] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.121] - 2026-12-12

### Changed

- A notification group no longer goes dead when a slow member (an Alexa announcement) outlives the call: one deadline bounds the whole group, and a member still running is pending

## [0.1.120] - 2026-12-12

### Added

- A notification's live-view pass now also lists and runs the camera's linked actions and devices as the notification's recipient; the exchange answers hubBase and deviceId

### Changed

- An addon's new app icon shows at once instead of after a day

## [0.1.119] - 2026-12-12

### Changed

- Data-plane requests and terminal sockets carry the verified user id and admin flag; regenerated cap routers for net-hosts and net-files

### Fixed

- IR library: one unreadable file no longer fails the whole coverage check; it is reported as covering nothing and logged with its file id.

## [0.1.118] - 2026-12-12

### Changed

- Net shares carry an optional protocol, and the hub lists the file-sharing protocols it supports

## [0.1.117] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.116] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.115] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.114] - 2026-12-12

### Added

- The media library can search TMDB series by title (searchSeries), marking the ones already followed.

## [0.1.113] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.112] - 2026-12-12

### Changed

- The media-library movie destination and lookup methods are routed

## [0.1.111] - 2026-12-11

### Changed

- Serves net-hosts testConnection (a host connection test for Net tools)
- Live-view tokens are minted by the hub for a one-shot notification grant; expired tokens are now reaped daily, not only at boot
- Added the site-modes capability (season and holiday, manual or by schedule) and a modes clause on time windows and notification schedules
- An addon calling a method that needs a signed-in user (for example a media-library read) is now refused with a clear message naming the method and the addon, instead of crashing inside the provider.

## [0.1.110] - 2026-12-11

### Added

- The phone test push can carry an image, a gif or a video of a chosen camera, and says per kind why one was left out

### Changed

- IR code libraries (Flipper-IRDB, SmartIR) are now read by the server through the new ir-library capability, and a remote remembers the library file its buttons came from

## [0.1.109] - 2026-12-11

### Changed

- The hub now logs a warning when an addon declares a capability this server version does not know, instead of skipping it silently.

## [0.1.108] - 2026-12-11

### Added

- The personal-device-app capability gains sendSelfTestPush: any signed-in user sends a test push to a phone they own; too many in a row are refused as personal-device.rate-limited
- Doorbell call list: a doorbell can ring chosen users and phones as a call, a notification or both (the doorbell-call capability and its device form; the phone app registers a call token and answers or declines a ring).

### Changed

- Adoption calls that name only an integration id now resolve its addon, and an empty addonId or integrationId is refused at the input
- Adoption calls that name only an integration id now resolve its addon, and an empty addonId or integrationId is refused at the input
- auth.usersWhoSeeDevice answers which users may see a device from their scopes; a one-time migration turns each legacy per-user allowedDevices map into device grants and drops both retired fields
- auth.usersWhoSeeDevice answers which users may see a device from their scopes; a one-time migration turns each legacy per-user allowedDevices map into device grants and drops both retired fields Intended widening: a non-admin is now notified for every device their access scopes let them see (the old per-user map could narrow it); an `{addon: '*'}` map is frozen at the devices that exist today, later devices need a new grant.
- auth.usersWhoSeeDevice is pinned as an admin-only route, so the notification centre's device-visibility question is served instead of refused

## [0.1.107] - 2026-12-10

### Added

- The personal-device-app capability gains the admin sendTestPush method (a test push to one phone, which can carry a live page)

### Changed

- Addons running on an agent can read their own instance rows from the hub, so their instance switches no longer stay off after an agent boot.
- Net tools capability routes (net-hosts, net-files, net-reach)
- Network files: rename, delete and upload routes
- The hub serves the desktop viewer's web export at /viewer/desktop/ for the Electron viewer's updates.
- Updating an addon whose install folder had gone missing now installs the new version instead of failing with 'install dir missing'.

## [0.1.106] - 2026-12-10

### Added

- media-library: getPlaybackLinks cap method (signed playback links) mounted on the hub API
- The API serves the notification centre's button mint used by automation notifications (planning#1102).

### Changed

- a capability nothing serves now answers with a typed no-provider reason, so the MCP wizard says no remote-access addon is installed instead of showing an error
- Egress leak check no longer stays unknown on dual-stack nodes (both echo services now answer IPv4), logs why a check gave no address, and a route created by a forked addon is stored on its node
- The hub's sign-in page (and the other app pages) now spaces its intro, fields and buttons instead of stacking them edge to edge
- System backups no longer carry the media library's preview and image caches, the ESPHome build cache or leftover database copies
- A system backup whose archive build stops moving bytes for 5 minutes now fails with a named stall error instead of blocking the backup queue; the archive is gzipped in its own stage
- The system backup reads each installed addon's declared data folders: a never folder is not archived, an optional one only when ticked in Create Backup; a bad declaration fails the addon's load.
- Added a read-only "what refers to this device" query (deviceManager.getDeviceUse), answered by each addon that holds references to a device

## [0.1.105] - 2026-12-09

### Fixed

- ESPHome Builder and other addon pages that open a WebSocket connect again: the hub kept the WebSocket flag an addon declares.

## [0.1.104] - 2026-12-08

### Changed

- Routes for the personal-device push methods

## [0.1.103] - 2026-12-08

### Changed

- A drained storage location whose drain finished can be deleted even when stray files remain on its disk; a refused delete now names the path and byte counts it found
- A WebRTC offer with a zero viewport size is no longer refused, and a session that cannot connect now logs and reports why (client network position, no TURN, UDP blocked).
- A hand-edited linked trigger that still carries its old active-window limits now says so in the log
- An automation or linked trigger that turns a device on for a time no longer resends the command on every source event while the device has not yet reported it on
- Device Interactions now lists every change of an on/off, lock, mode or other state field as its own row, however fast; only numeric measurements are still merged into one change
- The viewer's Admin app can open an addon page (such as ESPHome Builder) directly through the browser handoff.

## [0.1.102] - 2026-12-08

### Changed

- A new hub no longer seeds an admin / changeme account: the first administrator is created on a public setup screen (auth.onboardingStatus, auth.createFirstAdmin); hubs that already have an admin are unchanged
- The cluster update's addon list uses the shared applicable-update rule from @dominevo/types
- No more 'TLS certificate changed' alert on the first boot of a new hub
- Devices can report when they were last heard from (device-status lastSeenAt, at most once a minute); Zigbee2MQTT devices fill it from last_seen or the last message

### Fixed

- Adding an integration through a broker no longer fails with CAP_METHOD_NOT_IMPLEMENTED for addons that cannot redirect a device

## [0.1.101] - 2026-12-08

### Changed

- Rebuilt against updated dependencies.

## [0.1.100] - 2026-12-08

### Changed

- Hardware video decode (VAAPI, QSV, VideoToolbox, CUDA, D3D11VA) is now chosen from the node's compute inventory: only a GPU that actually opens offers a decode backend, a WSL2 NVIDIA card now offers CUDA decode, and a render node of an unknown vendor no longer tries VAAPI; Windows keeps D3D11VA / DXVA2 as before, and the agent status shows decode as unknown (not software) when the probe is slow
- device-ops removeDevice is no longer an API method: it only released the driver and left the device listed but unreachable; delete a device with deviceManager.remove

## [0.1.99] - 2026-12-07

### Fixed

- Fix the app sign-in page and other hub texts showing raw keys (app.refused.title) after an addon catalog reload; a refused sign-in redirect now logs its origin

## [0.1.98] - 2026-12-07

### Added

- The break-glass role can be moved to another administrator (re-authenticated with your own password, counted against the same lock-out as sign-in, and refused when that lock-out is unavailable), and an account can be renamed; the forced first-sign-in password change may also pick a name, and no other password change can rename

### Changed

- New accounts' usernames are now trimmed and validated: 1-128 characters, no control characters

## [0.1.97] - 2026-12-07

### Added

- Generated media-library routes for the follow, unfollow, listFollowed, wanted, calendar, destination and rescanPath methods

### Changed

- Platform probe now builds one compute inventory of openable units; an accelerator is reported only when its device node opens in the node's process, so a GPU, NPU or NVIDIA card named by sysfs or nvidia-smi alone no longer appears
- Generated media-library route for followEpisodes
- Notifications about an addon's own events (for example episode downloads) are now worded in the recipient's language from the addon's translations
- A forked addon can seed its own integration again: a pinned create reaches the hub half with the caller stamped, an unpinned one is refused with a typed reason instead of answered by the first provider, and a create, delete or switch never answers from the addon's own raw provider.

## [0.1.96] - 2026-12-07

### Changed

- OSD manager virtual layers: new capability methods and the osd.virtual-changed event.
- Network page: a hub with no addon declaring address roles no longer logs an 'address role declarations unreadable' warning on every poll
- A node in a container now ignores DOMINEVO_BUNDLED_ADDONS_DIR (with a warning): only the desktop app may seed addons from a bundled tree, so the registry version check can no longer be skipped.
- A fresh node now brings its server closure to the current release before installing addons, so an old image can no longer leave the admin UI held back. A held addon is logged at boot, and the admin UI's 503 page names the held packages and the reason.
- The first-boot closure step is bounded: it runs only on a fresh node, and never stages the same release twice if the previous attempt did not take.
- Hardware is detected from device nodes the container can actually open (render node, accel, Coral), not from the host's sysfs or the CPU name, so a node with no GPU/Coral passed no longer picks OpenVINO GPU, WebGPU or an unusable Coral
- A node with no GPU/NPU passed now offers OpenVINO on its CPU, so an OpenVINO-only model (the CLIP encoder) runs there instead of being sent to a format it has no build for
- The SigLIP2 fp32 ONNX vision build is pinned in the hosted model revisions
- Hardware presence: any openable /dev/nvidia device counts, an unobservable USB bus keeps the Coral delegate fallback, an unknown render-node vendor is no GPU, and openvino:cpu appears only on a node with no accelerator

## [0.1.95] - 2026-12-06

### Added

- Input helpers: a Toggle, Number, Select, Text or Date helper whose value you set yourself, kept across restarts (composer side)

## [0.1.94] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.93] - 2026-12-06

### Changed

- A climate that runs for its alert minutes with a linked window or door contact open raises a device event once per open episode (climate window watch).
- A climate switched off during a window alert is put back in its previous mode once every linked window contact is closed.

## [0.1.92] - 2026-12-06

### Changed

- Device selectors, grants, action targets and device search can name an area; a parent area includes its sub-areas.
- An area grant follows area and device moves live: the hub mirrors each device's area and the area tree.
- Rooms, zones and device location labels are migrated once into the recursive area tree, and newly registered devices inherit their container's area
- Device history keeps location latitude/longitude raw for 365 days and never rolls them up into means
- Core-blocks serves the climate-window capability: per-climate window contacts and alert minutes, cleaned on device removal.

## [0.1.91] - 2026-12-06

### Changed

- Areas: the device manager gains recursive areas (listAreas, ensureArea, updateArea, deleteArea, setDeviceArea); deleting an area moves its areas and devices to its parent

## [0.1.90] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.89] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.88] - 2026-12-05

### Changed

- An addon's data plane can now carry WebSocket upgrades through the hub under the same sign-in rules as its HTTP, and serve pages the hub frames
- The media library answers searchSubtitles, fetchSubtitle and subtitleQuota (online subtitles).

## [0.1.87] - 2026-12-05

### Changed

- Rebuilt against updated dependencies.

## [0.1.86] - 2026-12-05

### Changed

- The places capability is served by the hub: named places and the map source

## [0.1.85] - 2026-12-05

### Changed

- Owned devices are cut out of device lists and live events for users they are not shared with
- Existing ownerless notification targets are assigned once to the break-glass admin; the owner of a target is its sharing owner
- A migration that cannot assign targets for lack of a break-glass admin now logs each target at error level
- Notifier group targets are owned like every notification target: a group created with no session belongs to the break-glass admin.

## [0.1.84] - 2026-12-05

### Added

- New sharing capability routes (owner or admin grant and revoke).

## [0.1.83] - 2026-12-05

### Changed

- Rebuilt against updated dependencies.

## [0.1.82] - 2026-12-05

### Changed

- Disabling a user signs them out and refuses them on the very next request; a user without a password cannot sign in with one, and the oldest admin is marked as the break-glass admin.
- The last administrator that can sign in with a password can no longer be disabled, deleted or demoted; a disabled user cannot refresh or continue a session or link an app.

## [0.1.81] - 2026-12-05

### Fixed

- Clean data of deleted devices now asks each addon about its own data, so the dry run names the right addon and the confirm clears the right ones.

## [0.1.80] - 2026-12-05

### Changed

- Rebuilt against updated dependencies.

## [0.1.79] - 2026-12-05

### Changed

- Media library capability gains searchElsewhere (titles outside the library with the subscribed streaming services)

## [0.1.78] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.77] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.76] - 2026-12-04

### Changed

- Calendars: import a CSV or Excel table as a calendar that automations and notifications read like any other

## [0.1.75] - 2026-12-04

### Changed

- Person grants can favourite tracks; track flags and relations are admin only.

## [0.1.74] - 2026-12-04

### Changed

- The permissions catalog lists every app and its features, not only the admin app

## [0.1.73] - 2026-12-04

### Changed

- Feature declarations and the generated feature catalog join the server closure (permissions groundwork, no behaviour change yet)
- Permissions: a new admin capability serves the feature catalog and stores the viewer role's overrides
- People reach methods, actions, routes, pages and apps only through the features they hold; the per-addon app grant is gone and a stale one reads as no grant.

## [0.1.72] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.71] - 2026-12-04

### Changed

- A person's access is now a list of grants (all devices, a device list, apps); existing viewers are converted once at boot

## [0.1.70] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.69] - 2026-12-04

### Changed

- Addons that no longer ship data migrations declare their retired migration ids, so applied ledger rows read as history and raise no newer-database warning

## [0.1.68] - 2026-12-04

### Fixed

- An agent's egress routes start: an addon in the agent's main process is registered with the hub before it starts.

## [0.1.67] - 2026-12-03

### Changed

- Addons inside an agent's main process reach hub services; an agent's egress routes now start.

## [0.1.66] - 2026-12-03

### Fixed

- An agent's egress routes are reachable from the hub.

## [0.1.65] - 2026-12-03

### Changed

- Addon assets now serve .js files with a JavaScript content type (React Native plugin bundles).

## [0.1.64] - 2026-12-03

### Changed

- Egress routes placed on an agent now run on that agent.

## [0.1.63] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.62] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.61] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.60] - 2026-12-03

### Changed

- Internal: token mint and scope escalation ask authorize() for the admin scope

## [0.1.59] - 2026-12-03

### Changed

- Media library: routes for the watchlist and item details

## [0.1.58] - 2026-12-03

### Added

- Egress routes: a node runs a WireGuard or proxy route behind a loopback front that refuses traffic unless the route is ready and proven not to leak (Linux nodes)

### Changed

- The default language setting now offers every content language (German, French, Japanese and more), shown by its native name

## [0.1.57] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.56] - 2026-12-03

### Changed

- System → Settings has a default language for the whole server, shared with apps through system info

## [0.1.55] - 2026-12-03

### Changed

- A passkey that cannot run on a LAN address can be approved from the hub's public address with a QR code and a match code
- OIDC sign-in connections and passkeys saved before 2026-11-02 reappear: records stranded under the old runner-group owner are moved to the addon that declares them.

## [0.1.54] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.53] - 2026-12-03

### Changed

- Access decisions now go through one authorize() door, and the mesh gate asks it for every node call; no behaviour change for viewers, tokens or agents

## [0.1.52] - 2026-12-03

### Changed

- A non-admin viewer account now reaches only the addon routes and actions the viewer app uses (live view, recordings, notifications), not other addon pages or actions; admins, API tokens and notification buttons are unchanged.

## [0.1.51] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.50] - 2026-12-02

### Changed

- The hub serves a new app update right after it is deployed, instead of the previous one until a restart.

## [0.1.49] - 2026-12-02

### Added

- AI providers: the llm capability's provider methods are routed (providers tab and provider-based profiles).

## [0.1.48] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.47] - 2026-12-02

### Changed

- Generated routers cover the address-role-source capability and the declared address role methods.
- Added the automation draft action: describe an automation in plain words and get one to review.

## [0.1.46] - 2026-12-02

### Changed

- A device keeps its composed features (such as the doorbell button) across a hub restart when the composer's claims cannot be read yet, so HomeKit accessories no longer rebuild at every boot.
- Exporters and the bindings API report a composed capability (such as a doorbell) once the hub's claims become readable after a failed read at boot, and the feature settle re-runs at that moment.

## [0.1.45] - 2026-12-02

### Changed

- Mounted the media-library capability routes

## [0.1.44] - 2026-12-02

### Fixed

- Uninstalling an addon package now evicts its running addon even when another package declares the same addon id, a replacement package under a new scope loads right after, and restarting an addon whose package directory is gone is refused with a clear reason

## [0.1.43] - 2026-12-02

### Changed

- The hub now accepts addon packages from any npm scope (any package that declares dominevo.addons[]), not only @dominevo; packages without it are refused.
- Addon pages and widgets are served, and per-addon auto-update overrides honoured, for addons from any npm scope; unscoped addon packages are refused

## [0.1.42] - 2026-12-02

### Changed

- A notification snooze can silence one value of an addon event's payload, for a bounded time

## [0.1.41] - 2026-12-02

### Removed

- The device-mesh capability router is removed from the generated routers.

## [0.1.40] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.39] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.38] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.37] - 2026-12-01

### Changed

- A backup download and a log export accept any admin credential (a minted admin token too), and an admin demoted since login loses admin at the next request instead of when the session expires; core routes with no pinned tier are refused.

## [0.1.36] - 2026-12-01

### Added

- The hub lists the event kinds addons declare (nodes.listAddonEventKinds); the kernel gates what an addon emits against its declaration

## [0.1.35] - 2026-12-01

### Changed

- A provider refusal from an agent now reaches the caller as the provider's own message instead of 'not routable ... transport-failed'.

## [0.1.34] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.33] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.32] - 2026-12-01

### Added

- The hub serves signed app updates to the native viewer when the hidden 'Updates from the hub' option is on.

## [0.1.31] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.30] - 2026-12-01

### Changed

- New addonSettings.listSettingsIndex method: the searchable index of system and addon settings, localised per request language
- The settings index no longer reports an addon without scoped settings as failed, and warns once per source that did fail

## [0.1.29] - 2026-12-01

### Fixed

- Catalog warnings in the hub log name the addon whose catalog is wrong again, and warnings raised before the logger exists are capped with a count of the dropped ones

## [0.1.28] - 2026-12-01

### Changed

- The sign-in and consent pages take their texts from the translation catalog; nothing changes on screen.

## [0.1.27] - 2026-12-01

### Changed

- The hub logs one warn per rejected bearer token naming why (expired, bad signature, session ended, token not live) instead of a bare anonymous principal
- Security: the hub now refuses an addon data-plane path with a dot-segment, an encoded slash or backslash, or a NUL (400), so a public prefix can no longer be used to reach a non-public path of the same addon
- Addons gain ctx.dataPlane.proxy: a streaming proxy to a user-configured backend that resolves and judges the target address (loopback only on opt-in; link-local, metadata, multicast never) and strips hub credentials
- ctx.dataPlane.proxy ends the client response when the upstream drops mid-stream, drops upstream Set-Cookie and Clear-Site-Data, and judges NAT64 and v4-compatible addresses by their embedded IPv4

## [0.1.26] - 2026-11-30

### Changed

- Addon names and descriptions on the Addons page follow the page language; Italian included
- Refusals from the API (sign-in, tokens, certificates, agent pairing, capability calls) follow the page language; Italian included

## [0.1.25] - 2026-11-30

### Added

- The hub accepts the desktop viewer's own origin for CORS and WebSocket upgrades only, never as a sign-in redirect target

### Changed

- Removed the unused capabilities.setDeviceCapability, clearDeviceCapability and getDeviceCapabilities methods and the kind field of device bindings (the active provider is named by its addon id)
- The terminal profile, stream parameter and pipeline configuration schemas are translated.

## [0.1.24] - 2026-11-30

### Changed

- The hub announces itself on the local network again when its internal address is the HTTP one
- A signed-in user who did not use a passkey is now told which of their passkeys are bound to a domain the hub no longer uses, and the Network page can preview which users a new public endpoint would orphan.

### Fixed

- A provider default no longer overwrites a device name the operator set (Matter devices lost their names); a failed meta read no longer counts as a first spawn.

## [0.1.23] - 2026-11-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.22] - 2026-11-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.21] - 2026-11-30

### Changed

- Identity -> Certificates has a Rotate local CA button: it mints a new root named after the hub and serves a leaf under it at once; devices must trust the new CA (the old one is kept aside on the hub).
- New hub sign-in page for apps and web viewers (password, second factor, passkey) that hands a one-time code back to the viewer.

## [0.1.20] - 2026-11-30

### Changed

- An integration instance call without addonId (enable, disable, edit, delete, read) now reaches the addon that owns the instance, and says why when it cannot
- The hub's mDNS advertisement now also carries its LAN http address and its public endpoint(s), so apps can try local https, local http, then public

## [0.1.19] - 2026-11-30

### Changed

- The allowed browser origins setting says every address on the Network page needs no entry

### Fixed

- A viewer opened on one of the hub's addresses can now sign in to its other addresses (LAN to public)

## [0.1.18] - 2026-11-30

### Changed

- Creating, deleting or updating an integration instance now announces integration.instances-changed so the admin UI refreshes at once

## [0.1.17] - 2026-11-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.16] - 2026-11-30

### Changed

- Device lists and device pages no longer re-read every device's stored configuration on each request: the hub keeps its own copy for a minute and refreshes a device the moment its configuration is saved or removed, which cuts the settings-store traffic behind a slow admin UI.

## [0.1.15] - 2026-11-30

### Changed

- Device listings are answered from device-manager's own copy of the fleet instead of re-reading every device row from the settings store on each call, and a 60 s log line names who calls device-manager, by method and caller.

## [0.1.14] - 2026-11-29

### Changed

- The hub answers which sources a device uses from memory instead of re-reading the settings store on every lookup, removing the heaviest settings query on a busy hub; the settings query census log line now names the hub's own modules instead of "(in-process)".
- Automations no longer read the whole device listing every 15 seconds: each keeps its stable-id map in memory and re-reads it only when a device is added, removed or changed; stored automations are regenerated on update
- A device config write now announces itself on the event bus (device.settings-updated: the device, its owner and the keys written, never a value)

## [0.1.13] - 2026-11-29

### Changed

- hub-main's memory reclaim now backs off to its steady-state interval when it keeps running at the floor, instead of freezing the loop every two minutes
- The settings door logs a per-minute census of which caller queries which namespace and collection, with call counts and answer sizes

## [0.1.12] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.11] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.10] - 2026-11-29

### Changed

- A signed-in user can choose their own language (auth.setOwnLanguage, read on auth.me); it now wins over Accept-Language for every request they make

## [0.1.9] - 2026-11-29

### Changed

- A device network refusal never echoes a secret join credential in its log line or error

## [0.1.8] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.7] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.6] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.5] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.4] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.3] - 2026-11-29

### Changed

- The Dominevo app link and the hosted viewer are now viewer.dominevo.app.
- Every credential records its last use (time, address, client, count) and one audit row per 5 minutes of activity; the use of a token no longer writes on every request

## [0.1.2] - 2026-11-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/backend, restarting at version 0.1.0.

## [1.2.974] - 2026-11-27

### Changed

- A doorbell press whose camera answers HTTP 503 now gets the last persisted snapshot instead of nothing, and an empty snapshot fallback is logged
- Forgetting a node now disables the storage locations that live on it (data and index stay); remove them by hand when you no longer want them.

## [1.2.973] - 2026-11-27

### Changed

- A composed device capability (such as a doorbell added onto a camera) stays bound across a hub or composer restart, so exporters no longer rebuild the device without it.

## [1.2.972] - 2026-11-27

### Changed

- The hub serves the new device-mesh capability routes

## [1.2.971] - 2026-11-27

### Changed

- A heat pump's electrical power can now be taken from the energy system's heat pump power (Customize source picker)

## [1.2.970] - 2026-11-27

### Added

- Added the jobs ledger: long-running work (adoption first) is tracked per user with progress, cancel and retention settings

## [1.2.969] - 2026-11-26

### Changed

- Heat pump control gains set circuit control type, set circuit target temperature and set hot-water level temperature

## [1.2.968] - 2026-11-26

### Changed

- Core blocks run only on the hub: agents no longer load the core-blocks addon.
- A device's first state read is no longer answered by a placeholder value, so a device with no real reading yet stays 'status unknown' until one arrives or the wait runs out; a lock's battery no longer counts as the lock's own reading.

## [1.2.967] - 2026-11-26

### Changed

- A stop issued while a crashed runner waits out its respawn backoff now cancels the respawn and reports the runner stopped
- New cluster detection defaults plan/apply methods on the pipeline orchestrator (suggested stream profile and detection rate from node hardware)

## [1.2.966] - 2026-11-26

### Changed

- The day/night phase can now follow a light sensor instead of the sun (dark threshold, hysteresis, minimum duration); scheduler points, automation guards and time windows read it, and fall back to the sun, logged with the reason, when the sensor cannot be read.

## [1.2.965] - 2026-11-26

### Changed

- Stored power source, lock door sensor and follow-switch customizations are converted once at core-blocks start, and linked devices, camera action links and automation edits refuse a write made from a stale read

## [1.2.964] - 2026-11-26

### Changed

- The log export can now be downloaded as a .zip (zip=1), filtered or for the whole system log.
- A stream source's videoCodec may now be null (unknown); the bindings default-wrappers-skipped line is logged once per change instead of on every read

## [1.2.963] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.962] - 2026-11-25

### Changed

- The device manager API exposes the adopt mode and adoption records of an integration

## [1.2.961] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.960] - 2026-11-25

### Changed

- A device persisted offline no longer flips online at boot, and an offline a runner writes while the hub stops it (stop, restart, update) is held until the new runner answers, for at most 120 s; integrations are grouped under one key

## [1.2.959] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.958] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.957] - 2026-11-25

### Changed

- A restart no longer announces polled climates or composed devices offline then online: every integration's devices stay unknown until their first answer (bounded at 2 minutes).

## [1.2.956] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.955] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.954] - 2026-11-25

### Changed

- A Home Assistant restart no longer announces a burst of device offline then online notifications: push integrations are held as unknown until their first state arrives.
- An integration that just came back is held as unknown, but a device added later to a running integration no longer holds its siblings; framework activation writes no longer count as a device's first state.

## [1.2.953] - 2026-11-25

### Changed

- Deleting a device now retires the composition it owned and removes it from the linked triggers that named it

## [1.2.952] - 2026-11-25

### Changed

- Deleting a composition now removes its device in the same step, instead of leaving it behind until another change.

## [1.2.951] - 2026-11-24

### Changed

- Anyone who can operate a device can set its timed-run one-tap duration from the card; the device settings page no longer carries it.
- A device whose integration has not answered since a restart is now shown as unknown instead of offline, and goes offline only after the integration's first read
- The unknown-until-ready gate also covers child devices of an integration whose policy sits on its gateway (Home Assistant, Homematic, UniFi)
- A restarting integration no longer reports a device with no earlier reading as online while it waits for its first read

## [1.2.950] - 2026-11-24

### Changed

- Rebuilt against updated dependencies.

## [1.2.949] - 2026-11-24

### Changed

- Rebuilt against updated dependencies.

## [1.2.948] - 2026-11-24

### Changed

- Rebuilt against updated dependencies.

## [1.2.947] - 2026-11-24

### Changed

- Rebuilt against updated dependencies.

## [1.2.946] - 2026-11-24

### Changed

- The timed-run wrapper binds to every device with a switch and re-evaluates when a device gains or loses its switch

## [1.2.945] - 2026-11-24

### Changed

- Apps for the viewer shell are declared through the app-source capability and listed, filtered by role, by the apps capability.

## [1.2.944] - 2026-11-24

### Changed

- Migrating a device now keeps each number's saved passwords and its room on that number; a pair swapped earlier can be repaired from the admin API.
- Rooms and tags become records with an id; renaming one edits a single record. Existing rooms, zones and tags are migrated on first start; the old names keep working for one release.
- A browser handoff can land on the Admin UI, and signing out of the viewer ends the Admin sessions it opened
- Linked triggers accept an optional device-state limit (only while a device reads a value), so a night derived from a luminosity sensor can gate them.
- a dev-uploaded closure now installs with npm --before set to its build time, so later npm publishes cannot enter it (#681)
- A registry update installs every third-party package at the version the release was tested with (closure-pins.json), so a package published after the release can no longer break an update
- A dev-uploaded closure installs third-party packages at the versions its closure-pins.json lists, so later npm publishes cannot enter it

### Fixed

- Addons no longer raise a false 'Database is newer than this version' warning at boot for migrations they declare in a later phase
- Deleting a device no longer waits on its removal hooks one after the other; they run together, and one that fails is logged and retried without delaying the rest.
- Deleting an integration reads only that integration's own devices when it claims legacy untagged ones, instead of listing the whole fleet.
- Deleting a composition releases its claims with one composer apply instead of waiting behind a full block converge pass.
- A composition deleted while a block converge pass was running is no longer re-applied by that pass.

## [1.2.943] - 2026-11-23

### Fixed

- A camera added with a password no longer keeps it in plain text in the device settings: the first registration moves it into the keychain

## [1.2.942] - 2026-11-22

### Changed

- The hub serves the new location capability
- The hub serves the new vehicle capability
- An automation made from a built-in template that is no longer shipped keeps running and is flagged as missing its template
- Device history: the Interactions list stores one row per command and derives the device's own changes from device-history; old transition rows are migrated.
- The hub remembers its public tunnel address, so a boot before the tunnel is up no longer hands the LAN address to sign-in links, Alexa and notification links
- The hub lists the automations made from a template, optionally those about one device (listTemplateInstances)
- Identity links: every client of a PoE port is linked automatically, removed links stay removed, and an empty customization left by a withdrawn link is deleted
- Device history keeps the raw points of on/off and mode series 30 days (was 7) and lists its retention windows, which a device can override, in one retention catalog
- An operator can relink an identity link they unlinked or dismissed by mistake (new deviceManager.relinkIdentity; refused when the devices no longer declare the matching identifiers)

## [1.2.941] - 2026-11-22

### Changed

- Rebuilt against updated dependencies.

## [1.2.940] - 2026-11-22

### Changed

- Rebuilt against updated dependencies.

## [1.2.939] - 2026-11-22

### Changed

- Boot no longer spikes memory by several GB: the storage report scans on its own read-only connection with the map off, and the database map is re-sized only after the file fills 90% of it

### Fixed

- Fixed UniFi switch ports and sensors reading offline after a restart: a device already built by its parent is no longer constructed a second time

## [1.2.938] - 2026-11-22

### Changed

- Rebuilt against updated dependencies.

## [1.2.937] - 2026-11-22

### Changed

- The capacity verdict route (getNodeCapacityVerdict) is served by the hub.
- apiCatalog lists a description for every capability method that carries one

## [1.2.936] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.935] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.934] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.933] - 2026-11-21

### Added

- A light or a switch can now be linked to the relay that feeds it as its power source.

### Changed

- Whole-capability links: the composer expands one link into the claims of every field, and core-blocks reads link state and converts per-field links on request.

## [1.2.932] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.931] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.930] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.929] - 2026-11-21

### Changed

- The types package inside the server closure is now one ESM file per module (CommonJS unchanged), so addons deployed against it stay lighter

## [1.2.928] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.927] - 2026-11-21

### Changed

- The public tunnel address is re-read from the tunnel provider, so the hub's public endpoint no longer falls back to the LAN address when the tunnel's start event was missed
- Device history credits the final state change of a command (for example a cover going from opening to open) to whoever sent it, not only the position it targeted
- Device history writes one row per settled change (a cover opening is closed→open, 0→100), not every intermediate report, and credits it to whoever sent the command

## [1.2.926] - 2026-11-21

### Changed

- Fixed: listing the fan-preset actions no longer fails with "Cannot read properties of undefined (reading 'deps')" when the call goes through a pinned or aggregated collection route

## [1.2.925] - 2026-11-20

### Added

- Notifications: a notifier group delivers one notification to several notifiers, each member with its own schedule, alarm-state, fields, priority and throttle policy

## [1.2.924] - 2026-11-20

### Changed

- A device whose state read keeps failing is now read less and less often (doubling up to 5 minutes) instead of at the same interval, and returns to the normal cadence on its first success
- A provider that reconnects now makes the hub read its devices again even when it re-registers a single-device account, and a backed-off device returns to its normal cadence after any successful read

## [1.2.923] - 2026-11-20

### Changed

- The alert episode event carries the alert's whole action, and notification rules gain offerAlertAction (default on).

## [1.2.922] - 2026-11-20

### Changed

- A stream source can declare its maximum session length (maxSessionMs) and the broker re-dials it before the limit, announcing the restart through a new StreamBrokerOnSourceRestart event
- Automation steps can be switched off without deleting them (a disabled step is skipped and traced as disabled), and a new Send notification step sends through any notification target.

## [1.2.921] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.920] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.919] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.918] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.917] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.916] - 2026-11-20

### Changed

- The camera-grid engine hosts crop cameras: a crop is a derived camera showing one section of a source, with the grid's 1:1 profiles and detection mapping.

## [1.2.915] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.914] - 2026-11-20

### Changed

- Rebuilt against updated dependencies.

## [1.2.913] - 2026-11-19

### Changed

- The event ring's high-frequency deny list is derived from the event-category catalogue instead of a hand-kept list

## [1.2.912] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.911] - 2026-11-19

### Changed

- A device-provider accessory child that failed to spawn at boot is now retried a bounded number of times, then reported as failed in the log, instead of staying unroutable until the addon restarts.
- Integration list, get and getByAddonId are pure registry reads that never call an addon, ending the hub and addon call cycle behind hub stalls

## [1.2.910] - 2026-11-19

### Changed

- An automation run that crashes outside its steps now records the reason on its trace, and a hold's pending row is folded into the run it became.
- Camera logins inside stream URLs (stream catalog, camera stream views, runtime-state slice) are now masked for admin sessions too

## [1.2.909] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.908] - 2026-11-19

### Changed

- A block on a device whose provider has not registered yet after a hub restart now waits and starts on its own instead of staying failed
- A composed device has one name, the device's: the block list and editor show it, a rename from either side writes it, and a drifted block is realigned at boot

## [1.2.907] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.906] - 2026-11-19

### Changed

- New stream-broker method previewDerivedEncode (the final geometry, fps, bitrate and ffmpeg args of a derived profile, or no-source); derived profiles can drop audio (none) and keep the source codec (source).

## [1.2.905] - 2026-11-18

### Changed

- Rebuilt against updated dependencies.

## [1.2.904] - 2026-11-18

### Added

- Routes for the new pipeline step switch methods.

## [1.2.903] - 2026-11-18

### Changed

- A forked addon can ask for a device with its bindings freshly read, so a capability added after boot is no longer missed

## [1.2.902] - 2026-11-18

### Fixed

- A command on a slow cloud device is no longer reverted while the cloud is still catching up: the device is re-read every 10 seconds until the hold ends

## [1.2.901] - 2026-11-18

### Changed

- Rebuilt against updated dependencies.

## [1.2.900] - 2026-11-18

### Changed

- API: deviceManager.listIdentityLinks, confirmIdentityLink, dismissIdentityLink, unlinkIdentity and setAttachedIdentifiers.

## [1.2.899] - 2026-11-18

### Changed

- Device commands wait for the hub's state re-read before they answer, so the state shown after a command is the device's real one (D1062).

## [1.2.898] - 2026-11-18

### Changed

- Rebuilt against updated dependencies.

## [1.2.897] - 2026-11-17

### Changed

- Rebuilt against updated dependencies.

## [1.2.896] - 2026-11-17

### Changed

- Rebuilt against updated dependencies.

## [1.2.895] - 2026-11-17

### Changed

- A camera that sleeps now says so through its own capability (low-power-sleep); a device that only reports a battery is no longer kept cold and unwatched as if it slept

## [1.2.894] - 2026-11-17

### Changed

- New admin-only apiCatalog.list and apiCatalog.inputSchema: the methods the hub serves, read off the live router, with kind, tier, token scope and input JSON Schema.

## [1.2.893] - 2026-11-17

### Changed

- device-manager.listIdentityCandidates lists devices of different integrations that share hardware identifiers (auto / proposal confidence); read-only, no links yet

## [1.2.892] - 2026-11-17

### Added

- API routes for the new workload capability
- API route for the siren's play choices

### Changed

- Camera grids and Terminal cameras are now Build-your-self blocks; existing grid and Terminal cameras are removed on upgrade and must be recreated as blocks.
- The empty "Camera Grids" integration left behind by the move to blocks is removed at the hub's next restart once none of its old cameras remain.
- Routes for switch getOptions and powerCycle.
- A workload restart is allowed to the same users as start and stop; force stop stays admin
- The API exposes deviceManager.setIdentifiers and returns each device's declared identifiers.
- Power source: a switch whose options read keeps failing warns once per device until a read succeeds, not on every status read

## [1.2.891] - 2026-11-16

### Added

- The notification rules API gains setRuleTags

## [1.2.890] - 2026-11-16

### Changed

- Timed siren capability (trigger with a duration, activeUntil countdown) and method baselines for it
- The Loki log destination now shows the Grafana Loki icon instead of a generic glyph

## [1.2.889] - 2026-11-16

### Changed

- Rebuilt against updated dependencies.

## [1.2.888] - 2026-11-16

### Changed

- Rebuilt against updated dependencies.

## [1.2.887] - 2026-11-16

### Changed

- Rebuilt against updated dependencies.

## [1.2.886] - 2026-11-16

### Changed

- The pipeline-orchestrator health digest is reachable through the hub API (getHealthDigest, admin)
- Admins can delete a time range of one device series' history points (dry run first); the rollups covering it are rebuilt

## [1.2.885] - 2026-11-15

### Fixed

- An addon's 'version unsupported' alert now clears after the node restarts on a server that supports it.

## [1.2.884] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.883] - 2026-11-15

### Changed

- A server update no longer re-downloads ffmpeg when node-av did not change (the seeded install pins the exact version), and a hung npm install is now cut after 5 minutes without progress instead of running to the 3-hour ceiling
- Logs page export: download the logs of chosen components and/or devices over a time range (default everything, last 6 h) as one NDJSON file (GET /api/logs/export, streamed).

## [1.2.882] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.881] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.880] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.879] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.878] - 2026-11-15

### Changed

- The API serves the tags capability and deviceManager.setTags

## [1.2.877] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.876] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.875] - 2026-11-15

### Changed

- Face and plate gallery samples can be moved to another identity or vehicle, and a plate record says why it has no crop

## [1.2.874] - 2026-11-15

### Changed

- A device that reports its state in steps after a restart no longer shows invented interactions in its details (a field the device is first learned is not a change).
- The hub now also reconnects to an agent whose mesh certificate already expired, so such an agent comes back online instead of crash-looping

## [1.2.873] - 2026-11-15

### Added

- Routes for the opt-in server shell on each node.

### Changed

- Mesh certificates no longer expire, and the hub recovers an agent whose old 30-day certificate already expired; refused mesh handshakes are now logged as warnings with the reason

## [1.2.872] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.871] - 2026-11-14

### Added

- A device can report a fault through the new error capability; the hub routes it.

## [1.2.870] - 2026-11-14

### Fixed

- Fixed a hub crash loop (out of memory every ~2 minutes) when a TV remote without a native media player computed its status

## [1.2.869] - 2026-11-14

### Changed

- control cap gains next/previous/first/last for select controls

## [1.2.868] - 2026-11-14

### Changed

- Remote: an infrared TV card no longer shows a stale source; a source is shown only when the device reports it, and picking one is a one-shot choice.

## [1.2.867] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.866] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.865] - 2026-11-14

### Changed

- A database whose ledger holds a migration an addon deliberately removed is no longer reported as newer than this version

## [1.2.864] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.863] - 2026-11-14

### Changed

- A remote no longer assumes a mute from the last key sent; mute on an infrared TV is a momentary key
- A numeric reading without a fixed type (CPU load, memory, a health or charge level) now shows its unit on the device list and the device page for devices run by a forked addon
- A numeric sensor's device page shows its unit

## [1.2.862] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.861] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.860] - 2026-11-13

### Added

- A switch offers Toggle, which flips it from its current state and refuses when that state is unknown.

### Fixed

- A cluster update reports a stalled server install, and one that hit its time limit, as their own reasons.

## [1.2.859] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.858] - 2026-11-13

### Changed

- A Google account an email target sends with cannot be deleted while the target still links it.
- Routers for the new energy-system capability

## [1.2.857] - 2026-11-13

### Changed

- Capability routers regenerated for the capability vocabulary now declared on each capability (no behaviour change)

## [1.2.856] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.855] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.854] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.853] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.852] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [1.2.851] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.

## [1.2.850] - 2026-11-12

### Changed

- Actions and schedulers store command steps (vocabulary action plus target) and refuse, at save, a device that does not offer the action; the old raw cap-call step and its migration are gone.
- Saving an Action or a scheduler checks each named device against its own capability bindings before accepting a device command step
- A stored Action whose steps are still raw capability calls is no longer read: it is left out of the list and logged with its id and the reason, and it is converted by saving its name and new command steps under the same id (`actions.update`), or by building it again in the editor.
- Each export (Alexa, HomeKit, Google Home, Home Assistant) can give a device its own name: one 'Name on <instance>' field per export in the device's Export tab; renaming keeps the same device on the platform.
- The export name can be set in the same save that turns Expose on; several names in one save are all written or none; an old Alexa name is kept on every Alexa skill; deleting a skill, bridge, home or connection deletes its names.

## [1.2.849] - 2026-11-12

### Changed

- Addon migrations run in phases: a step whose predecessor belongs to a later phase of the same addon is deferred, never blocks the addon
- A cap with no status block keeps its own getStatus: a device whose power source is grafted by customize answers its power source status again, and a settled device command is announced on the event bus.

## [1.2.848] - 2026-11-12

### Changed

- A kind that declares its own role (an Alexa Echo target) is no longer treated as bringing devices because the addon's manifest says so; creating Echo targets works again
- A remote sends a stored native IR code verbatim to a transmitter that replays its format

## [1.2.847] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.

## [1.2.846] - 2026-11-12

### Changed

- The integration list includes a short product name when the catalog title is longer, so a new integration can be prefilled from it.

## [1.2.845] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.

## [1.2.844] - 2026-11-12

### Changed

- A device's capability list no longer includes cluster-wide capabilities (broker, adoption, auth); exports such as Alexa see only the device's own.

## [1.2.843] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.

## [1.2.842] - 2026-11-12

### Added

- An addon route can be declared per instance: the hub serves it at /addon/<addonId>/instances/<instanceId>/<path>, and the address without an instance stays the default one
- An account can be linked to one instance of an integration: /api/oauth2/authorize takes instance= beside integration=, and the link, its tokens and oauthVerifyAccessToken name the instance

## [1.2.841] - 2026-11-11

### Changed

- fan-control gains the setOscillationAxis route.

## [1.2.840] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.839] - 2026-11-11

### Added

- Automations and step conditions can gate on the time of day with a new 'time is' condition, read on the site clock.

### Changed

- New auth.deviceAccess answers, per device, whether the signed-in user may view and command it, decided by the same rules that enforce the command

## [1.2.838] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.837] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.836] - 2026-11-11

### Changed

- Log shutdown now waits for the rotating log file to close, so a stopping hub no longer leaves a late file open.

## [1.2.835] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.834] - 2026-11-11

### Changed

- Removed the retired device-discovery capability routes (deviceDiscovery.*) from the API.

## [1.2.833] - 2026-11-11

### Changed

- Switching an integration instance on or off while its addon is not running is refused with "<addon> is not running: start it first" instead of a generic provider error or a write routed elsewhere

## [1.2.832] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.831] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.830] - 2026-11-10

### Changed

- Device list rows served by hero-layout carry extra inline controls (climate, robots, media players)

## [1.2.829] - 2026-11-10

### Changed

- An agent that rediscovers its hub on the LAN now also refuses a revoked answer or one naming another hub id, and names a rejected candidate at most once per 15 minutes
- A paired agent keeps the hub address it paired with; one that has none finds its hub on the LAN by the hub's id, or reports it is unconfigured instead of crash-looping, and a paired agent's hub address can no longer be cleared
- A paired agent saves a rediscovered hub address only after that hub answers with the CA from pairing, and an older pairing records the hub id from that answer
- Pickers can now search devices by capability, location, integration and type with live readings, through the new deviceManager.search query
- Cluster update in one job on the hub: backup, the hub, each agent (verified, an agent back without capabilities fails), then addons — clusterUpdate.startClusterUpdate / getClusterUpdateJob, resumed across the hub's own restart
- Disabling a login method from the Authentication table now gates sign-in like the other auth capabilities
- The device meta mirror carries a container's declared primary-child preference

## [1.2.828] - 2026-11-10

### Changed

- A power-source link added through Customize no longer shadows the power-source status for device-scoped callers, so the Velux gateway power recovery sees the link

## [1.2.827] - 2026-11-10

### Changed

- The server exposes the OSD manager previewTemplate call and the thisDevice input of the device-template calls; getSourceCatalog is gone.
- Capability method signatures now mark optional cover, fan, climate, lock and media-player methods; bindings report implemented methods
- Device features are re-derived only from a provider whose node is online; an offline agent's cameras keep theirs

## [1.2.826] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.825] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.824] - 2026-11-10

### Changed

- Notification rules and buttons run existing Actions; the notification-centre sequence methods are gone

## [1.2.823] - 2026-11-09

### Changed

- Rebuilt against updated dependencies.

## [1.2.822] - 2026-11-09

### Changed

- An action step can carry an if condition and an else list, in actions, schedulers, fan presets and automations

## [1.2.821] - 2026-11-09

### Changed

- A heat-pump device type exposes its status and typed setters through the generated cap routers

## [1.2.820] - 2026-11-09

### Changed

- A viewer user manages only their own notification targets through integration-instances
- A fixed builtin whose addon is down reads as an unknown switch; the enabled / disabled event follows the instance record, not the registry flag
- A fixed builtin can be switched back on while its addon is down, and every switch emits the enabled / disabled event again
- Integrations: integrations.update refuses enabled for every row; the integration list reports an unanswered switch as unknown
- integrations.delete is back for an addon that is installed but not running; a fixed builtin can be switched while its addon is down.
- A provider's refusal of a caller answers FORBIDDEN (403) instead of a server error.

### Removed

- addonSettings.getIntegrationFormSchema is removed; the create form is integrationInstances.instanceFormSchema with no id

## [1.2.819] - 2026-11-09

### Changed

- Rebuilt against updated dependencies.

## [1.2.818] - 2026-11-09

### Changed

- Rebuilt against updated dependencies.

## [1.2.817] - 2026-11-08

### Changed

- A fixed built-in integration (alarm panel, Blocks, Notification Center) now reports and switches on the registry flag in the instance list, not on a record that carries none
- One door to create an instance: integrationInstances.createInstance (a seed is accepted only from the addon it seeds); integrations.create removed

## [1.2.816] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.815] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.814] - 2026-11-08

### Changed

- Pressing Stop on a timed run now switches the device off, instead of only forgetting the timer

## [1.2.813] - 2026-11-08

### Changed

- Creating an instance that brings devices now writes the integration row, applies the connection-test gate (a kind that declares its own test is tested by it; a create without a kind takes the provider's default kind) and rolls back on failure; deleting one removes its devices, row and announces it
- The Blocks and Notification Center integrations now keep an instance record, and a fixed builtin keeps its on/off switch in the registry
- Generated cap routers gain heroLayout.getRowModels

## [1.2.812] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.811] - 2026-11-08

### Changed

- The device hero capability (hero-layout) is exposed on the API
- The remote runs declared sources under a per-device lock, resolves a source by name or channel number and refuses undeclared channels; custom buttons are no longer sources
- Device history keeps a ledger of device transitions (who changed what, and the outcome) with its own retention, default 365 days, in the same Retention settings.
- Device commands are observed where the caller is known (hub API, forked addon, in-process addon) for the device transition audit.
- The hub now audits device commands and the state changes they cause: a command is matched to the device's own report within 30 s, or recorded as unconfirmed or failed
- Device transition audit: command arguments are redacted at any depth (pin, otp, code, key included) and a chatty device field writes one row per 10 s

## [1.2.810] - 2026-11-08

### Changed

- Every integration provider declares its kinds and stamps a kind on its instances; the storage orchestrator no longer carries a dead legacy keychain scope constant.

## [1.2.809] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.808] - 2026-11-08

### Changed

- An infrared TV (media-player with a remote) now publishes its assumed power state as its own state, so the hero no longer shows State unknown and the power button is enabled

## [1.2.807] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.806] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.805] - 2026-11-08

### Changed

- The addon-settings routes for the global and integration settings reads and the global write are removed; a forked call naming them is refused.
- The device-manager router exposes setAlias for device aliases

## [1.2.804] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.803] - 2026-11-07

### Changed

- A timed-run device exposes its quick-run duration and lets an admin set it

## [1.2.802] - 2026-11-07

### Changed

- addonSettings.listScopedSettings lists the scoped settings an addon serves, in process and for forked addons.

## [1.2.801] - 2026-11-07

### Changed

- System-event notification rules can combine start, clear and scheduled-summary delivery

## [1.2.800] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.799] - 2026-11-07

### Changed

- The bootstrap config is the environment (DOMINEVO_PORT, DOMINEVO_HOST, DOMINEVO_DATA); config.yaml is no longer read, a leftover file with different values is still applied for this release with a warning naming the variable to set

## [1.2.798] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.797] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.796] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.795] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.794] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.793] - 2026-11-07

### Changed

- Terminals are now instances: the Terminal cap's instance methods are retired in favour of the shared instance records

## [1.2.792] - 2026-11-07

### Changed

- Loki logging retires its old enabled flag through a one-time ledger migration; local-network keeps its allowlist and address book through durable state handles.

## [1.2.791] - 2026-11-07

### Changed

- The addon-settings capability answers scoped settings reads and writes for in-process and forked addons.
- A non-admin cannot read secrets through the scoped settings read, and its schema text is localized like the global one

## [1.2.790] - 2026-11-07

### Changed

- A grouped addon on an agent (for example the pipeline runner) is now recognised by the hub from its first call, so its migrations are no longer refused with "no caller identity" at boot.
- An addon running below the version the server requires now always starts, and raises an alert naming the installed and required versions until its package is updated.
- Storage locations are now integration instances, with credentials kept per location in the keychain.

## [1.2.789] - 2026-11-06

### Changed

- Settings rows stored as a bare value (such as an empty brokers list) are rewritten into the standard form at boot, so the Google services cleanup migration can finally apply

## [1.2.788] - 2026-11-06

### Changed

- An addon held back until its package is updated after a server update is no longer reported as failed to initialize.
- A held-back addon is retried quietly until its package is current, without a failure alert.

## [1.2.787] - 2026-11-06

### Changed

- Integration creation is gated by the instance test; integrations.testConnection is removed

## [1.2.786] - 2026-11-06

### Changed

- Pet fountain tRPC routes lose the drink counters and the Clear daily count call
- The integrations list shows the on/off state of the instance itself; integrations.update no longer switches ordinary integrations

## [1.2.785] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.784] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.783] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.782] - 2026-11-06

### Changed

- The hub refuses to delete an instance that another instance still links to, and lists what uses it

## [1.2.781] - 2026-11-06

### Changed

- A runner that hosts its own provider of a collection capability no longer answers a call pinned to another addon, which left the Home Assistant export target Unconfigured
- A forked addon asking a collection capability's list method with an explicit addonId now gets only that addon's rows, not every provider's, so the Home Assistant export no longer mistakes another integration's account for its broker

## [1.2.780] - 2026-11-06

### Changed

- A provider's instances can be listed per section (the kinds that name a function), and an integration is listed for its devices as soon as one of its kinds brings devices
- The broker routes drop list, get, add, remove, test and settings: a broker is an instance served by integration-instances
- Generated tRPC router exposes pipelineAnalytics.getMediaLocationCensus (admin read)
- The hub no longer spawns an addon whose package is older than the running server requires; it is held back and logged until the required-addon update lands
- After a server update the hub brings every addon below the server's required minimum current on boot, even with auto-update off; a failure raises an alert and boot continues
- A delivery to an agent is held when its addon minimum is above what the node holds, naming both versions
- Addon uploads, first-boot installs and registry updates now read the package's requirements and refuse or hold a version the node cannot run, naming both versions; an unreadable requirements document is a refusal
- First boot installs the newest addon version the running server can host when latest needs a newer server, reads requirements through the same registry and npmrc auth as the install, and raises an alert for an addon it had to hold back.
- A held addon install raises an alert and resolves it once a later boot installs the package
- Migrations: in-process builtins get ctx.migrationApi

## [1.2.779] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.778] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.777] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.776] - 2026-11-05

### Changed

- Deleting a device from the UI now also stops the instance running inside its addon worker (no zombie timers, no stale 'already adopted'); accessories of a hub-child camera inherit the hub's integration

## [1.2.775] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.774] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.773] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.772] - 2026-11-05

### Fixed

- A container with an empty TZ no longer reports the invalid zone Etc/Unknown: the site location falls back to UTC and the starter ignores an empty TZ

## [1.2.771] - 2026-11-05

### Fixed

- Updating one addon in a shared runner no longer skips the restart when another member of that runner was restarted moments earlier, so the new code actually loads.

## [1.2.770] - 2026-11-05

### Removed

- The hub no longer keeps a second settings store: create writes the instance record, and settings with no instance provider are dropped

## [1.2.769] - 2026-11-05

### Changed

- A finished appliance cycle's duration excludes the stop delay, and a short pulse after a cycle no longer extends it

### Fixed

- An agent-offline alert resolves when that agent is back online, and a system-restarting alert resolves when the restart completed or the node is back, even if the online event was dropped

## [1.2.768] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.767] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.766] - 2026-11-04

### Changed

- Reading the settings of a legacy integration row no instance record answers for now returns the row instead of an empty object.

## [1.2.765] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.764] - 2026-11-04

### Changed

- The hub can clear one integration's legacy settings rows and their keychain values for the addon that migrated them
- Clearing an integration's legacy rows deletes its keychain values first, so a failed delete is retried

## [1.2.763] - 2026-11-04

### Changed

- The migration ledger no longer shows an applied migration of a not-yet-loaded addon as skipped-newer, and no longer raises a false 'Database is newer' alert; the 'Runners degraded' alert resolves itself once the failed runners are running again

## [1.2.762] - 2026-11-04

### Changed

- Integrations page, wizard discovery word and test button follow what an addon's integration-instances provider describes (role, discovery)

## [1.2.761] - 2026-11-04

### Added

- The Alerts panel now warns, with a link to the Storage page, when a storage type an addon needs has no writable location (for example event media: no thumbnails or track photos are saved), and clears itself once one exists

### Changed

- device-export calls name their instance (listInstances; writes require instanceId) and broker connections are integration instances

### Fixed

- A boot where some addons fail to load no longer deletes the default storage locations of the types those addons declare (event media, recordings, artifacts); the failure is logged and the default is kept
- A hub whose storage defaults were removed by a failed addon load gets them back on the next boot, once every addon declaring a storage type is readable

## [1.2.759] - 2026-11-04

### Changed

- The Add flow of a connection list now offers a kind picker, sign-in or connect, a status label and restore under the old id when the provider supports them

## [1.2.758] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.757] - 2026-11-03

### Changed

- The data-plane gate writes the authenticated caller's username into x-dominevo-user (client-supplied value dropped)

## [1.2.756] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.755] - 2026-11-03

### Changed

- Log destination reads can name the Loki destination to read from (several Loki destinations)

## [1.2.754] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.753] - 2026-11-03

### Changed

- The running-threshold proposal is reachable as a core-blocks query (admin, view access)

### Fixed

- An in-process addon's call to a system-only capability method no longer routes to the camera's driver by its device id

## [1.2.752] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.751] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.750] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.749] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.748] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.747] - 2026-11-03

### Changed

- The media-player routes include power and volume/channel steps

## [1.2.746] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.745] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.744] - 2026-11-02

### Changed

- An agent now verifies which addon a shared runner acts for, so a grouped addon's records and secrets are owned by the addon on agents too

## [1.2.743] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.742] - 2026-11-02

### Changed

- Integrations page lists an addon by its declared integrationRole; a dual entry (devices and service instances) is no longer hidden
- Generated capability routers include the pump-cycle capability

## [1.2.741] - 2026-11-02

### Changed

- The integration-instances capability gains setInstanceEnabled and an enabled field in every instance view

## [1.2.740] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.739] - 2026-11-02

### Changed

- Loki is configured on the Logging page again and no longer listed among integrations
- The generated smtp-provider router accepts an optional instanceId to address one SMTP relay

## [1.2.738] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.737] - 2026-11-02

### Fixed

- The Loki settings migration removes the moved keys from the table they are stored in, so Loki starts again after the update

## [1.2.736] - 2026-11-02

### Changed

- The Integrations page lists connection-only addons (a Loki connection) as integrations backed by a record

## [1.2.735] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.734] - 2026-11-02

### Changed

- Forgetting a cluster node now also removes the settings rows stored for that node

## [1.2.733] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.732] - 2026-11-02

### Changed

- New devices on the network are proposed on the Integrations page without a manual scan, and dismissed proposals stay dismissed across restarts
- The hub holds debug watches and pushes the interest to every node; a debug channel cannot be armed from the Levels page.

## [1.2.731] - 2026-11-02

### Changed

- Serves the new do-not-disturb capability for Echo devices.
- AI generate calls accept a per-call reasoning effort
- Heap ceiling and the hub RSS budget are now set per node under Cluster > node > General; DOMINEVO_HUB_HEAP_MB, DOMINEVO_AGENT_HEAP_MB and the retired secret and CORS variables are ignored, and only the heap ones are named in the boot log

## [1.2.730] - 2026-11-01

### Added

- Serves the new fan-presets and timed-run capabilities (fan speed presets, heater and pump timed runs).

### Changed

- The API gains the timed-run methods (run for, cancel, status).

## [1.2.729] - 2026-11-01

### Changed

- config.yaml bootstrap.requiredAddons is ignored (with a warning); the first-boot addon set always comes from the server package
- Addons now always install from npm: the bootstrap.installSource key and the DOMINEVO_INSTALL_SOURCE variable are gone (a config.yaml still carrying the key boots with one warning); a workspace build reaches a node through dominevo deploy.
- The external keychain master key is read from the fixed path /run/secrets/dominevo-master-key (and .previous to rotate) — keychain.keyFile and keychain.previousKeyFile in config.yaml are retired and only log a warning
- Generated capability routers include device-runs.

## [1.2.728] - 2026-11-01

### Changed

- The hub serves userManagement.getAdminBootstrapStatus (admin-only: is the first-boot admin password still in use)

## [1.2.727] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.726] - 2026-11-01

### Changed

- Customize can now replace a device's native running state with an assigned source

## [1.2.725] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.724] - 2026-11-01

### Changed

- Pin werift to 0.22.9 in the server closure so a newer peer range cannot hoist a version the shipped patch does not apply to (fixes refused server updates)

## [1.2.723] - 2026-11-01

### Changed

- A browser viewer on an allowed origin can sign in again: the hub accepts the language header in cross-origin requests.
- An agent no longer spawns an addon whose package is older than the running server requires, and retries a crash-breaker-failed runner once when a reconcile installs a different version of its package

## [1.2.722] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.721] - 2026-11-01

### Changed

- Addons loaded in the hub process take the active server's packages ahead of an older copy left by the image (benchmark failed to load on 1.2.720).

## [1.2.720] - 2026-11-01

### Changed

- Addons loaded in the hub process resolve the framework again after a server update (1.2.719 left four addons failing with Cannot find module).

## [1.2.719] - 2026-11-01

### Changed

- The server now carries the framework (@dominevo/server/system) and refuses an update whose declared minimum is not met
- HTTPS on or off is now the Serve HTTPS setting in Network > Local access (on by default); DOMINEVO_TLS_ENABLED is ignored and named in the boot log, the image healthcheck probes HTTPS then HTTP, and the hub reads one config.yaml through one loader

## [1.2.718] - 2026-11-01

### Changed

- Migration capability gains the owner-driven declare, start and finish calls for addon catalogues
- Allowed browser origins (CORS) are read live from the new auth.corsOrigins setting; config.yaml server.corsOrigins and DOMINEVO_CORS_ORIGINS are ignored with a boot warning
- A terminal (dominevo login, the MCP setup tool) signs in by browser approval: begin and poll are public, approval needs a fresh sign-in.
- Terminal sign-in approval: audit lines, soft global cap and the requester's User-Agent and address shown to the approver

## [1.2.717] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.716] - 2026-10-31

### Changed

- Added the migrations capability router (hub-only, admin): ledger, pending, dry run, retry
- A pre-migration snapshot the operator restores is promoted over its database at the next start, before any runner opens it

## [1.2.715] - 2026-10-31

### Added

- A device can be powered by a smart switch linked in Customize, with manual power on, power off and force restart (switch off, wait, switch on).

## [1.2.714] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.713] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.712] - 2026-10-31

### Changed

- Integration wizard and settings page ask the addon for the form of the instance being configured

## [1.2.711] - 2026-10-31

### Changed

- Creating a second instance of a single-instance integration is refused with a typed conflict

## [1.2.710] - 2026-10-31

### Changed

- The schedulers capability is served over the API (list, create, update, delete, enable, preview, conflicts, status, traces)

## [1.2.709] - 2026-10-31

### Changed

- A wedged agent shutdown now ends with a self-SIGKILL so exit-time teardown cannot keep the process alive after an update.
- getSiteLocation also returns the site's IANA time zone

## [1.2.708] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.707] - 2026-10-31

### Changed

- Agents receive addon installs and updates again: the convergence dry run no longer blocks every reconcile and holds back only removals.

## [1.2.706] - 2026-10-31

### Changed

- The hub now owns every node's addon set: nodes converge to the hub's any-node addons and tracked agent-ui on connect, after a hub install or uninstall, and every 10 minutes (dry run until addons.convergence.dryRun is set to false); updating agent-ui from the hub now reaches every agent

## [1.2.705] - 2026-10-31

### Fixed

- A node agent stopped by a signal now shuts down within 15 seconds and logs what started it, instead of hanging while looking alive but deregistered

## [1.2.704] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.703] - 2026-10-30

### Added

- The hub exposes the network scan engine, saved scan subnets and discovery-mode classification calls

### Changed

- Integration settings accept an owner-only skipRestart so an addon can save its own settings without a respawn
- An updated addon shows its new manifest (icon, name, capabilities) without restarting the hub
- A staged addon update that fails to swap now fails its update task instead of reporting it done
- Hub: settings dispatch can ask an addon which keys it still declares and remove a stale one

## [1.2.702] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.701] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.700] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.699] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.698] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.697] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.696] - 2026-10-29

### Changed

- A node now announces a desktop-app self-update and a container booting on a new image as a node update notification, and node-restarting/node-updating can be picked in notification templates

## [1.2.695] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.694] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.693] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.692] - 2026-10-29

### Changed

- A node inside the desktop app reports the app version and update state to the hub, and the hub can trigger install and restart.

## [1.2.691] - 2026-10-29

### Changed

- An unpaired agent now shows its real memory on its own page instead of unknown.

## [1.2.690] - 2026-10-29

### Changed

- The agent reports its memory, reclaims stranded pages and gets a heap ceiling sized to the host; a node's launch parameters (heap ceiling, allocator) come from the server and can be overridden per node from the hub

## [1.2.689] - 2026-10-29

### Added

- A node's free memory comes from the metrics provider instead of os.freemem(), which undercounts on macOS
- device-export gains optional methods to list, expose and unexpose actions and notification targets beside devices.
- Forget node now works on an online node too: its certificates are revoked, its connection is cut and calls pinned to it fail at once.
- Generated routers for the pet-fountain capability
- Agents report their own process memory in the topology (the core process showed 0), and an unreadable memory shows as unknown

### Changed

- The agent now reports its own [mem] agent-main heartbeat and reclaims stranded memory, as the hub does
- The hub tells its addon runners which telemetry categories anyone consumes, so unused ones stop crossing the process boundary
- Node launch parameters (heap ceiling, allocator env) are decided by a closure module, with a per-node override and a source line in the boot log
- A node's heap-ceiling override can be read and set through server-management (applies at the next restart)

## [1.2.688] - 2026-10-29

### Changed

- Forgetting a node now clears its per-node capability overrides and tells every node-removal-hook owner
- Forgetting an offline node now revokes its mesh certificates, so it can no longer rejoin by itself; a revoked agent learns it was removed and resets to unpaired.

## [1.2.687] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.686] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.685] - 2026-10-29

### Added

- Generated routers for the new ir-transmitter and remote capabilities
- The remote and template capabilities are routed, and a bound remote command is honoured on cross-node calls

## [1.2.684] - 2026-10-29

### Changed

- A form posted through an addon's data plane (a vendor sign-in page) reaches the addon unchanged instead of re-encoded as JSON

## [1.2.683] - 2026-10-28

### Changed

- Agents found on the network lists each agent's name

## [1.2.682] - 2026-10-28

### Changed

- A freshly paired or re-registered agent node now receives every any-node addon installed on the hub, at the hub version
- A fresh agent is named after its short host name and architecture, and the hub offers agents its internal address instead of the public endpoint

## [1.2.681] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.680] - 2026-10-28

### Fixed

- A desktop or container agent renamed from its own page now shows the new name on the hub right away, even when the rename was made while it was pairing

## [1.2.679] - 2026-10-28

### Changed

- A pet feeder shows whether it runs on mains or on its battery
- Added the ir-transmitter capability routes.

## [1.2.678] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.677] - 2026-10-28

### Changed

- An agent now keeps its own server closure current: unpaired it follows the npm latest, paired it follows the hub's version, checked at boot and every 6 hours (turn off with DOMINEVO_AGENT_SELF_UPDATE=off).

## [1.2.676] - 2026-10-28

### Fixed

- An agent advertises itself on the network again, so the hub lists a new agent for pairing without typing its address
- An unpaired agent no longer crash-loops: it stays up to be paired and starts its addons once pairing completes

## [1.2.675] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.674] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.673] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.672] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.671] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.670] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.669] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.668] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.667] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.666] - 2026-10-28

### Changed

- The hub raises a critical alert when npm or Hugging Face stays unreachable, and resolves it on the next success

## [1.2.665] - 2026-10-28

### Changed

- A shared events link can open a track's detail page, and shared links now use the operator's colour palette
- The hub raises a critical alert when npm cannot be reached (addon and server updates are paused) and resolves it when the registry answers again

## [1.2.664] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.663] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.662] - 2026-10-27

### Added

- The hub serves Actions: list, run, stop, run traces and camera links

## [1.2.661] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.660] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

## [1.2.658] - 2026-10-27

### Added

- Dominevo Server (@dominevo/server).
