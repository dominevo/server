# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Core-block migrations now read a stored block whose target names a retired device type, instead of skipping it as unreadable
- The device-template renderer understands now, the time filter, and the camera alias for a caller-supplied device, and reports which devices and whether the clock a text reads.
- The hub announces a stable random hub id on the LAN and signs it into the pairing offer; a pairing without an address the agent can dial is refused with the reason
- A step's 'only if' can use a time-of-day window, and a scheduler follows a time-of-day condition at the moment the window opens or closes.
- An addon route can be declared per instance: the hub serves it at /addon/<addonId>/instances/<instanceId>/<path>, and the address without an instance stays the default one
- An account can be linked to one instance of an integration: /api/oauth2/authorize takes instance= beside integration=, and the link, its tokens and oauthVerifyAccessToken name the instance
- Saving an automation template re-expands every automation made from it; an automation that no longer fits is flagged and keeps its last body; a template in use by an automation cannot be deleted
- Device search filters by vocabulary action, using the same check as the command picker.
- Toggle on a switch reads its current state and flips it, and refuses when that state is unknown.
- Storage drain locations now emit a regular progress event and a one-time completion event (#538).
- Workload started / stopped / crashed / recovered events are raised from a workload's state changes
- A data migration can now move instance records, re-key a device (keeping its id, settings and history) and tombstone a device in the same transaction as its other edits, so a failure rolls all of it back together.
- Actions run the full step vocabulary through the shared step runner, and an action that calls another is stopped on a cycle at save and at run time (never deeper than 8).
- Notifier group: a member can be delivered only when an earlier member was not, and can be limited to event types and classes
- The hub keeps the devices an automation is holding on, so a hold that ran out during a restart is turned off at once.
- Shared credential usage recorder: login sessions and linked apps keep last use, address, client and count, persisted at most once a minute and on shutdown
- Egress routes: the local-network addon provides the egress-routes capability (pinned wireproxy, loopback front, leak guard, keychain-backed secrets)
- Lights and fans without their own relative action get one from the kernel: brightness step (clamped 0 to 100) and oscillation toggle, refused with a logged reason when the state is unknown
- Button and knob presses are recorded: each press is a row of the device's Interactions list, and a fast run of the same event (a knob turn) is one row with a count
- deviceManager.discoverDevices passes the multi-lens hint through
- New builtins: geocoder (queued, cached address lookup that can be switched off) and map-provider (hub tile proxy with a bounded cache and rendered map pictures); the place map settings move here from the orchestrator on first boot.
- The push to the Dominevo app carries what each alarm button does; an oversized push gives that up before any picture or button
- A question about who may be told of a subject carries the verified id of the addon that asks.
- Hub: administrators can search for TVs on the network that are not added yet, and add one. A TV that answers to both the Chromecast and the DLNA add-on is listed once for each
- A storage location tells whether it is nearly full by the same rule as its notification, and which disk it is on (planning#1667)
- An addon data plane can declare that it serves many cameras on one socket.
- A command that a person made through the assistant keeps the person's name and says it came through the assistant.
- The live view inside a notification can use the live video connection, for its one camera
- The answer that somebody already talks through a camera has a text in English and Italian
- A device that became its child can go back to a container, or change from one form to another, with one preview of what moves and what stays
- A phone that a doorbell call rang can open the camera of that call, answer it and hang up; the pass ends with the call.
- A phone can say which live protocol its notification views use
- Settings of a person live with their account: they follow the person across devices and leave with the account. A client cannot write them around the hub's checks.
- The push action route of a personal device answers the silence windows a SNOOZE opened

### Changed

- An artifact handed over by another addon is read to its end instead of waiting for ever
- A notification group hands each member its own list of pictures, and only app members the correction bar.
- The calendar reminder settings report a switched off device, a list of devices that could not be read in full, and a shared device an administrator chose for the person
- A calendar reminder with no chosen destination, or none left that can be used, is not sent to anybody: choose where to receive reminders in the Calendar app
- A person's own choice of what a device tile shows is applied over the stored one; the tile picker names the real automatic value of a device with several measurements
- Dashboards are stored on the hub: create, edit, copy, delete and share them with view or edit rights, with every device checked against the person who saves
- Dashboards: a copy or a save fails instead of dropping widgets while devices are still loading, the cleanup of dashboards without an owner needs two reads of the user list, one person can own 50, and lists open no whole document
- Sharing a dashboard is no longer reported as failed when only the message to open pages could not be sent.
- App notifications no longer carry the mark of the retired Correct / Wrong buttons
- The notification-answers capability is known to the hub (routing, caller stamp, API explorer and catalogue)
- A device keeps a feature (PTZ, audio, reboot ...) while its capability is only not registered yet at hub start, after a provider restart or an agent reconnect. A provider that stops, restarts or crashes no longer costs a device a feature. A feature is removed 30 seconds after a provider running on the hub withdrew the capability, if that provider is still connected and the capability is still absent; when the operator switches off a capability only an add-on wrapper provided, once the device's connected provider is known not to serve it itself; or when the capability it depends on was removed. Not covered: a capability withdrawn by a provider on an agent, a switch-off on a device hosted by an agent or composed from others, or a capability that disappears across a provider restart, keeps its feature.
- The app push carries a button that has a code and no link (a choice of a raised notification) as that code
- An empty data directory variable no longer puts the node's npm cache in the working directory, and an npm command that cannot be marked as running is logged as a warning
- The available memory the model picker budgets from is capped at the container memory limit when one is set.
- Each node now keeps its npm download cache in its own data directory and empties it after an install when it is over 1 GB; the first install after this update downloads everything once
- Every person has their own calendar reminder settings; nobody follows a calendar until they choose one.
- A calendar event can carry its own reminders, and an all-day event can be set to have none; the hub keeps them for calendars that cannot store them.
- Calendar reminders are planned on the hub and sent to each person who follows the calendar: at the times the event or the person chose, once, and cancelled when the event goes. A calendar that cannot be read keeps its planned reminders.
- A tracked-event choice stored on a container follows the link to the container's main child instead of being dropped; the editor says that only that child is linked
- Calendar reminders survive a calendar source that is not connected, are called back when their event goes while they are being handed over, respect a mute for the moment they are due, skip a destination that was removed, disabled or is not that person's, and read each calendar on its own so a slow one does not hold up the rest.
- Calendar reminders: the reminder choice of an event is forgotten only after its calendar was read without it and its last known date is over a week old, a reminder cancelled while it was being handed over is called back, and write logs no longer name a calendar
- A calendar that could not be read is reported as unread instead of empty.
- A regular user creates, edits and deletes their own notification groups (own notifiers only, up to 50), with post, history, image and magic code open to the owner as well as administrators; a member that changed owner is skipped at delivery
- An addon folder is replaced through one swap (build beside, two renames, a journal with its intent); an uninstall during an update in flight is refused
- The nightly backup no longer stalls on a unix socket or pipe in an addon's data folder: such entries are skipped and logged, and a stall now names the entries still open.
- A scheduled backup that fails, or reaches only some of its destinations, now raises an alert with the schedule, the reason and the last good backup; the next clean run closes it.
- Two devices of different integrations are linked on the identifiers their providers declare; a PoE port's link adds power-source to the camera it powers, which the operator can switch off in Customize.
- The log ring refuses debug lines unless that device is being watched.
- HTTPS on or off is now the Serve HTTPS setting in Network > Local access (on by default, applies after a restart); DOMINEVO_TLS_ENABLED and the config.yaml keys mode, hub, agent, auth, tls and bootstrap.settingsStoreAddon/forceDisable are no longer read
- The crash breaker retries a runner it parked as failed once when the package version it hosts changes (one retry per new version)
- A washer or dryer helper with a power plug is restartable through the power-source link of its composed device
- local-auth answers userManagement.getAdminBootstrapStatus from the stored password hashes
- Customizing a device with an optional reading (power, energy) no longer fails validation; the composed reading is omitted when its source is lost
- device-history now records appliance runs (start, finish, energy) and survives restarts.
- Core blocks keeps a durable timed-run deadline per device, so a heater or pump left running is switched off even after a restart.
- The hub RSS budget can be set per node and wins over DOMINEVO_HUB_RSS_BUDGET_MB
- Node settings rows now carry their node id, forgetting a node removes its settings in one step, and a device's fleet-default settings resolve in one place for the hub and the runners
- Addon migrations of a grouped addon (Home Assistant export, Google export) are no longer refused at boot: the engine accepts the runner that hosts the owner, like the keychain
- The migration engine now accepts a grouped addon's catalogue from the runner that hosts it, read from the installed manifests, so Home Assistant export and Google export migrations are no longer refused at every boot
- A linked camera's still is no longer rejected as stale after a slow capture: the snapshot capture time is now when the frame arrived, not when the capture was queued
- Loki logging has a per-instance on/off switch on its destinations record; a Loki switched off at the old registry toggle is carried over to it
- Loki logging no longer switches itself off at boot: the retired enabled flag is only removed, and the registry-toggle migration now runs after registration under the right addon id
- Integration rows are keyed by the bare addon id (rows saved as addon:<id> are rewritten on boot), a tolerated migration failure raises a warning instead of a critical alert, and the camera grid asks for its own devices under the right id
- A migration converts stored pet-fountain core blocks to the split pump-cycle composition
- An addon blocked by its own migrations no longer takes the other addons of its runner down; it is logged as blocked and skipped, and a runner where nothing could start is parked as refused instead of crash-looping.
- An addon in a shared runner group (such as Cloudflare TURN in net-access) can save a secret field of its records, on the hub and on an agent: a record kind and its secret refs are always owned by the addon id, the hub or agent verifies which addon a grouped runner acts for, and a migration re-owns kinds an earlier build declared under the group id
- The records-owner migration no longer stops on a kind declared under both the group and the addon: when only one side holds rows the empty one is discarded, both empty keeps the addon's, and rows on both sides fail naming each side's row count and newest update
- A record kind that exists under both a runner group and its addon with rows on both now keeps the newer side and parks the older one as <kind>~superseded-<owner>, instead of failing the owner migration.
- An infrared TV is a real media player: plug power truth, volume and channel steps sent as repeated trains 150 ms apart, and a typed error for a button the remote lacks
- The LAN access settings (HTTP, HTTPS, mDNS, passive discovery, local hostname) are per-node settings, copied from the existing values
- Existing washer, dryer and heater helper devices are converted at boot to plain Customize running, power and power-source settings, keeping their threshold, dwell times and plugs.
- Appliance and heater helper compositions are no longer compiled; stored ones were already rewritten into Customize facets by the helper-to-customize migration.
- The snapshot wrapper logs, at info and on the camera, when a failed capture is answered with the cached frame
- A composed device (a dryer, washer or heater) now resumes its last running state after a hub restart instead of reporting unknown, so a cycle that ends right after a restart still notifies
- core-blocks can propose a running threshold and dwells from a device's own power history (read-only)
- Loki log destinations can now be several: every enabled destination receives the logs
- The sqlite registry can clear an integration's legacy settings rows and answer the keychain refs they held, for the rows-to-record migration
- Local network names its node-settings capability up front, so its per-node values resolve at boot.
- Alert center settings are declared on the cluster hook; the form and stored values are unchanged.
- Console logging level is declared on the cluster hook; the form and stored value are unchanged.
- Snapshot stale TTL is declared on the cluster hook; the form and stored value are unchanged.
- Device history retention settings are declared on the cluster hook; the form and stored values are unchanged.
- Native metrics sampling settings are declared on the cluster hook; the form and stored values are unchanged.
- Local network settings are declared only on the per-node settings hook; the form and stored values are unchanged.
- Adding or creating a device passes the integration it belongs to on to the provider.
- Migrations: the hub answers the migration API version on declareOwner and the facade over records, settings, secrets and legacy rows is built into every addon context
- Crash and refusal alerts name the core block or addon, and the crash-loop alert includes the last error.
- A composed pet fountain serves its tank as a Water consumable even without a maintenance entity
- A stored pet-fountain composition loses the drink counters and the Clear daily count forward on the next start
- The migration API reports each integration's stored switch so a disabled integration stays disabled
- A waited action call (an automation step) now lasts as long as the run instead of failing after 60 seconds; a run over 60 minutes is stopped and reported timed-out.
- Cap calls from forked addons now honour each method's declared timeout instead of a flat 60 s; the three bounds under 60 s are terminal-session.pullOutput (15 s), audio-analyzer.classify (30 s) and training-provider.validateCredentials (30 s).
- The media-player remote status carries positionUpdatedAt (null).
- Legacy integrations and storage_locations tables are dropped once their records hold the data
- Storage locations are now integration instances: the location form picks a provider, its credentials are kept per location in the keychain, and an existing location's credentials are moved over on start.
- Storage locations are managed only as instances: the storage upsert, delete, test and provider-list calls are gone; the instance form no longer carries the state, which the Storage page owns
- Log destination settings are per-node (existing values copied to every node on first boot); core-blocks settings are cluster scope
- Log level and retention are per-node settings: existing values are copied to every node known at upgrade, and a node that joins later starts at the default level and retention, not the old cluster-wide value
- Internal: autotrack and remote-access state is read and written through the typed state API under the same storage key; nothing changes for the operator.
- Camera grids are now instances on a Camera grids page: the list is kept as records, migrated in place with the same ids and cameras
- The addon-call plane carries listScopedSettings to forked addons.
- The quick-run length of a timed-run device (heater, pet fountain) is a per-device setting instead of a fixed 30 minutes
- A forked addon call for the deleted global settings methods is refused by name, and the addon service no longer exposes them.
- Device aliases (generated once, editable, unique) and a sandboxed device value-template renderer (nunjucks in a budgeted worker thread); the state mirror no longer mixes two addons that share a stable id
- A device owned by a forked worker now reports its alias in getDevice and listAll
- A settings call to an addon id its runner does not host now names the addons that runner does host, instead of a bare 'not loaded on this node'
- core-blocks now provides the read-only hero-layout capability, serving the device hero model
- The remote runs declared sources under a per-device lock with a bounded wait, resolves a source by name or channel number and refuses undeclared channels
- Hero layout provider serves the list rows of many devices in one call (getRowModels)
- Climate and water-heater runtime state keeps the last non-off mode on every provider write, so power-on can return to it
- Climate and water-heater power-on now remembers the last mode the device ran across a hub restart; the other readings are still re-read from the device.
- Fixed built-in integrations are seeded through integrationInstances.createInstance instead of integrations.create
- Storage locations are stamped with their mode and the retired default flag removed by a one-time migration, not at every boot
- A storage type with no enabled location is repaired at every boot, not only by the one-time migration
- Actions can be throttled with a minimum delay between starts
- An action run forwards the command origin it was started with onto each device call it makes
- Remote: the Power key always sends power, explicit on/off is used when both are bound; a stored power mode and the lettered colour roles are migrated
- Integration-instances calls from a non-admin session are admitted only for an addon that serves user-scoped rows, and are filtered to the caller
- A scoped capability method whose input takes {} is also callable with no input
- A timed run turns itself on only for stoves and fountains. Any other switch stays off until Customize enables it.
- Actions, scheduler points, fan presets and generated automations render device value templates in their arguments
- An action step can carry an if condition and an else list, in actions, schedulers and fan presets
- Device templates gain the trunc and onoff filters; the migration API lets an addon read its own per-device settings and the aliases of named devices
- The device manager records which optional capability methods each provider implements
- A camera keeps its PTZ, reboot and two-way-audio features after a hub restart or while its agent is offline, until its own provider answers
- A provider-spawned accessory device's role is set only when it is first created, like its name: a role the operator changes now survives restarts. A later role change by the integration does not reach an existing device (same as names).
- A device saved with the retired thermostat type is read as climate, a provider's role fills a device that has none (never one already set), and capabilities such as timed run bind by type and role, following a role change at once.
- A fan preset is applied through the fan’s own controls and reports each value as applied, failed, refused or not run; a write to a fan field linked in Customize is forwarded to the linked switch or control, checked against its range and options.
- Power on, power off and forced restart refuse a stored power-source link that names the device's own actuator switch, with the reason switch-is-actuator.
- A leftover config.yaml is no longer read, and empty retired storage tables (the three pipeline-analytics shells and vec_object_clip) are dropped at boot when they hold no rows.
- The device Export tab shows a derived 'Name on <instance>' field for every export that exposes the device, saved through setExposedName.
- A light group's source picker and save check now see each member's switch sub-role, so a switch-light relay can join a light group.
- A stored token grant, internal action or composed device that names the retired thermostat type loads again, read as climate
- New messages for an email target with no sender, or a sender that no longer exists.
- A remote reports that it does not read the player's mute back
- The device picker finds a device by its parent container's name, including a typo, and lists an exact name first.
- Device template grammar takes its filter list and argument limits from the shared catalogue.
- Core blocks, schedulers, templates, actions and devices keep operator tags; renaming or removing a tag rewrites all of them in one call
- Renaming or removing a tag now also rewrites notification rules
- The tags list survives an unreachable owner (its count shows unknown); rename and remove refuse naming that owner, and cover every notification rule kind
- A forced restart through a power source uses the switch's native power cycle when it has one, instead of off / wait / on.
- The default switch toggle refuses a switch that only reports its state; a forced restart refuses (switch-options-unreadable) when the linked switch's options could not be read instead of switching it off blind.
- Power on / off of a device whose linked switch only reports are refused as not-settable before the switch is called; the hero draws no power on / off for it, and a failed switch-options read is logged with the device (D1058)
- The device manager stores each device's provider-declared identifiers and refuses them from anyone but the device's own provider.
- device-manager.listIdentityCandidates lists devices of different integrations that share hardware identifiers (auto / proposal confidence); read-only, no links yet
- A restored alarm-panel state saved before the rename keeps its PIN requirement (requiresCode is read once into codeRequired).
- A device shows a command's value at once: the hub holds what a switch, fan, cover or thermostat was told until the device confirms it, the command is refused, or 30 s pass; history and automations still record only what the device reported.
- A held command ends the moment the device answers otherwise (locking, jammed, arming) instead of hiding that answer for 30 s; a stale report still keeps the commanded value.
- The hub now schedules device state reads for migrated providers: a command returns after the device was re-read, re-reads follow until it is confirmed, and reads never overlap (D1062).
- A power source added by a device link is checked against that link before every restart or power on/off; a lost or unreadable link refuses instead of cycling a port that may now feed another device
- A device-link contribution is retried when its customization changed under the write, re-derived after every operator Customize save, and cannot be deleted — switch it off instead
- A device that only retains a wired client's MAC (its client left) no longer keeps the auto link when another port freshly reads that MAC: the fresh port takes it.
- An operator-confirmed identity link whose evidence is gone no longer acts: its power-source contribution is withdrawn so the port the camera moved to can contribute, and a restart through it is refused as link-lost; an orphan customization's link stamp is withdrawn even though its camera was removed.
- A host with an Intel iGPU and an NVIDIA card keeps OpenVINO on the iGPU; the NVIDIA card is reported present but not usable (no CUDA execution provider).
- The registry switch move (body to registry) is a ledgered migration that backfills a row for every existing instance, services included
- A composed valve offers set-position only while every member valve can be positioned
- Core blocks lists template instances, the read behind a device's linked triggers
- An addon running a dev build newer than the registry latest is never moved down to the older registry version
- The alert centre announces a device fault at its warning tier
- A migration refuses to re-key a device to another addon while its settings hold a keychain secret, instead of leaving the secret under the old addon
- Rooms and tags are records with an id: renaming a room or a tag is one change and no longer rewrites every device, rule or block; existing rooms, icons, descriptions, zones and tag colours are migrated automatically.
- A migration blocked only on another addon's step that had not applied yet now runs as soon as that step applies, without restarting its addon
- An on-for hold is now cut to the device's run limit (heater 3 h, siren 10 min, pet fountain 5 min), including holds saved before
- Removing a device now removes the accessory children it owns, and a one-time pass removes existing child rows whose parent no longer exists
- An automation draft whose on-for exceeds the target device's run limit is refused, and an already saved one is cut to the limit when it runs
- Apps for the viewer shell are declared through the app-source capability and listed, filtered by role, by the apps capability.
- Integrations can adopt what they discover on their own: the device manager keeps an adopt mode per instance, records who adopted each device, and marks a device the source stopped listing as withdrawn without removing it
- A device released before adoption records existed has no record, so switching an existing instance to auto adoption may adopt it again
- Ten error messages that reached an Italian operator in English are now translated (tags, rooms, mail relay, CLI sign-in, Ecowitt setup).
- Local access, Alerts and Snapshot cache settings sections no longer pin one column, so they use the available width
- The apps list passes each app's icon (glyph or image) through
- Device bindings no longer carry a kind
- The device history, notifier group and storage location settings carry catalog keys, with Italian
- The storage location, system configuration and cluster model forms are available in Italian.
- Error texts of the API have catalog entries with Italian; unused translation entries removed
- The hub registers the capability and vocabulary catalogs and drops translations whose English source changed.
- The built-in remote component palette names each component in both languages from the framework catalog
- The hero layout service resolves each hero text for every shipped language from the framework catalogs
- core-blocks logs, once per language at startup, the framework translations it refuses as stale
- The addon-pages aggregator serves a page's utilitiesCss with a content-hash URL
- The Network address book carries the connection kinds addons declare: flag an address for one (setDeclaredAddressRole) and clients read it (getRoleEndpoints).
- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.
- Existing viewer rows are converted once at boot to grant items (all devices, per-device items, one app item per addon); the ledger note lists every user before and after
- The device remote can be used by any person who can reach the device, unless the device.remote feature is revoked; remote.getLayout serves the layout without the template list.
- Owned devices: the hub hides a device from everyone but its owner, admins and the users it is shared with, in access checks, device lists and live events
- Delivery section strings for the notification target form.
- Reolink: a typed refusal text for a camera added from the hub form when the default integration cannot be created
- The node default and the platform probe read the same accelerator facts, merged by device, so an AMD node with an opened WebGPU adapter defaults to WebGPU
- The boot probe replaces the published accelerator facts, so a WebGPU adapter from a previous boot or removed hardware does not survive a restart; a node resolving hardware without facts logs it once
- A pool that publishes accelerator facts before the boot probe finishes keeps its rows
- Personal device error messages (English and Italian).
- A Customize trigger's limit is now one condition tree; existing triggers are migrated at start
- a repeated 'update available' for the same package, node and version now stays one alert card instead of stacking
- A discovered device saved before its device type was retired (ESPHome boards seen as 'hub') is no longer offered for adoption with that type, which failed the adopt; it is offered again, correctly typed, as soon as the device is seen on the network.
- setLocation now resolves an area id or name through the area model instead of answering "room not found"
- An event-emitter device can opt in to double-press detection from its device page: two presses of one button inside the window arrive as one double press, a single press is delivered after the window
- An Action's Send notification step sends the buttons written on it (planning#1102).
- Hardware slots (gpu/npu/coral/nvidia) are read in one compat adapter that turns them into compute units; every other reader asks the units (planning#1002 P5a)
- New error text: personal-device.rate-limited (a self test push sent too often).
- Doorbell call list: a doorbell can ring chosen users and phones as a call, a notification or both (the doorbell-call capability and its device form; the phone app registers a call token and answers or declines a ring).
- Doorbell call list: the form names the people and phones that cannot be rung as a call yet
- A signed-in user who is not an administrator can read the hub's public endpoint (localNetwork.getRoleEndpoints with roleId publicEndpoint); the internal, app-connection and notification-tap roles stay unreadable there.
- The TV remote now logs every key it sends and why a key was refused.
- Core-blocks provides the ir-library capability (Flipper-IRDB and SmartIR)
- The IR library lists the file format each source serves (flipper or smartir), so a client picks the role table from the source.
- A notification group sends to all its members at once; each notifier queues its own deliveries.
- An app can declare requiresFeature, and the apps list hides it from a person who does not hold that feature
- Node streams: the hub-side broker and splice for a duplex byte session between nodes
- Nodes answer a hub instruction to dial a node stream ($node-streams.dial); the hub stamps the sending node on node-streams calls from an agent.
- The hub's addon bundle source now carries the fingerprint of the certificate it serves
- A node-to-node stream whose consumer is still draining a backlog is no longer cut as peer-lost after a backpressure pause
- The alert badge counts only important unread alerts; a failed model download is now an error
- Container checks in location alignment, linked devices, history and log tags go through the shared device-grouping predicates; behaviour unchanged
- The hub's mDNS advertisement and its public address answer are derived from one list of hub origins, so the LAN, public and other public origins always agree.
- Notification groups now show the Dominevo logo instead of a calendar icon
- A notifier group stamps its id on every member's notification and records a member that accepted but did not send (a muted phone) as skipped, so a fallback member still fires
- New artifacts builtin: a hub-only protected image store read through one signed-in route, with one-shot upload tickets, https URL import and square crops; the upstream address policy can also refuse private ranges
- The hero layout serves tiles and resolves a tile action to the model's own call; a share link with camera controls and a phone credential reach the device-tiles read and run
- Log lines mask a watch pairing grant (dwp_...) and watch pairing error messages are translated.
- Actions honour a run mode (restart, queued, parallel, single; default restart) and refuse a save that binds a step number to an undeclared variable
- Device history can backfill a capability's trail at the times it was observed
- The device manager can re-point every reference of a device (links, generated triggers, notification and export entries) onto another device
- Manifest writes always start from the file on disk, so a package row dropped by another writer is no longer written back
- A composed device whose stored composition gives a method no command keeps running; the call to that method is refused as not-composed and logged once
- Notifier groups issue, reveal, rotate and revoke a magic code; posts accept an https image URL and record how they arrived
- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).
- Snapshot media route: ?cached=1 answers from the cache only (a held frame at any age, or 204 with X-Snapshot: none) and never captures, so a thumbnail cannot wake a battery camera
- Device tiles say whether the device can be talked to (talk flag from its intercom binding)
- hero-layout serves getDetail, the whole hero of one device
- hero-layout resolves a detail control to the model's call
- snapshot media: a failed cached or capture read answers 500 and logs the cause on the device
- Personal devices (phones, tablets, watches, the app's push and doorbell calls) now ships inside the server closure as a builtin with the same addon id, so no settings or records move; the installed @dominevo/addon-provider-personal-devices copy is removed on every node and its release history stays in the repository's git log
- Terminal (interactive sessions and Terminal cameras on every node) now ships inside the server closure as a builtin with the same addon id, so no instance or setting moves; the installed @dominevo/addon-terminal copy is removed on every node and its release history stays in the repository's git log
- A bucket's receivers are listed by notificationBuckets.receivedBy, so a member who may only receive sees what was sent to it.
- A remote-backed media player with a layout link but no command map now publishes its media-player state, so its page no longer goes blank
- Walkie-talkie between household devices: the app can talk to a device or a notification group through the hub (live audio, a push wakes the receivers, a per-device do-not-disturb), on a new walkie data plane of the personal devices builtin
- The Customize power proposal for a media player reads the plug's history as an on/off load: the device type now reaches the algorithm, so the threshold sits mid-gap between standby and on, with a one-report start hold
- A share link on events now serves the discarded-track reads for its cameras.
- A customization of an existing device whose added capability gains a method in a release keeps planning; the new method is refused by name instead of taking the block offline
- Device discovery on a provider whose discovery is driven by the network engine (Chromecast and similar) now finds its devices instead of answering an empty list, and a failed scan is reported
- A phone that registers again with the same installation while its owner cannot be read yet is refused to retry instead of becoming a second personal device
- Device search results now carry the device role
- A one-time migration converts stored widget designs (library and per-user) to the new tree format
- The calendars aggregator routes event writes to the calendar's owning source; imported calendars are editable event by event.
- A trimmed app push's full-content path now spells an event id with a + or / so the phone's extension fetches it
- Core blocks serve pickable-entities: devices, actions and notifiers in one read, a phone shown once, an unreadable source named.
- The pickable-entities provider reports the step count of each action.
- The picker source returns each device's area; the device pickers' provider and area reads no longer list the whole fleet separately
- Core block processes no longer load every capability schema at start, cutting each block's memory by roughly 230 MB
- The app push names a hub artifact as <TYPE>:artifact:<id> instead of a path
- Homematic devices with a single actuator can fold into it; the Homematic provider carries the actuator's settings across before the fold applies
- A camera's own devices are listed in one stable order (by id), then the operator's picks in their stored order.
- Folding a container re-points schedulers and recipe automations that named the child, and deleting a device trims them (a schedule left with no step is switched off, never deleted)
- Deleting a device lists a schedule or automation that still names it in a trigger or condition as kept, next to what is rewritten
- A fold or deletion no longer misreads hand-written code by a bare number, refuses what it cannot judge (unreadable template, unresolvable device position) and says why, and a template store not ready is retried
- A container fold no longer misses a device passed as a plain argument in hand-written automation code, a template whose instance is gone no longer blocks other folds, and a fold that waited for a store that was not ready is retried when it becomes ready
- deviceManager.getDeviceReport answers ops_device: freshness, typed reasons why a function is off, the pipeline summary.
- pipelineAnalytics.searchEvents (ops_events) is device tier: a caller who is not an administrator must name the cameras, each one is checked against its grants, and naming none is refused.
- Registering a phone that already has several records of the same installation now folds them into one: notifier groups, rules, mutes, call lists and watches move to the kept record, then the duplicate is removed.
- Folding two records of one phone refuses while a mute, do-not-disturb or doorbell list mirror has not loaded, never revokes a push relay device another record still holds, and merges nothing while no record has ever reported
- Customization: the switch of one linked reading turns off only that reading; its neighbours of the same capability keep their links, and a reading switched off shows the device's own value again
- calendars: a calendar that cannot be read keeps its row, and a write to it is refused with the reason
- The Where row of a personal device's hero is read as the person who opens it, so the owner and an administrator see it and nobody else does
- A post to a notifier group hands each app member a notification reference of its own, so the push opens the post in the Notifications app
- A group post is saved before its push leaves, so the open reference never points at nothing
- Plain error messages (English and Italian) for an Events band without a trigger
- A camera whose composer claim binds a cap from boot no longer loses its other features when the hub restarts, and the boot feature pass no longer overwrites what a provider registered while it ran
- A tile's unknown-state pair and row actions are accepted by the run path with the same confirm and guard
- The device load refusals (config, metadata, runtime state) name themselves retryable so a provider keeps trying them slowly
- The restore log lines of a runner with a plain logger keep their deviceId tag
- A restore that ends while held back (built, refused, removed) frees its slot, and an Ecowitt Gateway adoption says the Gateway is still being restored
- A phone push names where the notification's own content is read, and a group member gets it only with its own delivery
- The push relay hub ID is created on its first use, which can now also be an administrator opening the notification targets
- An image upload that is too large is answered "too large" reliably: the connection is no longer closed while the upload is still being sent, which could turn the answer into a broken connection.
- A request to an addon page sent without a declared length (chunked) whose body the hub had already read is no longer refused with an empty 400
- The stays of a phone are saved with their address for a year, also when the phone delivers its trail hours late; an address that could not be found is tried again. To do so the hub now sends the position of every finished stay of every user's phone, tablet or watch to the configured address search service without being asked (by default the public OpenStreetMap Nominatim); clear the address search URL to stop it
- When a phone passes to another user the name of its last Wi-Fi is cleared with its position, also when the phone's clock runs a few minutes ahead
- Add-ons can offer their own notification rules: each person sees and changes only their own, administrators see all
- Calendar digests and event reminders are now notification rules of the calendars: a digest is sent by the calendars at the same time, to the same destinations, and waits up to 10 minutes when a calendar cannot be read instead of leaving its events out
- A person who may read a house rule of an add-on no longer sees which phones it sends to, in the rule or in its form
- A calendar reminder rule with no device chosen is shown as sending to nobody, no longer to all of the person's devices
- A rule of an add-on says which of its destinations are switched off or gone, only to a person who may see all of them
- The hub proxy drops every caller and share header a client sends to an addon and writes its own, on HTTP as on WebSocket
- A phone that loses the answer while it renews its sign-in can ask again and stays signed in; apps that do not use this see no change
- A device added while another add of its addon runs is never removed by mistake, and a camera is never put under a recorder whose kind is not known yet
- Network discovery: asking the hosts of a saved subnet for several device types is spread out instead of sent all at once, and one search that fails no longer loses what the others found
- Devices without a valid integration are reported first, and a day later given the only integration they can belong to; the rest raise an alert
- Removing a Zigbee device before its server sent the device list says to try again, in English and Italian.
- Hub: a search for TVs names the add-ons not asked because they are switched off, apart from the ones that could not search
- Only an administrator can save a new or changed rule or calculation in a dashboard
- A dashboard condition or calculation reads only what a device offers: a hidden field answers like one that does not exist, when it is judged and when it is saved
- Before a device is deleted, the dashboards that only read it are listed too; a calculation then says that a device was removed instead of giving a smaller number
- A dashboard made on a newer hub still opens after the update is taken back
- Dashboards: a condition reads each state once and only what the device offers, with a limit and a time limit; an editor learns nothing of a device they do not see
- Dashboards: when a device is removed, a widget with a condition that read it is shown from then on
- A post to a notifier group can carry a list; the calendar agenda is drawn as a list; a closed notification on iPhone says the first rows and the total, on an app new enough to draw the whole list, and every other phone keeps the whole text
- A notification to a group keeps its whole text when the drawn list would cut a word or leave out a row
- A device heard on the network without its address no longer replaces the known address with a name the hub cannot resolve: cast TVs are not reported offline while they are on
- One shared list says which capabilities tell where a device was
- The hub words an alarm arm that armed nothing in the reader's language
- A failed step of an action that is marked to continue is logged with its device
- A list posted to a notification group reaches each notifier of the group in that notifier's own format
- A notification group says to its owner and to administrators whether it has a code for outside senders, without revealing the code
- People who are not administrators can create, change and delete their own notification groups: only with their own notifiers, up to 50, and never somebody else's
- An administrator's own personal group stays personal when it is saved on the integrations page
- Saving a group's picture no longer undoes a change, a hand-over or a delete of the group made at the same moment
- A person's calls for their own groups are limited in number, never made with a token, and a group in use is refused without naming what uses it
- People who are not administrators can list, add, change, test and delete their own notifiers
- A person who is not an administrator cannot aim a notifier at an address of their choice; a failed test gives them a fixed reason
- A person who changes where a notifier sends types its saved passwords and tokens again; what the notifiers addon says when it fails no longer reaches a person
- The hub knows which node a call passed on for an agent came from, not only that the hub passed it on
- The recent events of the cluster are given only to the hub itself, and a call the hub keeps refusing is one line in the log with a count
- A node builds its registration anew at every attempt, so the hub gets what the node offers now and not what it offered when the attempts began
- Authentication page: the text of Trusted reverse proxies says when to add your own proxy and what happens until you do
- A capability call that names a node gets what the server adds per request to that capability on the hub.
- The picture of an energy summary is no longer sent to an app that draws the same figures itself
- The full view of one device also carries the door linked to a lock, the presets saved for a fan and what a siren can be asked for.
- On the page of a lock, the linked door is named only to a person who may see that device; a part of the page that does not answer within three seconds is left out.
- A condition that cannot be read is now "not known" instead of false, in every automation and scheduler, the ones you already have included: "NOT (the door is closed)" no longer counts as true while the door cannot be read, so the automation does not run, and its run list says what was not known. Active after the update, nothing to save again.
- In a condition, "is different from" a number or an on/off value no longer counts as true while the device says it has no value, so an automation that ran for that no longer does. The trigger "becomes different from" is unchanged. It does not count as false either: the same value coming back does not start the automation again.
- "Else" no longer runs when a number or an on/off value of the condition is empty: neither side runs, and the run says why.
- A loop ends, and its run says why, when a number or an on/off value of its condition is empty; it used to go on.
- "Any of" is true as soon as one part that can be read is true, and "all of" is false as soon as one is false, whatever the order of the parts; one that could not be read could stop the whole rule.
- The condition of a dashboard widget follows the same rules: the widget is hidden when what can be read already says no, and still shown when nobody can say. A condition that needs a number the device has no value for hides it, unless it says NOT or "is different from".
- A "for 10 minutes" in a condition no longer counts the time in which the value could not be read: it goes on from where it was when the value is back. A value the device says it does not have starts the time again, except for "is different from", which waits.
- The hub has one place to read what add-ons know beyond the devices, with the access checks in it. No add-on offers anything there yet, so nothing changes on screen
- An addon route can act for the person who called it, with that person's own permissions, while the request lasts
- The calendars can be read with the list of the accounts that did not answer
- Reading many calendars for a question about the home ends in time, and the calendars that were not read are named
- A push to the app carries the question about a zone count when there is no picture to correct
- The hub reads the names of a dishwasher's programmes for the app's own device page.
- The app list says the SHA-256 and the size of every file of an installed app, read by the hub from the file it serves, so it stays right after an add-on is replaced under the same version.
- The app list also says the SHA-256 and the size of the files of an app's beta build, when it declares one.
- A phone whose owner chose not to send its position says so on its page, instead of asking to change the phone settings.
- The weather forecast and the calendars are offered as services, so that widgets and rules can read them.
- A condition on a service value is checked when it is saved, read again when the service says it may differ, and never lets anything act while the value is not known
- A service value kept for one person, such as in their notification rule, is read with what that person may see
- Before an item of a service is removed, Dominevo can tell which automations, schedules, actions and notification rules read it, and says so when some of them could not be checked
- A slow service no longer delays the points of a scheduler that do not name it
- A weather forecast read for a place is never shown as older than the place itself
- Who is asking is stated by the signed-in session
- The interactions of a device show a command sent by an add-on as failed when it failed
- After a start of the hub, the links between two devices are launched before every other automation, up to eight at a time; the hub first applies template changes that came with an update, waiting at most 20 seconds
- The app list includes apps that only have a beta, and one incomplete app no longer makes the whole list fail.
- The log names an app that arrives without its navigation list.
- A notifier group skips a member whose person stopped the camera; a fallback fires only for the members who did not stop it
- A lock with a linked door contact also serves what its own bolt reports while the door is open
- A value whose change time is unknown is no longer dated 1970 in the device history and on the home page
- Every automation, link and script is compiled again once at the first start of this version; one that does not compile keeps running its last good build
- An automation with a "Run code" step that can no longer be written again is left as it is, with the reason, when a device is deleted or its template changes
- The device picker finds a device by what its kind is called ("contatto porta ingresso"), in any word order and with a typing mistake
- The hub keeps the pause of a link that was switching back and forth, so a restart does not lose what the link still has to do
- A timed "Turn on" from a link, an automation, an action or a schedule keeps its switch-off time across a restart, and never switches off a device a person turned on; stored "Run for" actions are converted at the first start.
- An action whose steps can no longer be read stays in the list and says why, and a light held until an area is empty is no longer turned off by a timer started before.
- A timer that has just run out, or was not read back yet after a start, is taken over by an area hold too
- The app's push says what the opened notification shows first; a group hands it to its app members only
- The app's push says what the opened notification shows first; a group hands it to its app members only and logs why a member goes without
- A model that is too large to be sent to a node is refused in the language of the reader
- The day and night setting accepts only a light level; when only the sensor changes, the phase in force is kept until the new reading changes it
- The day and night setting is listed among what uses a device
- Calendar reminders and digests say a near day in words, with the date in brackets: "Tomorrow (Wed, Dec 30), 09:00", "In 2 days (Thu, Dec 31)"
- A setting made for another form of a device stops holding the device up as soon as it is removed from it, also when the child it belongs to is gone
- A device whose last change was not taken can still change form while it gives back what had moved, and says what it waits for
- A confirmed change of form is asked again when an addon could not be read since the preview; the preview no longer lists settings the device does not have
- The preview of a change of form says that an automation saved by an earlier version of the editor only has to be opened and saved again, and that doing so drops an edit made in its code.
- A snapshot says when it was taken, and a caller can ask for a recent one without waking a sleeping camera
- Counting the stored device history no longer holds the database for seconds after a restart
- A file that is still being made can be named by its id before it exists: whoever may read it is told when to expect it, and is told when it will not come
- A phone's notification no longer waits for a GIF still being made when its app can do without it; every other destination still gets one message with the GIF.
- To fill or give up the id of a file still being made, the call must name the owner that reserved it, and the same device
- A phone can follow the hub for live video (automatic), and the doorbell ring tells the app which live protocol the hub suggests.
- Doorbell calls: a phone that is not back no longer blocks changing how a person is called, and an access check that never answers no longer holds back the next ones
- The hub remembers the key of each app author: the first proven key, a key reached by signed handovers, or one an administrator accepts; every step is an audit row
- A handover in a beta build moves an author's key only when no other build of the package is signed with the accepted one; one key waits per package
- Devices used by dashboard quick chips are shared, checked and removed like the devices of widgets.
- Removing a device, or duplicating a dashboard without seeing it, takes it out of the second value of a tile; sharing opens it to view only (planning#1696).

### Removed

- Device history no longer special-cases the retired Hub device type
- Drop the legacy integration settings table once every owning addon's copy migration is applied
- The settings addon-call no longer carries getIntegrationFormSchema
- Removed every hub data migration and the migration-only helpers; the engine stays, and old ledger rows for removed migrations are inert
- The notification bucket (its capability, rule targets, image store and external posts) is removed: post to a notifier group instead. A one-shot purge deletes the old bucket records and the bucket-assets directory at the next start, and the phone's test push names a group
- Temperature and humidity helpers created as plain numbers are converted in place after start; a helper something else refers to is left as it is and named in the log. The chart of a converted helper starts again. An edit that would change the kind of reading of a helper in use is refused, naming what uses it
- The value picker reports the unit kind of a numeric sensor and no longer lists a sensor's last-read time as a value

### Fixed

- A disabled switch or light group no longer logs a 'not resolved' warning for every member on every apply; an enabled group logs a member problem once per change
- Releasing a device from an integration now removes its child devices too; before, the parents went and their children stayed behind pointing at a deleted device.
- Addon runners no longer load the full schema bundle for the debug watch
- The network scan now finds mDNS devices on another VLAN: it joins the mDNS group on each link and asks as multicast, so an answer reflected by the router is heard.
- A call from an addon to a system-only method of a device capability (such as the snapshot state read) now reaches the capability's own wrapper instead of the camera's driver
- Restoring a device no longer reports that a control is already registered when a second reconcile starts before the first has finished.
- Notification text times no longer fail under a container with an empty TZ; they fall back to UTC
- Fix: a grouped addon's migrations (Home Assistant export) are no longer refused when they read the legacy rows of their sibling provider; the integrations runner starts again
- Selecting a remote source that is an infrared code sends it through its transmitter once and remembers it as the current source.
- Renaming a composed device keeps the new name after a restart, whether the rename was made on the device page or in the composition editor.
- The hub id is stored under tls next to the mesh CA, so a system backup keeps it; a file still at the data root is copied there once
- Device manager stores a container's declared primary-child preference (setPrimaryChildPreference) and applies it when a room suggests a camera's linked devices
- A device's bindings no longer list system-wide capabilities (broker, adoption, auth…) as if the device had them
- Adopting a device that was just removed is no longer refused for the next five minutes
- A drained storage location that holds only empty folders can be deleted
- A device's metadata read now includes the identifiers its provider declared (MAC, serial, IP…)
- A batching integration keeps one state-refresh schedule for all its devices; reads of one device are serialized, and a command waits at most 5 s for a read in flight (D1062).
- An addon that shares a process with others (waste collections, Home Assistant export, Google export) can again adopt its own integration instance rows; its migration no longer fails and leaves the addon stopped
- A notifier group test is never skipped as already delivered, and the test panel lists every member's outcome (sent, skipped with the reason, failed with the error)
- Wireable fields of a device carry its declared fault codes and event vocabulary as enumValues
- A group notification reaches every member at once: one slow Echo no longer delays the others, and a retry never re-announces a member.
- IR library: one unreadable file no longer fails the whole coverage check; it is reported as covering nothing and logged with its file id.
- Walkie-talkie: a slow wake no longer ends the session, a removed device ends its sessions, one floor per speaker and one sender socket per session, and the relay walkie budget is reported as its own skip reason
- A phone's or watch's own device credential can use the walkie-talkie and answer or decline a ring, for its own device only; naming another device is refused as not-this-device.
- Personal devices start again after the walkie update: the retired push-to-talk token stays declared as a secret.
- Removing a device now also drops it from every device's linked-devices list (picks, tracked, shown and hidden), so cameras no longer keep a dead link.
- A device is no longer built from a stored-metadata or config read that failed: it waits for a retry instead of appearing as a generic device with its name reset or its config overwritten
- A boot restore reads each device's config on its own, re-reads only the ones that failed, and retries a device list that did not answer
- An upload an addon page refuses before it has received it all (too large, not allowed) now gets that answer whatever its size or speed, instead of a broken connection, and no longer makes the next request fail; a refused upload that never ends is cut after 10 s of silence, 2 minutes or 256 MB
- A phone's position trail is no longer lost when the device history cannot take it at that moment: the hub asks the phone to send it again, for up to three minutes, then moves the live position anyway, also when the phone sends nothing more, and logs that the trail is losing points; the phone's page says whether it may report its position in the background
- A device that passes to another user no longer shows the new owner where it was before: its stays, its movement, its position history and the history of the places it was in start at the change for everyone but administrators, and the position a phone shows now is emptied until it reports for its new owner. Changes of owner made before this version have no date, so nothing is hidden for them
- Two records of one phone are merged only when they belong to the same user now, and a merge interrupted by a restart no longer lists the same stay twice
- Removing a phone deletes its saved stays also when its push registration cannot be revoked at that moment
- A reminder or a calendar digest for a destination whose add-on is installed but not running waits for it instead of being lost: a reminder until it is 15 minutes late, a digest until the next one is due or for 36 hours. The other destinations get theirs at once, and the log names who missed it and why
- A destination is no longer called gone while the add-on it belongs to is installed but not running
- A person who is no longer an administrator can change, mute and switch off a rule that names another person's destination; only a destination that is added is checked
- A form for a notification rule keeps offering the destinations that can be read while an add-on that holds others is switched off or broken; one that cannot be checked says so, it is not called not allowed
- A file an addon stops sending half-way now ends as a cut download; before, the browser waited for ever
- A media renderer that comes back on another port, or shares its host with another one, is noticed at once by passive discovery; a scan for several UPnP device versions takes no longer than one
- A saved Terminal keeps only what you typed and the node fills in the rest at start; an old saved path to a missing colour-repair folder is ignored with a warning, so Glances on macOS is readable again.
- A widget declaration that cannot be read is left out and logged, instead of making the list of every addon's widgets fail
- A call that names one provider of a collection capability is answered by that provider, also when the capability returns no list
- In a group, the app no longer repeats as text the debug data it already draws
- The stale data list no longer offers the hub's own records, or settings that may still be in use, for removal.
- Each node now reports how full its disk is.
- An automation saved, switched off or deleted in the moment its status was being written no longer goes back to what it was before
- An automation saved while the hub regenerates it from its template keeps what was saved
- An automation whose "Run code" step may stop working when its code is written again is left as it is at the start, when its template changes and when a device is replaced or removed, and the log says why; one already on the new code is updated like any other
- A disk that fills up or a file that cannot be written during a download ends the download with its reason instead of stopping the process
- A change of form cut short by a restart finishes by itself, and a fold that fails gives back the references it had moved
- A change of form keeps trying for about a day to give back what an addon refuses, instead of giving up at once; what stays is shown and given back when the same form is picked again
- Picking the container after a fold that stopped halfway gives back what had already moved
- The preview of a change from one form to another describes the device after it has gone back, and says what each thing left behind may do
- Settings made for one form of a device never apply to the next: while they cannot be given back, the next form is not taken and the device says why
- What a change of form left on a device stays listed also when the child it belongs to is gone
- A form that was not taken gives back what it had moved for about a day and then lists what stayed, instead of asking for ever; a waiting change of form says what it waits for
- An addon that cannot say what names a device no longer blocks a change of form it has nothing to do with; the preview names it
- Storage: a query whose answer was cut at the row bound is logged once per collection and asked limit, with the limit asked and the rows given, instead of on every call
- Device history: a read that asks for more points than one query answers is read whole, in pages, so the load chart of a long window is no longer cut to its newest points without saying so
- The scan of the installed add-ons at the start of a hub lets the main process answer between two add-ons (it was one stop of about 3 s)
- A slow statement line says whether a WAL checkpoint was running meanwhile

## [1.2.537] - 2026-11-01

### Changed

- The migration engine runs addon-owned catalogues and applies plan edits inside the per-migration transaction
- The hub's extra browser origins are now the Allowed browser origins setting under System > Settings > Authentication, applied on the next request without a restart; server.corsOrigins in config.yaml and DOMINEVO_CORS_ORIGINS are no longer read and are named in the boot log
- Login sessions record the new cli-approval sign-in method.

## [1.2.536] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.535] - 2026-10-31

### Changed

- Hub databases now migrate at boot under one ledger, with a safety snapshot before the first change, a rollback on failure and an Alert Center card with a Retry button

## [1.2.534] - 2026-10-31

### Added

- A device can be powered by a smart switch linked in Customize, with manual power on, power off and force restart (switch off, wait, switch on).

## [1.2.533] - 2026-10-31

### Changed

- An integration instance can have its own settings form: a Reolink NVR / Home Hub shows its connection only, the default integration keeps the full form

## [1.2.532] - 2026-10-31

### Changed

- Network discovery no longer offers a device that already has its own integration
- A lock linked to a door contact refuses lock() while the door is open, naming the sensor; the device-call redirect now composes the remote and the lock gate.

## [1.2.531] - 2026-10-31

### Changed

- Schedulers run in the hub: one timer for every point, holds that keep a device state true until the next point, priorities between schedulers, and every outcome on the runs ledger

## [1.2.530] - 2026-10-31

### Changed

- Actions resolve a device-domain target when a step runs, and stored actions are rewritten to the target shape once at start

## [1.2.529] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.528] - 2026-10-31

### Changed

- The addon convergence dry-run switch is readable on a hub with an isolated settings engine.

## [1.2.527] - 2026-10-31

### Changed

- Cluster node history keeps per-node package tombstones so a removed addon stays off that node

## [1.2.526] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.525] - 2026-10-30

### Added

- One network scan for all providers: the local-network engine runs every provider's discovery once, and extra subnets can be saved to scan other VLANs

### Changed

- Network scan resends the multicast query three times over about 4.5 s and logs hits per subnet, so Wi-Fi boards that miss one query are found
- Hub: a stale-data audit finds record kinds and settings keys an addon no longer declares, read-only, with an operator-triggered cleanup

## [1.2.524] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.523] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.522] - 2026-10-29

### Changed

- The remote template editor's component palette is served by core-blocks through the new remote-layout-components capability

## [1.2.521] - 2026-10-29

### Changed

- Saving an internal Action converts a quantity argument entered in another unit (0.1 kg for a feed in grams) and reports a bare number as a warning

## [1.2.520] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.519] - 2026-10-29

### Changed

- Memory reclaim judges anonymous resident memory on Linux, and telemetry nobody listens to (including broker messages) no longer reaches a child process

## [1.2.518] - 2026-10-29

### Added

- macOS nodes report memory the way Activity Monitor does (app + wired + compressed) instead of total minus free pages
- A built composed device serves its methods by forwarding them to a source device, and a consumable item can reset through a forwarded button
- The pet-fountain capability reaches the kernel through the generated types
- Linux memory comes from MemAvailable; a failed memory read is reported as unknown instead of a made-up percentage

### Changed

- Memory reclaim now judges the stranded memory by anonymous resident pages on Linux, so file-backed SQLite mappings no longer trigger useless reclaim passes
- Heap-watch exports the agent-main label used by the agent root heartbeat
- A forked addon runner no longer sends high-frequency telemetry (pipeline traces, metrics snapshots) to the hub when nothing there listens, cutting event traffic
- The hub and agent boot line says who chose the heap ceiling (override, legacy env, computed or V8 default)
- The broker state mirror (broker.message) is no longer kept in the recent-events ring, so it stops evicting other events; live subscribers are unaffected

## [1.2.517] - 2026-10-29

### Added

- The Actions list answers at once when no addon provides actions, instead of waiting about 30 seconds.

### Changed

- deviceManager.updateConfig now refuses a key the device config does not own instead of answering success without writing
- Forgetting a cluster node records a durable tombstone so node-scoped data is cleaned up even if an owner was down
- A revoked mesh peer is refused and logged once per window, and the hub answers a signed membership query so a forgotten agent can reset itself.

## [1.2.516] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.515] - 2026-10-29

### Changed

- SmartIR code import, remote command engine and an assumed-state media player for infrared appliances
- Remote and templates are served by core-blocks; a device-call redirect gives a bound remote command precedence over the native media-player cap for every caller

## [1.2.514] - 2026-10-28

### Changed

- An agent tells its display name in its mDNS record and pairing hello

## [1.2.513] - 2026-10-28

### Changed

- The agent pairing status tells the local view whether a pairing lockout is in force

## [1.2.512] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.511] - 2026-10-28

### Fixed

- Pairing: the agent reveals its own code only after local confirmation; the confirm answer carries it

## [1.2.510] - 2026-10-28

### Changed

- A pet feeder shows whether it runs on mains or on its battery
- Added the ir-transmitter capability and its error texts.

## [1.2.509] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.508] - 2026-10-28

### Changed

- The hub's registration ack now carries the hub's server version so agents can align to it.

## [1.2.507] - 2026-10-28

### Fixed

- An agent advertises itself on the network again, so the hub lists a new agent for pairing without typing its address

## [1.2.506] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.505] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [1.2.504] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.503] - 2026-10-28

### Changed

- A Hugging Face outage seen by model downloads now raises a critical alert on the hub and resolves it on the next successful download

## [1.2.502] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.501] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.500] - 2026-10-27

### Fixed

- Creating, editing and running an Action no longer fails with an internal error

## [1.2.499] - 2026-10-27

### Added

- Core blocks serve Actions: camera-linked permissions, run traces and automation cooldown now live in the hub runs ledger

### Fixed

- Creating, editing and running an Action no longer fails with an internal error

## [1.2.498] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.497] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

## [1.2.496] - 2026-10-27

### Added

- Dominevo System: Core addon for Dominevo — builtins, pipeline, process management, auth, logging, events.
- Provides the addons Filesystem Storage, SQLite Settings, Winston Logging, Console Logging, Loki Logging, Hub Log Forwarder, Backup Orchestrator, Storage Orchestrator, Keychain, Record Entries, Native Metrics, Device History, Snapshot, PTZ Autotrack (emulated), Alert Center, Liveness Monitor, System Config, Calendars, Addon Pages Aggregator, Addon Widgets Aggregator, Device Manager, Local Auth, Platform Probe (Native), Local Network, Remote Access Orchestrator, Core Blocks, Composer, Camera Grids.
