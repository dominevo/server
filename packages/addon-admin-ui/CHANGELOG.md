# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.245] - 2027-01-02

### Added

- "Turn off" on a link or an automation step offers "When motion ends" (or "When it closes again") when a two-state source starts it; new motion links start with it

### Changed

- Dashboards: a consumable marked as replaced goes back to its value after three minutes without a new level from the device, says the replacement was not confirmed and can be marked again; marks are kept per hub
- Dashboards: the tile of everything to fix keeps the count it knows, marked with a plus, when one family was not read; the system tile offers no Look tab on the web; in a 2x2 system tile node names are whole and the free space is a figure without a bar

## [0.1.244] - 2027-01-02

### Changed

- Dashboards app on a phone: Add opens again. Making the id of a new tile asked the engine for something only a browser has, so the page closed with "could not open" as soon as Add was pressed

## [0.1.243] - 2027-01-02

### Changed

- Dashboards app, arranging in a browser: letting go of a tile's corner with the mouse no longer lets the chosen tile go
- Dashboards: a tile of what needs a hand (low batteries, consumables, devices offline, or all together) at every size, with the whole list behind its title; an administrator marks a consumable as replaced from it
- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space
- Dashboards on the web: an administrator marks a consumable as replaced from the tile of what needs a hand or from its list; the row says sent until the device reports its new level
- Dashboards: a System tile for administrators, on the phone and on the web - the summary of the system, the nodes of the cluster with their processor and memory, the recordings of each camera with what is left on the disk, or the storage. What was not read is a dash, never a zero; a person who is no administrator reads that the tile is not for them.
- Dashboards: a tile that could not be read says since when, in the person's own clock, where the last good read is known; a small tile says only that it was not read.
- Dashboards: the tiles To fix and System are offered in the Add sheet of the phone (System to administrators only) drawn from an invented house, and both are set on the phone and on the web: what to show, under what a battery is low, which view of the system

## [0.1.242] - 2027-01-01

### Added

- The dashboards app: Back while a dashboard is arranged no longer leaves the app with the changes lost; it closes what is open, else asks as Discard does.
- The sign-in result page can ask to confirm which Dominevo account a sign-in is linked to, and links only on that confirmation
- Saving a person's role keeps the limit to the apps picked for them
- The dashboards app on the phone arranges a dashboard: move and resize its tiles, remove one, then Done saves or Discard gives up; it says when someone else saved meanwhile. Needs a viewer with host API 40; an older one stays read-only.
- The dashboards app draws the simple tile for a player in the remote style whose remote has no key for that size, where it drew a large empty tile.
- The dashboards app on the phone changes the style and the name of a tile while arranging; renaming the device itself is a separate, explicit choice for administrators
- Dashboards app: the bar of the tile chosen while arranging is one soft panel, each entry an icon over its word
- Dashboards app: the style of a tile is chosen among all its styles drawn side by side with your own device; a tap on one chooses it
- Dashboards app: the name of a tile is changed where it is, on the page, with the hub's own name under it and Change everywhere below
- Dashboards app: the bar of the chosen tile is the viewer's own selection bar, so it sits right above the bottom bar and keeps its room under the page
- Dashboards app: naming a tile shows its icon and its section, has no buttons of its own (Done keeps the typed name, Discard drops only it), and offers Rename the device only with Change everywhere on
- Dashboards app: a device renamed while the person already left the name field still takes the tile's own name off, so the new device name shows
- Dashboards app: a tile higher than what it draws fills its cell, a tile in the Complete style draws the whole card of its device, and the style sheet shows every style at once without scrolling
- Dashboards app: while arranging, a tap beside the tiles lets the chosen one go, and the pages of the dashboard can be switched without losing what was arranged
- Dashboards app: When sets whether a tile is shown always, by day or at night, with the same condition the web page uses; a condition made on the web page is said to be there and kept as it is
- Dashboards app: a dashboard is edited on the phone - tiles are moved and resized, given a style, a name and a time to show, and added from the room, the whole house or the widgets with Add; nothing is saved before Done, and Discard drops it
- Users: a person limited to the apps granted by name is shown as such, their untouched permissions read off, and they can be saved with no device

## [0.1.241] - 2027-01-01

### Changed

- The settings pages leave out what an addon declares for a person: those settings are shown in the addon's app.

## [0.1.239] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.238] - 2027-01-01

### Changed

- Dashboards app: the sheet of a group lists the devices in it, each with its own switch and a way into its own sheet
- Dashboards app: the lights of a room in the control style are one power button and one brightness for all of them, with the list of the lights one press away
- Dashboards app: the battery widget is drawn in the app, with a low level marked and an unread one said as unread
- Dashboards app: the battery tile fills as far as the battery is full and says when it is charging or full; a low-or-normal battery is a word, not a number
- Dashboards app: the energy widget is drawn - a circle for each part of the system with what goes through it, or what the house takes in a small tile
- The dashboards app draws the people widget: an initial and a place for each person
- The dashboards app draws the automatic lists: what a rule finds, row by row, with each row's command
- The dashboards app draws the computed values: the number, its unit, and what it is made of or what is missing
- The dashboards app draws the device card: the state with its main button, and the readings of the device
- In the dashboards app a small energy tile whose read failed reads again at a press

### Fixed

- The page of a temperature or humidity statistic helper shows its reading

## [0.1.237] - 2027-01-01

### Changed

- On the phone, a one-cell tile shows its state and a number on one line, from its own reading or from a second device (planning#1696).
- On the phone, a dashboard page shows its quick chips: one line of devices, batteries and people at home, pressed with the same questions as tiles (planning#1697).
- The dashboards app on the phone downloads about a fifth less.
- On the phone, a dashboard page draws its chosen background, one of six quiet tints in dark and light.
- Phone dashboards: a media player with a remote can take the remote style, with power, volume, channel and arrow keys on the tile by its size; a tap opens the whole remote, and a one-word name shrinks a little before it is cut
- Web dashboards draw a page's quick chips, its background and a tile's second value.
- Web dashboards draw a media player in the remote style: the keys of its remote that fit the tile, held keys included.
- Dashboard editor: quick chips are added, arranged and set on top of a page; a page chooses a background; a device tile takes a second value; a media player with a remote is offered the Remote style.
- Dashboards: a new quick chip runs a light or a scene and opens a lock, an alarm, a garage, a gate or a door unless you choose; a chip sends one command at a time; a held remote key ends when the window or the tab goes; a player that is off or not answering keeps only its power key

## [0.1.236] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.235] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.234] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.233] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.232] - 2027-01-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.231] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.230] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.229] - 2026-12-31

### Changed

- "Run now" on an automation that is not running yet also says why.
- The Detection page has an Unconfirmed view: what the confirmation filter discarded per camera, a labelling queue with pictures, and a proposed confirmation bar that changes only when you press Apply

## [0.1.228] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.227] - 2026-12-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.226] - 2026-12-31

### Changed

- Dashboards on the phone: a room is drawn as a card with how warm and damp it is, how many lights are on, one button for all its lights and one for its blinds; a lock's history in the sheet is titled Latest openings again
- Dashboards on the phone: a page says on top, in a sentence, what is closed or open, the alarm, how many lights are on and, on a page of one place, how warm and damp it is
- Dashboards on the phone: the latest events of some cameras are drawn as pictures with their time, a tap on one opens that camera, and a door or window left open takes the warning colour of an unlocked lock; the date and time, a note, the agenda and the weather (in your own temperature scale) are drawn there too
- Phone dashboards: room cards and the top sentence write numbers in the viewer's language, the lights count is readable in the light theme, and a lock's history counts openings
- On the phone, a blind, a light and a fan set to the control style show their buttons and their bar on the tile.
- Phone dashboards: a level just under full no longer looks cut, long names take two lines, and an event button no longer reads Listening
- Phone dashboards: a thermostat, a lock, a device with buttons, a player and an alarm have their commands on the tile in the control style
- Phone dashboards: a one-row alarm always says its name and state, and old values, missing devices, partial agendas and an unknown temperature unit are no longer shown as certain

## [0.1.225] - 2026-12-31

### Changed

- Dashboards on the phone: a long press on a tile opens a sheet with the device's controls (brightness, choices, switches, buttons), and the remote of a TV that has one; a tile of four by four of such a TV carries the remote on the page.
- Dashboards on the phone: a long press also opens the sheet from a blind, a lamp of a room, an alarm and a camera; the sheet asks its questions inside itself, also one about another device, under that device's name; the sheet of a device that holds others (an appliance) lists them with their own switch or level, and opens one in the same sheet with a way back; a camera opens the app's own camera page from its sheet, and from a tap on its tile where that tap plays nothing
- The phone's device sheet writes numbers as your language does, draws a lamp's colours as dots and has a visible handle.
- The phone's device sheet of an alarm chooses its mode, asks before it, and takes the panel's code on a keypad of its own (needs a viewer with host API 37); a panel that cannot say whether it takes a code can also be asked without one. The typed digits are cleared when the app switcher covers the app, and nothing is sent if the panel changed since the keypad opened.
- The phone's device sheet ends with "Chart and details": the last day or week of a reading the hub keeps of the device, with its lowest and highest and the value where you touch, and for a lock its last openings. The line of the reading has the colour it has on the tile, and with the hub away the sheet says so instead of reading for ever.

## [0.1.224] - 2026-12-31

### Changed

- The device Tracks tab loads much less data: a track's points are read when its row is opened.

## [0.1.223] - 2026-12-31

### Changed

- Administrators get a second, beta Dashboard app drawn by the phone itself: it shows your dashboards with live tiles; weather, calendar and other widgets without a tile open on the web page (needs a viewer with host API 37).
- The dashboards app on the phone (beta) now sends commands: lights, switches, scenes, sliders, thermostat steps, player buttons; locks, doors, garages and alarms ask first, and a command that did not run or may not have is said so.
- Phone dashboards: a command and what came of it survive a change of page, failures stay pinned on screen, a double tap cannot confirm a lock, and values from before the app was away are shown as old

## [0.1.222] - 2026-12-30

### Changed

- Dashboards look and behave as before; preparation for showing them natively in the phone app.

## [0.1.221] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.220] - 2026-12-30

### Changed

- An image field says why an image was not saved when the time to send it had passed.

## [0.1.219] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.218] - 2026-12-30

### Added

- The preview of a change of form lists what belongs to the part and does not move, such as dashboards, a person's access and tags

## [0.1.217] - 2026-12-30

### Changed

- Dashboards: a widget of a device made of several parts has the name of the device, not of its main part, also on dashboards you already have; and choosing such a device puts its main part on the page.

## [0.1.216] - 2026-12-30

### Changed

- Customize of a device made of separate parts has a Form card: pick which part the device is, or keep the parts separate, and see what moves, what stays and what is lost before confirming; it also shows a change that still waits and what was left behind
- The Form card says why a change is refused or waits in the language of the page, with the names of the addons

### Fixed

- The Form card checks with the hub before it gives things back, so a device that changed elsewhere is never converted without a preview; what the hub waits for appears after a refused change too, and things left while the choice is automatic can be given back

## [0.1.215] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.214] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.213] - 2026-12-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.212] - 2026-12-30

### Changed

- Dashboards: the code of an alarm and the keys of a TV remote are in the sheet of the device, and nothing on a dashboard leads to the administration pages any more

### Fixed

- Dashboards: a section made from a room puts the main child of a container on the page, the operator's own choice first, instead of the container

## [0.1.211] - 2026-12-29

### Changed

- The "Opens on" row reads the shared answer of which choices are possible
- Storage: the AI models folder of each node has its row, with what the models hold, the free space and how much to keep free; below that the row says that new models are not downloaded
- Storage: the AI models row of a removed node can be deleted

## [0.1.210] - 2026-12-29

### Changed

- Of a weather station, the day and night setting offers only the light level
- The day and night setting can take its light level from a weather station
- AI > Providers: allow or stop personal AI accounts, and see who linked which provider; no key is shown
- The audit of the secrets shows a refused reveal
- AI > Providers > Personal accounts: says when the AI addon must be updated, and a failed read can be tried again
- The rule editor asks which camera leads for each device seen by several cameras, and warns when the chosen one is no longer linked. Linked cameras can follow the hub, whose choice is now in Notifications > Settings together with the live views.

## [0.1.209] - 2026-12-29

### Changed

- AI: the test of a model that is still being downloaded to its node says so, with how far it is
- AI: a node that runs an earlier version says that it needs an update
- Dashboards: the "Complete" style puts the controls of a device and its last 24 hours in a widget (for administrators), or its whole card where that has more commands (a workload, a gateway, a notifier, a pet feeder or fountain, a thermostat between two temperatures), and the catalogue has one "Device" entry in place of the separate chart, reading, battery, player and card ones; widgets already placed stay as they are
- Dashboards: the chart of a device can be of any of its readings (humidity, the battery of a lock or a contact), and a contact, a lock or a camera can have one too

### Fixed

- AI: a node that does not answer is said to be not reachable instead of showing no models

## [0.1.208] - 2026-12-29

### Changed

- Notification rules and timelapses have an "Opens on" row: the first attachment, the live camera, the clip or GIF, or the debug tools. A destination can choose its own, and a choice that cannot work says why.

## [0.1.207] - 2026-12-29

### Changed

- "Turn on" has one "Turn off" row: never, after a time, or when the area is empty. "Run for minutes" and "Run for seconds" are gone from the menus of links, automations, templates and remote buttons.
- The header of a step says when a "Turn on" goes off again, and a notification button no longer offers a time it cannot keep.
- The rule editor shows which commands a rule speaks about, and saving a rule no longer drops its command or addon event filters
- Saving a notification rule keeps "only known faces" and "any readable plate"; before, the rule was silently widened to everybody and every vehicle
- Saving or duplicating a rule keeps what its notifications open on, for the rule and for each destination

## [0.1.206] - 2026-12-29

### Changed

- Customize: a link can start from any device with a two-state reading (a door opens or closes, smoke, a leak, a plug turning on or off), and the row says which state starts it
- Customize: a link that would make devices switch each other for ever is refused, and the message names them
- A link that starts from a camera can be limited to areas drawn on that camera, and can switch off a while after the area is empty
- Customize: a link that may close a circle is not saved until the other links are read, and changing the source device asks again which state starts it
- Customize: when the other links could not be read, the link dialog has a Try again button that keeps what was picked
- Dashboards: a thermostat, a sensor and a battery can be drawn in the Chart style (the value with the line of its last 24 hours, or a bar of the battery), from two cells in one row up; the line, like the chart of the catalogue, is offered to whoever may view the device
- Dashboards: a camera and a player can be drawn in the Image style (the picture of the camera, or the cover of what is playing with its controls); adding a camera as a device starts from its picture
- Dashboards: changing the style of a camera in its settings now turns its picture into a plain tile and back; in the Simple style a camera shows whether it is online, a sensor names its reading and a player says "Playing"
- Dashboards: the energy and the weather widgets have the Simple and Chart styles, from one cell up, and the weather always names its source
- Dashboards: a room and the lights of a room have the Simple and Control styles; the lights go from one cell, where a tap turns them all on or off and a long press opens them one by one
- Dashboards: a scene or a script keeps its icon, name and state while it runs, when its state is unknown and for who may only look; it was an empty cell
- Dashboards: a cover in two by two cells has Stop while it moves
- Dashboards: a player that plays is "In riproduzione" in Italian, the lights of a room say how many are on in the same words at every size, and a state nobody knows is no longer cut in a small chart
- Dashboards: the numbers of a chart have the decimal comma in Italian, also at the point under the pointer
- Dashboards: a widget added from the catalogue has a style from the start, and a camera of "Create from a room" its picture

## [0.1.205] - 2026-12-28

### Changed

- System → AI → Profiles is one list of models with filters by function; Automatic orders the models that answer in Chat, and an online model is in only if you add it. A daily limit for online models can be set and is off by default.
- System → AI → Test runs one fixed test per function of a model and turns on the functions that passed; it replaces the test chat. A model can be added by hand, and an online account shows its quota, its free quota and until when it rests.
- The AI page tells whether a model is online from the model itself: one that a server at home forwards online is shown as online, with its address, before it can enter Automatic
- Gone from System → AI → Test: free test prompts, pictures from the cameras in a test, and opening saved test chats again
- A model added to Automatic no longer gets Home and Changes by itself: switch them on in the model
- The window of an AI model shows the node it runs on and what its set-up lacks, checks the connection, and restarts what serves a model at home
- The connection check asks before it calls an online model; Automatic says when home data goes online too, and a provider says when its models can cost money
- The search of actions, providers, group members and catalogues forgives a typing mistake, and a list of group members that is cut says how many more there are
- The search of actions, providers, group members and catalogues forgives one typing mistake in a word of five letters or more and two from eight, and a list of group members that is cut says how many more there are

### Fixed

- "Eject to code" on an automation gives a script that runs; its recipe stays in the code as plain data
- The automation editor warns, beside Save, when a "Run code" step seems to use a name it can no longer reach, with the step and the name; Save and Eject stay available
- When the code of an automation cannot be generated, the editor says why beside the disabled Save, not only in the closed code panel
- Renaming an automation whose code cannot be written again says so, and keeps the code it had
- An automation ejected to code with an earlier version does not start (its error is "AUTOMATION_RECIPE is not defined"), because its rule was removed from the code. It cannot be ejected again: make the automation again in the editor, or restore it from a backup made before the eject, and then eject it
- The form of an automation made from a template warns too, when it is saved or converted to a free automation, that a "Run code" step seems to use a name it can no longer reach
- The message of a rename that keeps the old code says that the automation will not follow a replaced or removed device until its step is corrected

## [0.1.204] - 2026-12-28

### Changed

- The model for apps is the first of the Automatic list; the switch for pictures left the model editor, since abilities are tested
- Dashboards: a widget with a display style is resized only to the sizes that style has, shown while a corner is held; Shift with an arrow key goes to the next one
- Dashboards: a device widget can be drawn in the Simple style (name and state) or the Control style (its commands on the tile), each in several sizes down to one cell; widgets without a style look as before
- Dashboards: adding a device opens one dialog with its style and the widget as it will look; the settings show the same preview, and the size of a widget with a style is changed only on the page
- Dashboards: an alarm asks before it is armed and a lock before it is locked on every widget, also the ones already placed
- Dashboards: a room added as a section draws its devices in the Control style; holding a widget always opens the device's card and never acts

## [0.1.203] - 2026-12-28

### Added

- The notification history says when a notification was not sent because its recipient stopped that camera, and which members of a notifier group were left out for it

### Changed

- The rule editor offers no snooze on a rule that sets off the alarm through a condition on an armed state

## [0.1.202] - 2026-12-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.201] - 2026-12-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.200] - 2026-12-28

### Changed

- The condition of an automation or a script can be a value of a service, such as the chance of rain: choose the service, the value and what to compare it with
- A notification rule can be limited to when a value of a service compares true, and says whether to notify when that value cannot be read
- The test of a notification rule shows how its condition on a service value reads now
- The condition on a service value is offered on a rule that speaks only on a schedule, and the preview of the summary shows how it reads now
- The conditions tab of a notification rule is named in the language of the page

## [0.1.199] - 2026-12-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.198] - 2026-12-28

### Changed

- An automation with a condition on a service value shows the condition in its row
- Notifications: the last run and the history of a rule only its owner can see say so
- Notifications: saving a rule keeps how its live view is carried, and the history of a rule says when it could not be read
- A lock notification rule can fire only when the lock opens, or only when it locks; one opening gives one notification
- The Access tab of a lock shows when and how each user last operated it, and asks who an unnamed user is.

### Fixed

- Dashboards: the food readings of a pet feeder are named in the language of the person

## [0.1.197] - 2026-12-27

### Changed

- Alarm page: the texts about locks say that only a lock that does not already read locked is locked

## [0.1.196] - 2026-12-27

### Changed

- Dashboards: a widget for the lights of a room, with how many are on, one button and one brightness for all of them; the room shows as loading until every light of it is read
- Dashboards: a widget for a room, with its temperature, what is open, and its lights, climate and covers
- Dashboards: a widget for the people at home, with who is out and since when; phones count as out only when your home is one of the places

## [0.1.195] - 2026-12-27

### Changed

- The page of a node says when a newer container image or app is released, and which one the node uses.
- Dashboards: a large reading shows the value of a sensor with its last 24 hours, the lowest and the highest; a battery widget shows how full a device is and whether it charges
- A dashboard can show the weather of a place: the sky now, when it will rain, and the next hours.
- A dashboard can show the energy of the house: solar, grid, heat pump, home and battery, with today's total.

## [0.1.194] - 2026-12-27

### Added

- The alarm page says what happens to the locks while armed, sets how often each lock is locked again, and shows a lock that did not lock

### Changed

- Dashboards: the detail of a camera shows its picture, for everyone the camera is shared with, and a press on it opens the live view
- Dashboards: a device can be one small cell, with its value or its name under the icon
- Dashboards: large controls for lights, covers, thermostats, fans, players, locks, vacuums and alarms; pick Large control in the catalogue, or make the widget of the device larger
- Dashboards: the chart of a reading works for people who are not administrators, who can also choose which reading it shows
- Dashboards: a large control keeps every button of the small one: the remote of a TV, the oscillation of a fan, and the power and modes of a thermostat
- Dashboards: a large alarm lights the mode the alarm is really in, also for vacation and custom bypass

### Fixed

- Notification rules can listen to a lock the alarm could not lock
- The alarm page shows the state of each lock, door, window and cover in your language
- Device history says when a person made a command through the assistant.

## [0.1.193] - 2026-12-27

### Changed

- Dashboards: a press on a device opens its detail for everyone, not only administrators: state, readings, the last 24 hours, and the controls that person may use
- The large device card on a dashboard shows the same detail to people who are not administrators, instead of not available
- New choice Keep in front (off, 1, 2 or 5 minutes) in the form of every notification rule.
- Dashboards are now an app of their own in the phone app and the web app, next to Admin, and have an entry in the admin menu
- Dashboards on a phone: back goes from the editor to the page before leaving, an empty page offers Edit, and a live view the phone does not start by itself has a play button
- When the hub cannot check a widget's condition, the editor says so and why
- Dashboards: a press on a device, also in an automatic list, opens its card, unless something else was chosen for the widget.
- The form of a notification rule shows the full explanation of its kind, when the addon gives one

### Fixed

- A person who is not an administrator stays signed in when the page is loaded again; before, they were sent back to the sign-in page

## [0.1.192] - 2026-12-27

### Fixed

- A node whose processor load is not known now shows that instead of 0%.

## [0.1.191] - 2026-12-27

### Changed

- The API explorer groups the questions about the home

## [0.1.190] - 2026-12-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.189] - 2026-12-27

### Changed

- The weather forecast methods have their place in the API explorer.
- The run of an automation shows "Not known" on a condition whose value could not be read, instead of "Failed".

## [0.1.188] - 2026-12-26

### Changed

- An unused switch card is gone; nothing changes on screen.

## [0.1.187] - 2026-12-26

### Changed

- On the dashboards a thermostat that waits keeps the colour of its mode as a ring instead of turning grey

## [0.1.186] - 2026-12-26

### Changed

- Energy summaries are listed, created and edited under Apps on the Rules page; their own section is gone. The tags and the settings per destination of an existing one are kept, but cannot be edited for now
- The editor of a rule from an app shows its send times, which were missing, and says what is wrong with them

## [0.1.185] - 2026-12-26

### Changed

- The lists of devices found on the network say when a device is already added by another integration or its integration is off, and dismissed devices can be seen and restored.

## [0.1.184] - 2026-12-26

### Changed

- System → AI shows a broken default model with the reason and what stops working, lists the defaults kept for one feature, and names the defaults a profile is used by before it is deleted
- System → AI says that the defaults are loading or could not be read instead of showing None, and warns again about a default whose last profile was deleted

## [0.1.183] - 2026-12-26

### Changed

- Rebuilt against updated dependencies.

## [0.1.182] - 2026-12-26

### Added

- The sign-in audit describes one-time sign-in codes and added passkeys in plain words, in English and Italian.

## [0.1.181] - 2026-12-26

### Changed

- On device pages and in lists every movement of a garage, a gate and a door asks first; Stop is immediate. On a dashboard tile a garage and a gate ask, a door does not
- A confirmation names the device and what it is about to do, for example Open Garage door?
- A history chart with too many points for its period says that only the most recent part is drawn
- The Alarm page says in your language why an arm armed nothing
- A dashboard tile says why an alarm was not armed: outside its schedule, changed in the meantime, or something open

## [0.1.180] - 2026-12-26

### Changed

- An arm dropped because the alarm changed meanwhile no longer reads as a refused Arm anyway (#1550)

## [0.1.179] - 2026-12-26

### Changed

- The API page lists the film conversion methods under Media

## [0.1.178] - 2026-12-25

### Changed

- Dashboards: a calculation says when one of its devices was removed, and lets you go on without it
- Preparation for the dashboards: they are not in the menu yet, and nothing changes for you until they are
- The row type of an automation condition stays on one line on a phone.
- Dashboards: new widgets for the date and time, a note and the agenda of the calendars
- Dashboards: a widget with the latest events of the cameras you choose
- Dashboards: the large card of a device as a widget, for administrators
- Dashboards: a list that fills itself with the devices that match a rule now, like the lights left on or the batteries running low
- Dashboards: one number out of several devices, such as a sum, a mean, a formula or how many are on, with colours by threshold
- Editing a dashboard: the place for a new section is no longer drawn over another section

## [0.1.177] - 2026-12-25

### Changed

- Conditions show the states of a device by their name in your language, for example a lock that is unlocked

## [0.1.176] - 2026-12-25

### Fixed

- Attach on a Terminal whose fields are empty starts the profile with its own arguments.

## [0.1.175] - 2026-12-25

### Added

- The API page lists the notification-audience capability with the notifications.

### Changed

- The group test panel says when a member was skipped because the person may not see the subject.

## [0.1.174] - 2026-12-25

### Changed

- Scan network says under which integration a found device was added, and shows the reason when the hub refuses it

## [0.1.173] - 2026-12-25

### Changed

- Rebuilt against updated dependencies.

## [0.1.172] - 2026-12-25

### Changed

- Rebuilt against updated dependencies.

## [0.1.171] - 2026-12-25

### Changed

- The calls for the rules of the apps are listed with the other API methods
- The Rules page has one Apps area for the rules an add-on offers (calendar digests and reminders); the separate calendar digest page is gone. A new digest has no tags, no title or text of its own, no settings for single targets and no season or holiday schedule; a digest that uses one of these stays in the notification centre as it is.
- The Apps area says when each rule was last sent, names the app rules that could not be read, and shows the messages in your language
- An app rule whose targets you may not see says Not shown in the Targets column
- An app rule that is on but has no destination says so in the rules list: nothing is sent
- An app rule whose every destination is switched off or gone says so in the rules list: nothing is sent

### Fixed

- A chosen destination that is not offered right now keeps its name or says that it cannot be checked, and is called not available only when it is really gone

## [0.1.170] - 2026-12-25

### Changed

- The rule editor offers three pictures (clean scene, crop, none); the boxed scene and the zone and path switches are gone, the debug tools of a notifier draw them.
- Device lists: names stay readable beside devices with long controls (dimmers, fans, thermostats), on a phone too
- Customize tab: a device that can fire events has a Controls section listing what it commands, where you add, edit, switch off and remove those links
- Customize tab: saving a linked trigger that someone else changed while you were editing it is refused with a message, instead of overwriting their change
- A command (unlock, open, arm) given while the page knows the hub is not connected fails with an error instead of running when the hub returns; one given in the first seconds of a silent network drop may still run, and its result is reported as unknown
- Updating or restarting a node while the hub is not connected says that the command was not sent, instead of that its result is unknown

## [0.1.169] - 2026-12-24

### Changed

- Badges and check marks on the primary colour are readable in the light theme
- The new heat pump state Running and water heater state On are translated
- The rule editor no longer offers "Ask me to confirm detections"; use Debug tools on the target instead
- The Alarm page says no device is active when a mode's rules exclude every device they name; it said there was no device restriction
- The API explorer lists the dashboards methods

## [0.1.168] - 2026-12-24

### Changed

- Rebuilt against updated dependencies.

## [0.1.167] - 2026-12-24

### Changed

- The notification-answers capability is known to the hub (routing, caller stamp, API explorer and catalogue)

## [0.1.166] - 2026-12-24

### Changed

- Rebuilt against updated dependencies.

## [0.1.165] - 2026-12-24

### Changed

- The AI provider form shows an extra header's value as a secret field: leave it to keep it, type to replace it
- AI provider dialog: a renamed or re-added header asks for its value before Save, and the apps model card says when a provider secret cannot be read

## [0.1.164] - 2026-12-24

### Added

- Home and Nodes show a placement badge on a node whose decoding failed or that has no usable inference device, with the detail on click

### Changed

- A group post names a member skipped because its notifier no longer belongs to the group owner
- The embedded device page opens the confirmation the app asks for (open-confirm) for the shown device; nothing runs until the user confirms
- The Boot probe failed banner now clears by itself once the connection recovers, can be dismissed, and is translated
- The menu entry that opens the camera app is now called Cameras
- Texts (English and Italian) for the Events band trigger message and warning
- A rule's picture-capable targets have a Debug tools switch.
- The fan card on the device page shows oscillation axes inline with span chips and angle steppers; the design gallery lists the fan card and angle arc.
- The rule editor's Debug tools switch per notifier is offered only for rule kinds that ship a picture (not device events, system events or mixed rules).
- A rule's picture-capable targets have a Debug tools switch; the rule editor does not show it for device events, system events or mixed rules, which ship no picture.
- AI → Profiles → Defaults has a "Model for apps" picker: the model people's apps are served with, or None; an online service needs its own switch, off until you turn it on
- Notifications → Targets shows administrators the hub's push relay ID, with a copy button
- AI defaults: the model for apps re-reads its verdict when a profile or provider changes, a Save withdraws an online permission that no longer applies, and the line under the online switch says that text leaves your home when it is on
- AI defaults: the model for apps re-reads its verdict when a profile or provider changes, and the line under the online switch says that text leaves your home when it is on
- AI defaults: the online-service switch reads off, with the reason, when the profile no longer goes where the permission was given; nothing is left pending after Discard.
- AI defaults: the Model for apps line names the address people's text goes to, and a save is refused with a one-line notice when that address changed since the page showed it
- AI, model for apps: an online model whose address cannot be read says so and its switch cannot be turned on
- AI for apps: when where the model sends text cannot be determined, the card says so instead of blaming the address
- The add-device dialog says how many matches a search has in the other list and opens it with the same text; group rows show their members and a hint when a local group would do

## [0.1.163] - 2026-12-23

### Changed

- System > Calendars shows why a listed calendar cannot be read (new sign-in needed, not reachable)

## [0.1.162] - 2026-12-23

### Changed

- The Ask me to confirm detections option is now available on package rules
- The rule editor has Replaces these rules (with wait and quiet times) and shows which rule replaces this one
- The notification history says Replaced by <rule> on a notification another rule replaced; the replace help reads from the winning rule's side in Italian.
- Customization: the switch of one linked reading turns off only that reading; its neighbours of the same capability keep their links, and a reading switched off shows the device's own value again
- The Auto tune plan warns about models that crashed on a device and about nodes whose load results could not be read.

## [0.1.161] - 2026-12-22

### Changed

- Rebuilt against updated dependencies.

## [0.1.160] - 2026-12-22

### Added

- Customize: drag the linked devices and linked actions of a camera into the order the viewer app shows them; Save writes the order. Linked actions stay listed (ticked, locked) in the Add picker.

### Changed

- The Link devices and Link to cameras pickers on a device's Customize tab now list what is already linked, ticked and greyed out with "Already linked", instead of hiding it
- Schedulers, actions and automations mark a device that no longer exists on its step, trigger or condition with Remove and Replace, and a refused save is shown on the step it names
- A refused scheduler, action or automation save names the profile, point and step in words instead of the raw path and error code
- New strings for the unknown device state (State unknown, On, Off), English and Italian

## [0.1.159] - 2026-12-22

### Changed

- Rebuilt against updated dependencies.

## [0.1.158] - 2026-12-22

### Changed

- Rebuilt against updated dependencies.

## [0.1.157] - 2026-12-22

### Changed

- The delivery History names an external group post by its group, and the notification bucket entries leave the API method list

## [0.1.156] - 2026-12-21

### Changed

- The Linked devices pass kind is no longer listed on the Access page.

## [0.1.155] - 2026-12-21

### Changed

- Rebuilt against updated dependencies.

## [0.1.154] - 2026-12-21

### Changed

- Rebuilt against updated dependencies.

## [0.1.153] - 2026-12-21

### Changed

- The notification rule editor lists the node-decode-failed system event

## [0.1.152] - 2026-12-20

### Added

- Device Tracks tab: an expanded track shows the notifications it raised, with the image or an 'image expired' note

### Changed

- The device Tracks tab has a Show unconfirmed switch: tracks the confirmation gate retracted appear in the historical list with an Unconfirmed badge, and an administrator can label each one It was real or Correct discard
- The API method groups follow the MCP tools that now sit on backend cap methods
- The image field shows English and Italian text for the four new media refusals.

## [0.1.151] - 2026-12-20

### Changed

- The Calendars page says why a calendar is read-only (the source, or the account must sign in again)
- The place dialog takes its map and address search from the hub's geocoder and map capabilities.
- Integrations: the header buttons now match the Services tab, and the exporter devices dialog is wider.
- A camera's Customize linked actions read the one picker source, and say so when the action list could not be read instead of showing no actions.

## [0.1.150] - 2026-12-20

### Changed

- Rebuilt against updated dependencies.

## [0.1.149] - 2026-12-20

### Changed

- Rebuilt against updated dependencies.

## [0.1.148] - 2026-12-19

### Changed

- The media-player Commands editor gets Learn in sequence, the power type above the Power keys, a sheet for the selected role on a phone and a summary line; the Remote layout dialog picks the layout from preview cards (planning#1341)

## [0.1.147] - 2026-12-19

### Changed

- Rebuilt against updated dependencies.

## [0.1.146] - 2026-12-19

### Changed

- The API explorer lists the personalDeviceSelf router with the device group.

## [0.1.145] - 2026-12-19

### Changed

- Rebuilt against updated dependencies.

## [0.1.144] - 2026-12-19

### Changed

- The API explorer lists the calendars-read methods under Calendars.
- The power proposal for a media player's running state suggests a threshold and short holds from the plug's history, and says when only five-minute averages are kept
- A media player's Customize page has a Commands editor (roles with native, bound and not-available status, power style, sources by kind); the Remote editor is now the layout alone, with a searchable role picker

## [0.1.143] - 2026-12-19

### Changed

- Rebuilt against updated dependencies.

## [0.1.142] - 2026-12-19

### Changed

- The lock Access tab (users and PINs) now shows for a lock bound to lock-credentials

## [0.1.141] - 2026-12-18

### Changed

- The design gallery lists the sensor scene trend among the components still waiting for an entry

## [0.1.140] - 2026-12-18

### Changed

- A media player source is edited with the same command editor as the keys (provider command or infrared); a layout key can select one source; sequences are gone

## [0.1.139] - 2026-12-18

### Changed

- The API explorer lists the own notification history methods under Notifications
- Device card translations for the unavailable hero state (en, it)
- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered
- A media player's source is edited with the same command editor as the remote keys (including infrared learning); a channel may be just a number, and a remote key can be bound to one source.

## [0.1.138] - 2026-12-18

### Changed

- The remote editor reads and saves its commands and sources through media-player-commands

## [0.1.137] - 2026-12-18

### Changed

- Rebuilt against updated dependencies.

## [0.1.136] - 2026-12-18

### Changed

- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).

## [0.1.135] - 2026-12-18

### Changed

- Rebuilt against updated dependencies.

## [0.1.134] - 2026-12-18

### Changed

- The package's slow specs moved to the heavy test lane and its suite runs on worker threads; no change for operators.
- Notification groups: the look section has a colour picker with swatches, presets and an image editor (upload, import by URL, crop, remove) that saves immediately once the group exists

## [0.1.133] - 2026-12-17

### Fixed

- The API explorer lists the media cast methods under the device capabilities instead of Other.

## [0.1.132] - 2026-12-17

### Changed

- An action's editor now sets what a start does while it runs (interrupt, skip, queue or run alongside), a wait has a unit (seconds, minutes, hours), and number fields of a step can be linked to one of the action's number variables.
- Notification groups are listed in the API method groups

### Removed

- The native Admin app is removed; the Admin is the web app only.

## [0.1.131] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.130] - 2026-12-17

### Fixed

- An exporter's exported-devices dialog is a standard modal again (largest width, a scrolling sheet on phones) instead of a full page.

## [0.1.129] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.128] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.127] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.126] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.125] - 2026-12-17

### Changed

- The API explorer files the device-tiles methods under Devices

## [0.1.124] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.123] - 2026-12-16

### Changed

- The notification test dialog labels its title field and explains that a relative attachment path resolves against the Public endpoint.

## [0.1.122] - 2026-12-16

### Changed

- The API explorer lists the artifacts methods under Notifications

## [0.1.121] - 2026-12-16

### Changed

- The notifier group member editor no longer offers the Only these events / classes filter

## [0.1.120] - 2026-12-16

### Changed

- Notification targets: the Source column is gone and clicking a target row opens its edit

## [0.1.119] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.118] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.117] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.116] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.115] - 2026-12-16

### Changed

- Rebuilt against updated dependencies.

## [0.1.114] - 2026-12-15

### Changed

- Build > Automations: Run now is enabled, with a choice to evaluate the conditions
- The Run now dialog stays open after the request and says when the run appears in the history, or that none did
- The app scrolls its screens in the kit screen scroller (host API 13), so the last rows are never hidden behind the bottom nav; it needs a viewer with host API 13

## [0.1.113] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.112] - 2026-12-15

### Changed

- The rule editor shows the new default snooze choices: 30 minutes, 2 hours and 24 hours

## [0.1.111] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.110] - 2026-12-15

### Changed

- The API explorer lists the audit and audit-source methods under System

## [0.1.109] - 2026-12-15

### Changed

- A lock's Interactions history now shows who operated it (user name or slot, and how: PIN, fingerprint, card ...)
- A lock's device page has an Access tab (admins, when the lock supports it): list, add, rename, enable, disable and delete its users, set a PIN and clear a credential; users are read from the lock only when you press Read users.
- A lock's device page has an Access tab: list its users, set or clear a PIN, enable, disable or remove a user (the PIN is written only to the lock)
- Notification rules and lock automation triggers can be limited to who operated a lock (a user reported by the lock, or a typed name) and how (PIN, card, fingerprint ...); a lock's history can be filtered by user
- The rule editor offers the lock user and method conditions only on a rule that names the lock kind

## [0.1.108] - 2026-12-15

### Changed

- The Matter pairing dialog shows a dedicated message when the controller picked a node id another paired device already uses.

## [0.1.107] - 2026-12-14

### Changed

- The app's pages scroll under the shell's bottom bar and end with its inset, so the last row clears it (needs viewer host API 8; an older viewer is unchanged)

## [0.1.106] - 2026-12-14

### Changed

- The login page words a provider refusal after an OIDC sign-in and names the callback URI to register at the provider.
- The login page shows the OIDC callback URI to register only when it is a genuine callback address of this hub.
- Instance lists hide Edit and Delete on rows whose provider refuses them (phone targets, system buckets).

## [0.1.105] - 2026-12-14

### Added

- A native Admin app in the viewer (administrators only): Home (cluster overview, nodes, node detail with restart and server update), Devices (list, detail, enable, disable, remove, camera switches), Integrations (instances, test, edit, add) and System (addons with updates, logs, users and sessions). The web Admin is unchanged

### Changed

- Personal devices no longer appear under Orphan devices on the Devices page, and the device page no longer says their integration is missing
- Forgetting a node no longer makes a separate pipeline-settings call; the hub cleans node data itself.
- Admin app: integrations, addons and devices show their logo; action rows, attention rows, nodes, users and sessions have icons; Refresh moved behind the more menu as "Refresh data"
- Admin app: the device screen gains the web page's header, actions menu (reboot, power, restart, enable/disable, remove), live camera figures, notification mute, device info, and Logs, Events and State tabs
- Admin app: provider logos in the integration and device toolbars, SVG logos drawn on phones, icons on tabs, tiles and detail rows, and switch and choice fields in the integration form
- Admin app: creating an integration no longer sends false for a switch that has no value, and an emptied switch is left unchanged on save
- Admin app: integration settings follow the same form rules as the web (length and format limits, read-only and admin-only fields, a stored choice no longer on the list does not block Save), and a device has a Config tab for its settings
- The notification-rule editor can set a scheduled send to go out exactly as written, and a minimum duration and energy for a finished appliance cycle.
- Places and Areas moved into Settings as tabs (General, Places, Areas); their old pages and sidebar entries are gone, and searching for them opens Settings.
- Device pickers no longer offer a device that only reports on itself (battery, link), and the Devices list refreshes when a device registers a capability
- Device pickers no longer offer a probed device that only reports on itself (battery, link); a device not yet probed is still offered by its type. And the Devices list refreshes when a device registers a capability
- Add device on the Devices page now opens as modals over the page (integration tiles, instance tiles, the Add device modal, setting up a new integration) and never leaves for the Integrations page; the candidate table in the Add device modal fits its dialog so the wheel reaches every row
- Personal devices no longer appear under Orphan devices on the Devices page, and the device page no longer says their integration is missing
- Devices: the By integration view is replaced by the integration filter and the Add device flow, the Features column is gone, the integration filter lists one entry per integration addon, and the table gains an Instance column

## [0.1.104] - 2026-12-14

### Added

- The network scan shows a 'May be multi-lens' hint on a camera that will become several devices when added

### Changed

- Add device: no adoption-candidate request to integrations without device adoption (no more INTERNAL_SERVER_ERROR in the log); a candidate the integration cannot create offers Add a standalone camera; the setup wizard opened from Add device stays open

## [0.1.103] - 2026-12-14

### Changed

- One schema-form builder: every admin form renders through the library's ConfigFormBuilder, with no visible change
- Device, add-on, node settings and system forms save through the shared settings-form engine; a Save is held back while a field breaks a rule its schema declares
- A Save blocked by a broken rule, or a write the provider refused, now says which field and why in the Save bar and under the field

## [0.1.102] - 2026-12-13

### Added

- A design gallery page (System → Design gallery, admins only) draws the library's components and theme tokens as named frames, ready to capture into a design tool

### Changed

- A failed device add shows the hub's reason in a banner; the network scan opens when a found device needs credentials; an integration with no instance opens its setup instead of 'Integration not found'; a hub-style integration offers 'Add a standalone camera'
- The bell pins running operations on top, splits Alerts from informational Notifications, and the Activity button, Jobs tab and Home jobs card are gone
- Add device opens a provider picker with icons, asks for the integration only when there are several, and opens on the parameters; Devices can be grouped by integration
- Device pages, pickers and search ask the shared device-grouping predicates instead of comparing the container type; behaviour unchanged

## [0.1.101] - 2026-12-13

### Changed

- Rebuilt against updated dependencies.

## [0.1.100] - 2026-12-13

### Changed

- Rebuilt against updated dependencies.

## [0.1.99] - 2026-12-13

### Added

- A group delivery shows a member skipped because the recipient muted the bucket
- The notification History page lists messages posted to a bucket from outside, with the bucket, text and priority and no camera

## [0.1.98] - 2026-12-13

### Added

- The rule editor has an "Attach the audio of the event" option, with a warning when no selected target supports audio

### Changed

## [0.1.97] - 2026-12-13

### Changed

- The API method catalogue groups the node-stream methods under System

## [0.1.96] - 2026-12-12
### Added

### Changed

- Notification history shows "Still delivering" for a group member that had not answered yet

## [0.1.95] - 2026-12-12

### Changed

- An access token's grant description shows when it carries camera controls
- Energy summary rules have an Attach the infographic switch

## [0.1.94] - 2026-12-12

### Changed

- Customize tab on a phone: a long value no longer pushes the row actions (edit, switch, remove) past the screen edge; the value now reads under the row title.

## [0.1.93] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.92] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.91] - 2026-12-12

### Changed

- A notification rule on consumable events can now name which consumables it speaks about, or leaves out, so one rule can report only food and water while another skips them

## [0.1.90] - 2026-12-12

### Changed

- The rule editor shows what a sensor-dwell rule is doing now: each watched sensor's state, the time left to its notice, and what the gate says

## [0.1.89] - 2026-12-12

### Changed

- The notification rule editor can gate a rule on a device reading (above, below, between, outside) in the field's unit; the tester notes an unreadable gate

## [0.1.88] - 2026-12-11

### Changed

- The trigger activation history dialog refreshes while open and its outcome cells no longer stretch or scroll sideways
- Customize: the provider rows are folded behind an Advanced toggle, a capability link's Edit disappears when no device could be picked, and every one-device pick (capability link, command row, preset slot, trigger source) is the universal source selector
- Customize tab: every collection section (linked actions, devices, cameras, triggers) carries one Add on its header line, an empty section shows only None, and the providers section starts collapsed
- Notification rules: a new Energy summary rule type schedules an energy report of one energy device (planning#1138)
- New app icon in the shell, drawn for this app in the shared Dominevo style
- Settings gains a Season and holiday card (manual or scheduled, with a hold-until-next-change override), and the time window and notification schedule editors a season / holiday row
- The notification rule editor has a Live view link option: the app opens a 10-minute live view of the camera.
- The notification rule editor can alert when a sensor stays open (or in any state) too long, with optional repeats and an end follow-up; saving a rule keeps that setting
- The schedule editor no longer offers 'Active outside the windows' on a schedule that is only a season or holiday clause

## [0.1.87] - 2026-12-11

### Changed

- The API explorer lists the IR code library methods with the remote ones
- System > Connectivity: a provider whose instances serve a function from another section (an Unraid server as a broker) no longer shows a fixed row with a switch under Brokers
- System > Connectivity: no visible change. The rows of a section are built in one place, and a provider that serves the section only through instances managed elsewhere (an account that also sends mail) keeps its row
- A remote's key can take its code from the IR code library: search a source, pick a file, test and use a command, and the remote remembers the file. Bind all fills the keys that have no code yet, adds the file's other commands as new buttons and lists each command it could not send with the reason.

## [0.1.86] - 2026-12-11

### Added

- Button and knob presses are recorded: each press is a row of the device's Interactions list, and a fast run of the same event (a knob turn) is one row with a count

### Changed

- Customize: each linked trigger (Triggered by and Used by) shows its last activation and a dialog with the recent ones: when, source event and outcome
- The notification test panel knows the live attachment type (it offers no sample for it)
- Customize → Triggered by: the event and part chips wrap onto several lines, and "Any event" / "Any part" are gone — a link whose events you pick cannot be saved with none; a link stored without an event list shows every event its device declares on and stays without a list (so it keeps firing on events declared later) unless you change an event chip, and every event on is saved as no list; its row names the declared events, or "All events" for a device that declares none
- Device pickers: Group by is a dropdown, the filters are always shown with one X to clear them, and the selected items no longer collapse
- Device pickers (add devices, notification rule scope, source selectors) share one redesigned filter row that works on phone, tablet and desktop
- The rule dialog's tab list now comes from the model shared with the phone's rule editor (no change to what it shows)
- Places: Use my position is offered only while creating a place; the editor shows the address of the place. Devices: the owning account is shown beside the name, and a pairing code names its device and account.
- Automations and the device Customize tab can use what a camera hears as a trigger: pick the sounds, an optional minimum score, and/or a loud-noise threshold. Only cameras with audio analysis switched on are offered.

### Fixed

- Accent-coloured text now uses the AA-contrast text token, so links and highlights stay readable in the light theme
- Network now warns when no TURN server is configured, since remote live view may fail outside the home network
- Styles for the Net tools addon page are scanned by the admin UI build

## [0.1.85] - 2026-12-10

### Changed

- The trigger dialog on a device's Customize tab limits a trigger with the same condition editor automations use (any mix of times and device states under all / any / not), and a template's condition input uses it too
- Source pickers use the new device, value and conversion columns; the compact source card and the unsupported-devices link are gone
- Automation triggers, Customize event sources and template event inputs use the new event selector columns; picked devices and events can be removed
- The notification rule schedule editor accepts sunrise and sunset ends; other schedules keep a stored sun range untouched when edited
- Integrations wizard, network scan, integration dialogs, provider-instance dialogs and the device quick-detail modal now open on a history entry: Back (browser or phone) closes the modal and stays on the page; a reload or shared link reopens it.
- Dialogs on the Devices page, device customize, remote editor, detection people/plates/faces, Add-ons, Cluster, Identity, Users and Notification rules now own a history entry: Back closes the dialog instead of leaving the page.
- Back up now lists the optional addon folders as unchecked extras with their size, and the ticked ones are added to the backup
- Device-page buttons that call an addon action (e.g. Homematic button events) now work instead of failing with an unknown-action error
- Customize: explanatory sentences moved from the layout into info tooltips, and linked devices, cameras and triggers get an Add button on their section once they list entries
- Load-balancing share source, crop ratio, user role and Apple node choices share one segmented control with arrow-key navigation
- The Triggered by section of a device's Customize tab picks any action the device offers, not only on, off and toggle; holding a switch on for a time is a checkbox on switch.on
- The device page's Delete shows what uses the device before you confirm
- The model selector's catalog / custom-path switch and the root detector choice use the shared segmented control
- Settings forms can browse a node's folders through a shared folder picker; the storage path picker now uses it.
- Customize: a Triggered by link is edited in one dialog with a Source and an Action section; the table row shows only a summary, the switch, edit and delete.
- Customize: a camera used as a Triggered by source can also trigger on Motion, and a new camera link starts on Motion.
- Customize device selector: group and filter candidates by device type, role and integration
- The assignment picker's field list uses the shared selector list: same rows and readings, now with search when a device has eight fields or more
- Date range filter, New export, tape promote and notification simulate use the shared date selector instead of the native date picker
- The new-export dialog stacks From and To one per row on a phone, so the whole date shows
- Pickers on the shared selector: Add step opens a popover (a sheet on a phone), and version, address, broker, Apple node, zone, device target and backup lists use the one selector list
- VersionPicker: a click on a version row no longer installs it; only the install button does
- Notification rule type picker and the AI test chat camera and track pickers use the shared selector list
- The model field's list of models now uses the shared selector: same rows, keyboard, search on long lists and an empty message.
- Automations and Actions: a Send notification step has a Buttons block, where each button gets a text and the device command a tap runs (planning#1102).

## [0.1.84] - 2026-12-08

### Changed

- Rebuilt against updated dependencies.

## [0.1.83] - 2026-12-08

### Changed

- Long code spans in settings-form info callouts wrap instead of overflowing the dialog
- Add device dialog: the search field's focus ring is no longer clipped and the device table has spacing below the filters
- The trigger dialog reads the new condition tree; a condition beyond a window and a device state shows read-only
- Relative times count seconds: 'just now' under 5 s, then 'N s ago', in the device hero
- Device card interactions and ages have English and Italian text for linked-trigger names, command rows and 'just now' / 'N s'; the device hero's relative times are unchanged
- Global search shows the addon's friendly name before the instance name on a device row (for example Homematic - Casa), uses it on integration rows instead of the package id, and matches it as a keyword.
- Customize: the Add customization menu offers the whole Power and energy meter from one source device, and an empty linked-cameras, linked-devices or triggers section has its own Add button.
- Customize: the add menu opens aligned to its button and the whole-capability link hint sits under the row title on a phone
- Customize: the one-device pickers (cap link, command row, preset, trigger source, battery field) now list compatible devices in a bounded box with the pick shown and removable; Change opens on the stored device
- The login next target uses the shared same-origin rule (also refuses encoded backslash and dot-dot).
- The Viewer page shows only the camera viewer, not the viewer's own app shell

## [0.1.82] - 2026-12-08

### Changed

- A fresh hub's login page asks for the first administrator's name and password instead of a sign-in
- The place dialog offers address search and Use current position; the map no longer clips under them
- Device Customize now saves with one page-level Save / Discard (identity, owner and every section; a refused section is named and the others still save), and a new trigger link starts with no event picked, offers no "All" and cannot be saved without an event
- The day and night estimate counts only whole local days and takes the last dusk of each; the dwell reads as 'the new light holds for this long'.
- Devices show when they were last seen: a relative "seen 3m ago" beside the status (exact time on hover) on the device page, and a sortable Last seen column in the devices table.

## [0.1.81] - 2026-12-08

### Changed

- Notification rule camera, node and package lists, digest camera lists and the viewer device list in user access use the same scrolling selector: picked items stay visible with a remove, the list scrolls inside its box

## [0.1.80] - 2026-12-08

### Changed

- The recording timeline playhead is smoother and no longer jumps back after a seek (shared playback core from ui-library)
- Notification rule scopes (devices, zones, faces, labels, classes, calendars, system-event devices) use the new scope selector: picked items always visible with a remove, list scrolls inside its box

## [0.1.79] - 2026-12-07

### Changed

- Rebuilt against updated dependencies.

## [0.1.78] - 2026-12-07

### Changed

- Event detail opens the clip in a WebRTC player dialog instead of a new tab; the HLS playback paths and hls.js are removed
- Users: the emergency administrator is an orange icon with a popover to move the role to another administrator; usernames can be renamed from the edit dialog and at the first sign-in

## [0.1.77] - 2026-12-07

### Changed

- Automations page: every table has a row menu with Edit; each automation step says what it does; the Device command dialog reads in two columns with a Filters button and full device names.
- The composite and helper editor shows the parameters and the members on one page, in create and in edit, so a group opened for editing lists its sources at once
- Automation and command steps show the unit of a number (60 %) and set device names and values apart from the sentence words
- System > Settings now has one Save / Discard bar for the site location, day and night, and server settings, and the day and night card estimates when a light sensor would have switched, from its last 7 days of history
- Adding devices to an area, a device's links or its linked actions is one dialog: a scrolling list with search, and a Selected tray you can remove from
- The group member picker is the same list with a Selected tray: each member carries its own reading select and a remove button
- The area and customize add-devices dialogs offer Group by, Type and Area filters behind one Filters button and All / None per group; the composite member picker fills its host again.
- The admin UI sets its session cookie before it reports ready, so pages opened from the app right after sign-in are signed in.
- The device page is back to two columns (hero and Logs, REPL, Events, State beside the tabs, no Diagnostics tab, breadcrumb Integrations > integration > device); Owner and Migrate to are now in the Customize tab
- In the device Customize table every device named as a source or link (linked devices, power switch, used-by, field sources) is a link to that device's page
- Secondary and hint text is readable again: text that used an opacity modifier on a foreground token now uses the quieter token itself, so it meets contrast in both themes
- Global search lists a device container after its children, and shows the integration name on its own line under each device result
- A device's Customize tab now lists, under Used by, the automations that use the device in a trigger, a condition or an action, each linking to its editor.

## [0.1.76] - 2026-12-07

### Changed

- The Areas page replaces Locations: one tree of areas to any depth, with devices assigned per area and an Unassigned list; a device's room field is now its area. The Locations camera-links tab, rebuild-from-room and the site-zones tab are gone on purpose: camera links stay on the camera's Customize page and zones are now top-level areas.

### Fixed

- Users & access: Create User and New token are back in the page header, and Tokens & sessions opens on Tokens
- Adding an integration from a camera's address now says the camera was added to the Reolink integration and links to it; the new-integration device scan asks the addon instead of the integration id

## [0.1.75] - 2026-12-06

### Added

- New composed device offers an Inputs section (toggle, number, select, text, date/time): a helper whose value you or an automation set, and an existing input helper reopens and edits.

## [0.1.74] - 2026-12-06

### Changed

- The climate window event can be picked in a device notification rule
### Changed

## [0.1.73] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.
### Changed

## [0.1.72] - 2026-12-06

### Changed

- New Places page (Settings, admins) to draw named circles on the map, and an Owner card on the device page (admins); once a device has an owner, a Share button lets you share it with other users
- Device search test fixtures carry the new area facet.
- Device cards with a location show a location button; its dialog texts are translated in English and Italian
- Home shows each node's CPU and its RAM split between Dominevo and the system, the message of every open alert, and one camera table with where each camera runs, its status and its recording; the camera table makes Home read more camera data than before
- Text follows a type scale and a fluid root size: larger screens render larger, pages are centred at 100rem, and Settings has an Interface size choice (Compact / Default / Large); text that used to be smaller than 11px now renders at 11px
- The API explorer lists the climate-window methods with the devices

## [0.1.71] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.70] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.69] - 2026-12-06

### Changed

- The sidebar is grouped into Cameras, Connections and System; Rooms, Recordings, Detection, Users & access and Storage & backup have new addresses (the old ones are gone), and the account menu holds My access, Language, Theme and Sign out
- Addon pages now sit in the Cameras, Connections and System sidebar groups, and the old Detection, Cluster and Administration section ids still work as aliases
- Logs, Jobs, Terminal, Capabilities and API explorer are tabs of one Diagnostics page; addon settings are a tab of Addons; Connectivity is the Services tab of Integrations. The old addresses are removed.
- Added a Home page, the system's health at a glance: nodes, cameras, brokers and integrations, alerts, updates, storage and running jobs, each linking to its page; the app opens on Home
- An address nothing declares now opens a Page not found screen with a link to Home, and the old redirects (/system, /cameras, /dashboard, /admin, /retrain and the retired System tab links) are removed.

## [0.1.68] - 2026-12-05

### Changed

- The sidebar is easier to read (13px entries, 16px icons, labelled footer with Sign out), Build-your-self is now Automations and System is now Settings, and pinch-zoom works again.

## [0.1.67] - 2026-12-05

### Changed

- Labels for the personal device type and its roles (en, it)
- The API explorer lists the places methods under System

## [0.1.66] - 2026-12-05

### Changed

- Rebuilt against updated dependencies.

## [0.1.65] - 2026-12-05

### Changed

- The device quick dialog no longer clips its device card on a phone: the card keeps a minimum height and grows with its content.
- The API explorer lists the new sharing methods under System.
- The network page's node dialog can rename a node, in Italian too.

## [0.1.64] - 2026-12-05

### Changed

- Users: disable or re-enable an account, create accounts without a password for identity-provider sign-in, edit email and display name

## [0.1.63] - 2026-12-05

### Changed

- Rebuilt against updated dependencies.

## [0.1.62] - 2026-12-04

### Changed

- Integrations › Calendars can import a CSV or Excel (.xlsx) file as a calendar, with a preview of the rows and the lines that cannot be read, and a Re-import action on an imported calendar that replaces its events.

## [0.1.61] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.60] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.59] - 2026-12-04

### Changed

- The Users access dialog no longer offers the per-addon Apps checklist; a person's feature grants are kept as they are until the feature tree replaces it.
- Identity has a Permissions tab, and the Users modal edits per-person permissions, as one tree of apps and their features (default, granted or revoked)

## [0.1.58] - 2026-12-04

### Changed

- The Users access modal grants all devices or a device list plus apps (Analytics, Media) instead of named features

## [0.1.57] - 2026-12-04

### Changed

- The events view can filter addon events by declared kind, grouped by addon, and the choice survives a reload

## [0.1.56] - 2026-12-04

### Changed

- Rebuilt against updated dependencies.

## [0.1.55] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.54] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.53] - 2026-12-03

### Changed

- An app opened from the viewer shows its page alone, without the admin sidebar and top bar.

## [0.1.52] - 2026-12-03

### Changed

- The Network page has an Egress routes tab: list, test, restart, add, edit and delete VPN, proxy and home-line routes, with each route's state, leak check and exit IP.

## [0.1.51] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.

## [0.1.50] - 2026-12-03

### Changed

- The API explorer lists the egress-routes methods under System

## [0.1.49] - 2026-12-03

### Fixed

- After an OIDC sign-in that owes a second factor, the screen says 'Finish signing in.' instead of showing a raw {{username}} placeholder

## [0.1.48] - 2026-12-03

### Changed

- Rebuilt against updated dependencies.
### Changed

## [0.1.47] - 2026-12-03

### Changed

- Settings lists an addon marks as ordered show move up / move down buttons
- The sign-in screen offers to approve from another device when the passkey cannot run on this address
- System → Addon settings: pick an addon that has cluster settings and edit them there; a global-search hit on such a setting now opens it, scrolled to and highlighting the field
- Addon settings page lists every addon with cluster settings, including those a feature page also draws; a search hit for any of them opens it and highlights the field
- Addon settings: switching addon clears the stale search target, and the filter bar has its own label

## [0.1.46] - 2026-12-03

### Changed

- The room cards, unassigned devices, camera links, archive, pipeline assignments and script devices lists now share the one device table: the device name is a link. On the room cards the type chips became a Type menu and the card is now sortable; the archive table gained a search box; the cluster and node pipeline camera assignment tables gained search boxes.

## [0.1.45] - 2026-12-03

### Changed

- The Integrations list, the alarm sensor table and the adopt-devices dialog use the shared data table with its search and type filter
- Devices, integration devices and the nested lists use the shared device table: the name opens the device, a row click no longer navigates, and phones get the row sheet instead of the swipe tray
- Devices and Integrations tables now use the shared device table; quick detail is not available on phones, where the bottom sheet opens instead

## [0.1.44] - 2026-12-02

### Added

- Export dialog: labels for the per-device Pairing column.
### Changed

## [0.1.43] - 2026-12-02

### Added

- AI profile editor lists models through the profile's provider
- AI: a Providers tab lists the accounts and local machines profiles run on (brand icons, test connection, add / edit / delete), and a profile is created from one — provider with its icon, a model listed by that provider or typed, temperature, the rest under Advanced.

## [0.1.42] - 2026-12-02

### Changed

- The Admin app icon is now the Dominevo drop with a gear in the centre.

## [0.1.41] - 2026-12-02

### Changed

- The API method catalogue knows the address-role-source group.
- Network addresses: roles that addons declare (such as Media playback) appear as their own column and summary line, with the same tick and Use automatic controls as the built-in roles; a role whose addon is gone is listed with a Clear flags button.
- Device export dialog: filterable device table, select-all over the filtered rows, row opens the device page

## [0.1.40] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.39] - 2026-12-02

### Changed

- The API explorer lists the media library methods.

## [0.1.38] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.37] - 2026-12-02

### Changed

- Silence one payload value of an addon event from its notification history row or the rule's snooze control, and see the filter on the Silenced right now list

## [0.1.36] - 2026-12-02

### Changed

- Join progress labels for the mesh page (English, Italian)

### Removed

- The central Network > Device networks page is gone: each addon (Matter broker, Zigbee2MQTT) shows its own network page.

## [0.1.35] - 2026-12-02

### Changed

- Inside the app, the admin keeps its own sidebar; account, theme and language move to the app's shell.

## [0.1.34] - 2026-12-01

### Added

- Added the strings of the shared network page

## [0.1.33] - 2026-12-01

### Changed

- The Admin icon in the app menu has a transparent background.

## [0.1.32] - 2026-12-01

### Added

- The system-event editor knows the addon-event kind

## [0.1.31] - 2026-12-01

### Changed

- The admin favicon and installed-app icons no longer show a background.

## [0.1.30] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.29] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.28] - 2026-12-01

### Changed

- An addon page from a standalone repository now loads its utilities-only stylesheet before mounting; the toast stack comes from the UI library
- The sidebar search finds system and addon settings by section title, setting name or description and opens them on the right page, scrolled to the setting
- Settings in the sidebar search come last, are fetched only for admins, and never point at a section another capability owns

## [0.1.27] - 2026-12-01

### Changed

- The device Customize tab now shows which provider serves each capability (native or wrapper, addon, node) and lets you pick a wrapper, saved with the tab's Save; the Bindings tab is removed.

## [0.1.26] - 2026-12-01

### Changed

- The remote template editor reads a component's name from the language it was served in
- Language names come from the locale registry and source clock-field labels from the vocab catalog

## [0.1.25] - 2026-12-01

### Changed

- Italian texts for the remaining admin literals (hotkey and tab labels, run trace causes, notification preview sample); byte sizes and positions use the decimal comma.
- The admin loads the capability and vocabulary catalogs for the chosen language before switching, and never shows a translation whose English source changed.

## [0.1.24] - 2026-11-30

### Added

- Customize: a device now lists, under Used by, every other device's record that reads it (field override, power source, door sensor, items, event, capability link, trigger), and removes one from there

### Changed

- The addon name and description are translated; Italian included

## [0.1.23] - 2026-11-30

### Changed

- Bindings tab derives native vs wrapped from the binding's provider, as device bindings no longer carry a kind
- The settings schemas carry catalog keys, so the forms show in Italian
- Dates, times and numbers now follow the page language instead of the browser's

## [0.1.22] - 2026-11-30

### Changed

- The Admin app declares its own image icon in the app switcher

## [0.1.21] - 2026-11-30

### Fixed

- Addons detail window: the version picker opens inline under the Versions button (one close button instead of a second modal), and README/changelog no longer show HTML comment markers.

## [0.1.20] - 2026-11-30

### Changed

- Addons page: grid view with a detail window showing each addon's README and changelog; the Errors chip now counts health failures only after the boot grace period

## [0.1.19] - 2026-11-30

### Changed

- Certificates: Rotate local CA button with a confirmation that states the trust impact.
- The list of languages is read from one registry instead of being repeated; no behaviour change.

## [0.1.18] - 2026-11-30

### Changed

- Settings forms and cards (System Settings, Nodes, Retention, Certificates) use the available window width instead of a narrow left column

## [0.1.17] - 2026-11-30

### Changed

- The admin sidebar is wider on large screens (a step at 1280 px and another at 1536 px); the collapsed bar and the phone drawer are unchanged.

### Fixed

- System → Settings: the cards are spaced apart again, and the sign-in policy under Identity & Access → Authentication lays its fields out in two columns on wide windows.

## [0.1.16] - 2026-11-30

### Changed

- Device pages refresh the camera assignment by event instead of a 10 second poll; instance panels and camera metrics also refresh at once on events

## [0.1.15] - 2026-11-30

### Changed

- The device page refreshes its header on events for the device shown instead of every 5 seconds, and its live info no longer reloads once a second for every camera in the system

## [0.1.14] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.13] - 2026-11-29

### Changed

- Source comments now cite the viewer checkout at viewer/ instead of its previous path (no behaviour change)

## [0.1.12] - 2026-11-29

### Changed

- The Admin app now declares its System page as its settings, so the Shell's top-bar gear opens it.

## [0.1.11] - 2026-11-29

### Changed

- Adding a Matter device shows each commissioning step and ends on Added; there is no separate adopt step

## [0.1.10] - 2026-11-29

### Changed

- Pick the interface language (Automatic, English or Italiano) in My access, or from the language button in the sidebar; it follows your account on every device
- Sidebar sections have an accent colour and fold from their header; the choice is remembered and the section you are in stays open
- The sidebar theme button is now a menu (Automatic, Light, Dark, current one marked), and My access > Profile has an Appearance setting next to Language.
- Device networks: a Status column (online, offline or unknown), product pictures, and a details dialog for every node, adopted or not.

## [0.1.9] - 2026-11-29

### Changed

- My access: sessions, devices, tokens and linked sign-in accounts are sortable tables with row selection and bulk sign-out / revoke / unlink (this browser is never included)
- The admin app has its own icon: the Dominevo mark with a gear badge.
- Device networks follows the standard page layout: provider pills, a collapsed topology map, the provider and node logs, and a Scan network action with the last scan time

## [0.1.8] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.7] - 2026-11-29

### Changed

- The installed app's iOS status bar and header strip are amber in light and dark.

## [0.1.6] - 2026-11-29

### Changed

- The app icons and favicon are light by default; the favicon follows a dark browser theme.

## [0.1.5] - 2026-11-29

### Changed

- The sidebar is tidier: the Debug layers tool is gone and the remaining buttons are regrouped

## [0.1.4] - 2026-11-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.3] - 2026-11-29

### Added

- Tokens and sessions show Last used, From, Client and Uses, and an admin can open each credential's use history

### Changed

- The Dominevo app link and the hosted viewer are now viewer.dominevo.app.

## [0.1.2] - 2026-11-28

### Changed

- Creating a record (for example a storage location) now sends the form values with the create, so providers that need a field to create no longer refuse with 'pick a provider'

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- Addon pages (Benchmark, Model Studio, ...) now appear in the Shell drawer under the Admin app

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-admin-ui, restarting at version 0.1.0.

## [1.2.765] - 2026-11-27

### Changed

- Network -> Device networks: topology map, node table and node detail for every device mesh (Matter / Thread today)
- Network > Device networks groups meshes by network and shows each network's name, technology and channel
- Ambient monitor can be picked as the role of a sensor, and a multi-reading sensor composed from existing sensors gets it by default.
- Added the Italian and English text for a Zigbee network title in the device mesh view.

## [1.2.764] - 2026-11-27

### Changed

- Settings forms, tables and inline editors across the admin (backup entries, stream profiles, certificates, node capabilities, camera and device placement, event post-processing node, calendars, notification language, add-on auto-update, AI defaults and profiles, action exporters) now keep your edits as a draft and write only when you press Save; Discard restores the saved state

## [1.2.763] - 2026-11-27

### Changed

- New Activity button in the shell (badge, running jobs, cancel, dismiss, open result) and a System → Jobs page listing every job for admins.

## [1.2.762] - 2026-11-27

### Added

- Added the jobs retention group label

### Changed

- A device's children list now sits above the addon's custom sections on the device page

## [1.2.761] - 2026-11-26

### Changed

- Customize: linked cameras, the remote's bindings and fan presets are edited in the tab and written together on Save; triggered-by and linked devices are rows of the one Customize table

## [1.2.760] - 2026-11-26

### Changed

- System settings has a Day and night card: choose the sun or a light sensor (with thresholds) as the source of day and night, and see the current phase and why.
- The block editor no longer offers a Runs on choice; blocks run on the hub.

## [1.2.759] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.758] - 2026-11-26

### Changed

- Internal: the notification snooze switch is marked as an instant toggle for the new save-on-request check; no visible change
- Customize: every edit on a device's Customize tab (fields, links, linked devices, linked actions, triggers) is held until the single Save bar (on a composed device, its own fields still save at once); Discard restores the saved state
- Customize: capability links, lists and linked actions use the same row Switch, confirmed Remove and device picker as every other row; edits wait for the Save bar
- Customize: the invert option of a scalar row is a Switch, like every other on/off in the tab
- Devices page: online/offline events refresh only the device list instead of every device query

## [1.2.757] - 2026-11-26

### Changed

- Internal: the device Customize kinds are listed in one typed registry; no visible change
- Customize saves carry the version they read, so an edit made from a stale page is refused instead of overwriting a newer change

## [1.2.756] - 2026-11-26

### Changed

- Export logs dialog strings: Export as ZIP and the whole-log hint (en, it).

## [1.2.755] - 2026-11-25

### Changed

- The API explorer's generated curl now reads the API token from $DOMINEVO_API_TOKEN, so it cannot be mistaken for the removed client login variable.

## [1.2.754] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.753] - 2026-11-25

### Fixed

- Adding a Matter device by pairing code now reaches the Matter addon instead of the first broker addon, which refused it.

## [1.2.752] - 2026-11-25

### Changed

- A notification rule button has an Ask for confirmation switch: the notification opens a confirmation page and the Action runs only after you confirm
- The admin UI hides its own sidebar and top bar when the viewer shell greets it, follows the shell's navigation and reports its page back; standalone it is unchanged
- Inside the viewer shell the admin UI follows the shell's search and theme, and refuses a navigation that leaves the app

## [1.2.751] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.750] - 2026-11-25

### Removed

- The 'Convert to group' button on notification rules is removed; create a notifier group and pick it in a rule.

## [1.2.749] - 2026-11-25

### Changed

- Rebuilt against updated dependencies.

## [1.2.748] - 2026-11-25

### Changed

- Multi-reading sensor card: wedges are easier to tell apart, and a tapped wedge shows its chart inline below the pie
- The Composer create flow offers a Multi-reading sensor: pick temperature, humidity or light from any devices and get one new sensor that shows them as a pie.

## [1.2.747] - 2026-11-25

### Changed

- The device page no longer shows the offline badge for a device whose state is not yet known after a restart.

## [1.2.746] - 2026-11-25

### Changed

- Locations: the unassigned table's accessories column header no longer shows the raw {{count}} template
- A composed device whose composition is gone offers Delete this device on its Customize tab instead of a dead end.

## [1.2.745] - 2026-11-24

### Changed

- The timed run's one-tap duration moved from the device settings page to the control next to the start button; its strings follow.
- Customize tab: linked cameras are rows of the one customizations table (add through a dialog, unlink with a confirm); events get an active switch and a confirmed remove; a link-stamped row offers Unlink; a power-source row's Edit opens the link dialog; a second quick save no longer fails on a stale version
- A container's device page no longer shows an Actions tab; a motion sensor with a light reading opens the new readings card instead of the legacy view.

## [1.2.744] - 2026-11-24

### Changed

- Triggered by: Add and Edit open one dialog where you pick the source device with the common device selector and set its events, parts or classes and when the trigger may run; editing a trigger can now change its source device

## [1.2.743] - 2026-11-24

### Changed

- Add device: the network scan section is collapsed with Scan now in its header, errors stay visible, a scanned device matches its adopted entry by MAC, and Refresh says it only reloads the list

## [1.2.742] - 2026-11-24

### Changed

- Add device shows one list of every device found, with adopted devices marked Adopted and linked, instead of a scan block above the adoption list

## [1.2.741] - 2026-11-24

### Changed

- Admin now publishes its app and navigation to the viewer shell from the same table as its sidebar

## [1.2.740] - 2026-11-24

### Changed

- A PoE port's device card draws a LAN port whose link lights blink while the port is on.
- Every duration in automations, notifications, templates and device settings is typed in hours, minutes, seconds or milliseconds with the same input; nothing already saved changes.
- The automation time condition and the scheduler point time use the shared time input; Day / Night can now be picked from the condition's time-of-day list.
- The API explorer lists the apps capabilities under Integrations
- The notification schedule window rows use the shared time-window input; stored schedules are unchanged

## [1.2.739] - 2026-11-24

### Added

- A device's "Triggered by" table can turn it on for a time, from a motion sensor or a camera detecting a class, optionally only at certain times; durations are typed as hours, minutes and seconds.

### Changed

- Backup entries and Notification rules: on a phone, retention, databases, locations and the snooze switch are edited from a sheet that opens when the row is tapped
- Triggered by shows each device with its parent like the other device lists, every trigger can be edited (events and parts), and adding a device uses the common source selector.
- The Matter pairing panel no longer names another product in its help text
- Add device on a Matter integration uses its own fabric, says when it is not running instead of offering to create one, and calls the adoption tab Paired nodes
- The Build quick view of an automation, action or custom device now has Settings, Exporters and Last runs tabs; exporters and runs load only when their tab opens, and a run started by an automation names it instead of showing its id.
- The Admin UI hides its own Live entry when it is shown inside the viewer app
- A linked trigger can now also be limited to while a yes/no device (for example a daylight threshold sensor) is on or off, next to the time window.
- The on-for field of a linked trigger is capped at what the target device may be held on for
- The Customize Triggered by section stacks each trigger so nothing is clipped in the narrow pane, and its edits (action, time, active, events, add, remove) are saved together with Save and dropped with Discard.
- Durations (automation holds, timeouts and retries, notification grouping and cooldown, remote step delay) are entered as hours, minutes and seconds; camera choices use the device picker; backup retention, zone rename and per-node session caps are saved explicitly
- The remote source step-pause label no longer says milliseconds now that it is entered as hours, minutes and seconds.
- The device hero's 'On motion' toggle reads 'not read yet' instead of 'off' until the camera has been read.

### Fixed

- Automation editor: a fault code or button event on a Becomes / Is row is picked from the device's own list, and Is one of offers a multi-pick
- Deleting an automation, action, scheduler, script, device, location, zone, user, certificate device, archive footage or instance now keeps a loader on the row or in the confirm dialog until the action finishes, and shows a failure there

## [1.2.738] - 2026-11-22

### Added

- Notifier group members get an escalation and an event filter; a rule with several notifiers can be converted to a group
- A device's Customize tab has a "Triggered by" section for the devices whose events switch it; these linked triggers no longer appear under Build → Automations and show as a customization row under Build → Custom Device

### Changed

- Customize: the consumable remaining unit can be a distance
- Customize: the vehicle lock, vehicle climate and TV roles can be picked
- Adding a Matter integration after creating the fabric no longer fails with 'This provider has several kinds: name one'
- Device history: the outcome words follow the two stored outcomes.
- System, Data has a Retention tab that lists how long each addon keeps data and lets you change it
- A device-attention notification rule has a fault severity filter
- The Network addresses table shows its four role columns as icons on a phone

### Fixed

- A notifier group test is never skipped as already delivered, and the test panel lists every member's outcome (sent, skipped with the reason, failed with the error)
- A dismissed identity link now shows on the device page with a Relink button
- On a phone every table folds its columns to fit the screen, and an integration page keeps its header on one line: Config, Logs, Restart and Delete move into one More menu.

## [1.2.737] - 2026-11-22

### Changed

- Customize shows one Source device row per whole-capability link; the old source group row is removed.

## [1.2.736] - 2026-11-22

### Changed

- Rebuilt against updated dependencies.

## [1.2.735] - 2026-11-22

### Changed

- API explorer: every method opens on a valid prefilled input, and each cap method shows what it does

## [1.2.734] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.733] - 2026-11-21

### Changed

- The device quick modal opens on one section with the device card and the details together, and lets you rename the device and set its room and role in place

## [1.2.732] - 2026-11-21

### Changed

- Readings across the admin pages show at most two decimals, or the precision set in Customize

## [1.2.731] - 2026-11-21

### Changed

- Customize knows the whole-capability link kind (no visible change yet).

## [1.2.730] - 2026-11-21

### Changed

- The device quick modal opens on Device info, now its first tab

## [1.2.729] - 2026-11-21

### Changed

- Energy card strings: centre figures and the day's source split (en, it)

## [1.2.728] - 2026-11-21

### Changed

- Build sections: clicking a row of Automations, Actions, Schedulers, Code, Custom Device or Templates opens a quick modal with inline name and tags, the enable switch, recent runs and an Open button.
- The action editor offers the same steps as an automation's Then (except code), and a wait step takes one number plus a unit (ms, s, min, h).
- Customize: a Source device picker above a capability's readings fills every reading the chosen device exposes at once (power meter: power, energy, voltage, current); each reading can still be overridden.

### Changed

## [1.2.727] - 2026-11-21

### Changed

- An Alexa link with paused proactive updates and an unknown link status have their own labels in the export panel

### Changed

## [1.2.726] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.725] - 2026-11-21

### Added

- The automation editor offers Ping / reachability and HTTP request steps, and the run trace shows how many attempts a step took.

### Changed

- Automations can start on, or be conditioned on, a device fault: pick the device and which of its faults count (all of its faults are checked, not just the main one); a value on an enum field is picked from its options with a custom-value escape.
- The device quick-detail window has History and Actions tabs, using the same views as the device card

## [1.2.724] - 2026-11-21

### Changed

- Camera card: the Show zones switch only appears when the camera has zones
- Camera card: image-placed player layers (the zone editor) are routed into the picture's rect
- Notifier group editor: a member shows its target kind's name (Alexa Echo) instead of the raw kind id

## [1.2.723] - 2026-11-20

### Added

- Notification targets: a core notifier group can be added from Add target, with a member search and a per-member policy editor (when, fields, templates, priority, throttle) and a preview, and its row carries a core badge.

### Changed

## [1.2.722] - 2026-11-20

### Changed

- A camera embedded from the hub (viewer device sheet) now uses the camera card with a bounded history
- An embedded camera opens on its snapshot: go live from the stream picker, refresh, download and show detections
- An embedded camera waits for its device type before drawing, instead of flashing the generic card
- Device page: the camera stream panel offers Show zones, and live detection boxes line up on portrait and 4:3 cameras
- A discovered notifier that is already a target is shown as already added and cannot be picked again.

## [1.2.721] - 2026-11-20

### Added

- The notification rule editor can switch off the alert's own action button on a rule that fires on an alert.

### Changed

## [1.2.720] - 2026-11-20

### Added

- The notification rule editor offers a fault-code picker (the codes the integration declares, or free text) for device-needs-attention rules

### Changed

- A camera's device page shows its history inside the camera card, so the camera no longer has a separate History tab
- The device page's Config tab is now called Device settings.
- The automation Then list: + Step asks which kind of step first (no blank device-command modal), each step has an enable switch, and a Send notification step.
- The automation Run code step is a typed editor that completes ctx and vars and starts from a commented template, and the notification test panel offers only the text fields a target delivers

## [1.2.719] - 2026-11-20

## [1.2.719] - 2026-11-20

### Fixed

- Devices list fills its page, the Add device dialog keeps its logs and Save footer visible on the manual tab, and the device Overview no longer repeats the web interface link
- Add no longer offers an integration kind the system creates itself (the Reolink standalone-cameras integration)

## [1.2.718] - 2026-11-20

### Added

- The heat pump's Customize tab offers Electrical power and Electrical energy sources

## [1.2.717] - 2026-11-20

### Changed

- Auto tune labels the NVIDIA GPU (CUDA) accelerator and its estimated hardware class

## [1.2.716] - 2026-11-20

### Added

- Recording band editor labels for the battery range.

## [1.2.715] - 2026-11-20

### Changed

- Logs has an Events section: a live and recent system event stream with a category picker and custom pattern, kept in the URL

## [1.2.714] - 2026-11-20

### Changed

- New Crop camera in Build-your-self: pick a camera and draw the section to show on its snapshot, with 16:9, 4:3, 1:1 and free ratios; an existing crop camera reopens the same editor

## [1.2.713] - 2026-11-20

### Changed

- Battery details strings (English and Italian) for the device page battery popover.

## [1.2.712] - 2026-11-20

### Changed

- Energy card strings for the day selector and the centre circle (en, it)

## [1.2.711] - 2026-11-19

### Changed

- API explorer groups methods into collapsible macro groups with counts, de-emphasises the call type, and fills the input through typed controls (device picker, selects, bounded numbers, switches)
- Automation editor: a run's values and errors now show inside the When rows and Then steps, not in a separate box; adding a Then step no longer crashes the page
- Logs: the Watch tab is merged into Diagnostics — one list of log channels grouped by addon, with a camera picker per channel

## [1.2.710] - 2026-11-19

### Changed

- Settings save bar sits on an opaque surface (shared library bar), no longer see-through over the form

## [1.2.709] - 2026-11-19

### Changed

- Device quick detail scrolls when the card is taller than the window.
- The integration page switches every row through the registry; the fixed-row exception is gone
- Device cards: new On motion label (English and Italian).

## [1.2.708] - 2026-11-19

### Changed

- Automation and action run detail lists every condition with what it read against what it expected, shows a failed step's real error in an alert box, and shows one row per run when a hold pending row and its run were both recorded.
- The composition editor no longer has an Edit remote button; a command served by the device remote links to the device page, where the remote is edited.

## [1.2.707] - 2026-11-19

### Changed

- Back in Build-your-self returns to the list after opening an automation, script, action, scheduler or composed device editor
- The new composed device / helper picker has a search field, focused on open, that filters the templates across sections
- A composed media player whose commands are served by its remote shows them as such, with an Edit remote button, instead of as commands without a source
- Device quick-detail modal is taller with a single scroll area, and the device's web interface is a base card in the device info.
- Automation editor: a quantity condition's unit select no longer overlaps the For select, and a row's move / NOT / remove controls wrap together.
- Creating a Camera grid now ends on the engine's own cells editor, so the cameras are placed at creation; Done opens the device.

## [1.2.706] - 2026-11-19

### Changed

- Renaming a composed device in the block editor refreshes the lists without a page reload

## [1.2.705] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.704] - 2026-11-19

### Changed

- Pipeline: switch each step off, on or opt-in for the cluster (new Cluster → Pipeline tab, which shows the cluster step tree), per node (in the node step tree) and per accelerator (in the step panel of the accelerator), with the effective result and the level that turned a step off; the Load balancing view is unchanged.

## [1.2.703] - 2026-11-18

### Changed

- Device quick-detail modal opens on the live device detail and has one Open device page button in its header
- The device quick-detail modal now shows the same device detail as the viewer app (hero, consumables, History from the card) and no longer has a separate History tab.
- The node device table and load overview name the no-gpu-device reason when OpenVINO sees no supported GPU

## [1.2.702] - 2026-11-18

### Changed

- The node's accelerator table shows 'detection off' for a device whose object detection is switched off, with the reason in the load overview (D1065).
- Add device inside an integration no longer offers new integrations to set up: it lists only that integration's own devices, scans the network only for LAN integrations, and says why when the scan is unavailable
- Add device inside an integration shows the network scan only when that integration's provider says it finds devices that way

## [1.2.701] - 2026-11-18

### Changed

- Pipeline step matrix marks a cell whose model is a stored pin (ovr) instead of showing it like the hardware default

## [1.2.700] - 2026-11-18

### Changed

- The Integrations page shows only a Scan network button with a pill counting devices found in the background; they are reviewed inside the scan modal

## [1.2.699] - 2026-11-18

### Changed

- A device's Hardware tab lists its linked devices — the PoE port that powers it, or another integration's record of the same device — with Confirm, Dismiss and Unlink; a Customize row a link added says so.
- Customize: a row added by a device link shows an Active toggle instead of a delete

## [1.2.698] - 2026-11-18

### Changed

- Translations for the workload card's uptime and RAM gauge.
- Siren card strings in English and Italian: Stop, Sound for, durations, plays and Sound on motion.

## [1.2.697] - 2026-11-18

### Changed

- A device that refuses a change shows a translated message.

## [1.2.696] - 2026-11-17

### Changed

- Rebuilt against updated dependencies.

## [1.2.695] - 2026-11-17

### Changed

- The unused vacuum and mower Map badges are gone
- Adds the Restart / Riavvia label for the plug card's power-cycle button.

## [1.2.694] - 2026-11-17

### Changed

- New System → API explorer tab: search every method the hub serves, see its input schema, run it with your session (mutations ask first) and copy it as curl; /system/api-explorer?method=… links straight to a method.

## [1.2.693] - 2026-11-17

### Changed

- Rebuilt against updated dependencies.

## [1.2.692] - 2026-11-17

### Added

- A workload device's role (VM, container, LXC, app, host) can be picked in Customize

### Changed

- The device page of a workload shows its card: state, actions, resources, image, ports, addresses and the host
- Build-your-self offers Camera grid and Terminal camera blocks; the Camera grids page is gone, recreate old grids as blocks.
- Archive Review says why when the track read fails instead of leaving the zone and face / plate filters silently empty; Library → Exports declares its ?camera= filter, so switching to another Library section drops it.
- The command picker no longer offers 'sound the siren N times' for a siren that counts no plays (Hikvision); it still does when the play counts could not be read
- Automations no longer offer Turn on / Turn off / Toggle for a switch that only reports its state (a PoE port seen only through an API key).
- The device page's power menu hides power on / off when the linked switch only reports (D1058)
- Device Info → Hardware lists the identifiers the device's provider declared, read-only.

## [1.2.691] - 2026-11-16

### Added

- Notification rules carry tags: set them in the rule editor, then filter and group the rules list by tag like Build-your-self

### Changed

- The integration form shows no Test button for an integration that has no connection test
- Archive is now Overview + Cameras: pick a camera in the header and review it with the player beside the window's events, the timeline below with zone, face/plate and debug filters, one lane per clip source; exports moved to Library → Exports.
- Archive Review: compact event rows with a size slider, class chips and every filter in one bar above the timeline.
- Archive Review: event rows are selectable for bulk delete, sources loading or failing are said, a zone filter counts the events it could not check, and old camera links open the matching view; Library → Exports filters by camera.
- Terminal page: Terminal devices and Node shells are separate tabs; a node's shell opens only when you open that node and closes when you leave it.
- Node shells counts each node's running shells and lists them, whoever opened them, with a Close; a failed close is shown, a node without Terminal says so, and a page restored from the back/forward cache returns to Open shell.
- System → Settings no longer lists addon settings tabs; each addon's cluster settings moved to its page (Pipeline streaming/recording/semantic search, History retention, Nodes metrics), the rest stay in the addon's settings dialog
- Pipeline → Settings → Faces draws the face-suggestion refresh interval; an addon's settings dialog leaves out the role pickers drawn on Roles & nodes and links there
- Every notification rule kind (summaries, timelapses, calendar events) has a Tags field; every Rules area filters and groups by tag, and All names a kind whose list failed instead of looking empty

## [1.2.690] - 2026-11-16

### Changed

- The global search now also finds automations, scripts, schedulers, actions, templates and custom devices by name or tag, and opens the one you pick in its own editor.
- Device Interactions show who an exporter acted for.
- Logs: the export moved into the shared log stream; the destinations table always shows an icon and a label in Kind and keeps the On toggle aligned
- Recordings is now the Archive: one overview of footage, event storage, exports and per-camera health, and a page per camera with Review, Events, Exports, Health, Space and Settings; Library no longer has an Events tab.

## [1.2.689] - 2026-11-16

### Changed

- Force delete of a storage location moved into the delete dialog, behind a second confirmation
- The embedded device card fills the viewer sheet and scrolls only inside its History overlay

### Fixed

- Notification toasts have an opaque background

## [1.2.688] - 2026-11-16

### Changed

- Rebuilt against updated dependencies.

## [1.2.687] - 2026-11-16

### Changed

- Build your system: tags are now edited in one shared Quick edit dialog (row action, and right after a new item is saved) instead of inside each editor, and every editor is an in-page section with a pinned header and footer

## [1.2.686] - 2026-11-16

### Changed

- Rebuilt against updated dependencies.

## [1.2.685] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.684] - 2026-11-15

### Added

- Logs page: an Export button downloads the logs of chosen components and devices over a time range as NDJSON

### Changed

- Automations, scripts, actions, schedulers, templates, custom devices and devices can carry tags: edit them in each editor, filter and group each list by tag, rename or remove a tag from the filter menu

### Fixed

- The Add device link to an integration is built with the shared integration page address

## [1.2.683] - 2026-11-15

### Changed

- Integration editor: the account sign-in buttons (Sign in again, Sign out) now reach the integration for an existing instance

## [1.2.682] - 2026-11-15

### Changed

- Template editor strings for parameter pickers and the resizable value dialog (en, it)

## [1.2.681] - 2026-11-15

### Changed

- Device History tab shows grouped charts and a per-chart unit switch

## [1.2.680] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.
## [1.2.679] - 2026-11-15

### Changed

- Device template fields show the shared catalogue of filters, functions and variables in English and Italian.

### Fixed

- The admin UI build resolves the device-template catalogue subpath, so the template editor loads.

## [1.2.678] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.677] - 2026-11-15

### Changed

- Customize lists the weather station readings

### Removed

- The device page no longer shows a separate Consumables section under the hero card; consumables are in the device card (chip and popover).

## [1.2.676] - 2026-11-15

### Changed

- Device card History and Interactions: single page scroll in the embedded card, exact time and details on each interaction, per-point chips

## [1.2.675] - 2026-11-15

### Changed

- Admin search uses the same matcher as the device picker, so a typo in a parent name or other keyword matches.

## [1.2.674] - 2026-11-15

### Added

- The Terminal page opens a full-page server shell for a node, and shows why a node has it turned off.

## [1.2.673] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.672] - 2026-11-14

### Changed

- The automation device-event trigger now offers the events the selected device declares (and says so when it declares none), and the command picker joins the shared action block.
- The device-event trigger picks its device and event in the shared source selector.

## [1.2.671] - 2026-11-14

### Added

- Weather stations are labelled in the device list and open on the station card.

## [1.2.670] - 2026-11-14

### Added

- Customize: a thermostat can link a room temperature and humidity sensor
- Notification rules editor can now target a storage location's drain progress and completion events (#538).

### Changed

- Build page: New script now opens the editor, automations no longer appear (or count) under Code, and the Templates tab shows its count.

## [1.2.669] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.668] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.667] - 2026-11-14

### Changed

- Automations from a template: one card per button with its events and actions as one-line entries, Add event / Add action, and the same device picker everywhere
- Automations from a template: the events of a button are one field that picks the device, its part and the event, several at once
- Template forms: the built-in templates end with an optional "Only when" schedule window, edited with the automation editor's time fields
- A template's actions are one field: a list of entries, each "action · devices", added and edited through the device picker
- A template's When and Actions fields hold the automation's triggers and steps; an action can go to all devices of a type in a room

## [1.2.666] - 2026-11-14

### Changed

- The hub device type is no longer offered in type pickers or device labels.
- The device embed card switches device and token without reloading the page.

## [1.2.665] - 2026-11-14

### Changed

- A container's child reads as its part or primary; 'adopted' is said only under a hub, NVR or gateway

## [1.2.664] - 2026-11-13

### Changed

- A template action that names its devices is one Command field: the dialog picks the command and the devices together.

## [1.2.663] - 2026-11-13

### Changed

- Translations for the update card's install steps
- The device page draws a simple sensor in the shared device card, like every other card.

## [1.2.662] - 2026-11-13

### Changed

- The device command dialog uses the shared device picker, filtered to devices that offer the command.
- Table icons use a tooltip: a kind icon names the kind and its provider, a linked instance says who it sends through, and a second badge is hidden when it would repeat the same icon.

### Fixed

- The automation Device command dialog keeps its header and buttons fixed, scrolls each column on its own, and shows the command's parameters below the columns instead of over the device list
- English and Italian text for the new lock, alarm, humidifier, valve, siren, pet and weather device cards.
- English and Italian strings for the new device cards (button, update, script, automation, control, event, image, notifier, gateway)
- A cluster update explains a server install that stalled or hit its time limit.

## [1.2.661] - 2026-11-13

### Added

- Build → Templates now holds remote and automation templates: author them with inputs, create automations from a template by filling only its inputs, save an automation as a template, and convert a template automation to a free one.

### Changed

- Add target lists every kind with its icon and opens the form on the one you pick; email's Send with offers Create new for a Google account or SMTP relay; the editor sends a test with the unsaved values
- Notification targets: the test button reads Send test message and says it delivers a real message to the destination typed; each row shows a small badge of the instance it links to (an email target's Google account or SMTP relay), named on hover; a relay a target still names by its old pin counts as in use
- Labels for the new Energy system device type
- The Energy system device shows its energy-flow card on the device page

## [1.2.660] - 2026-11-13

### Added

- The device card History view has Italian and English labels for actuations
- The automation editor offers a heat-pump circuit as a list of the circuits the heat pump reports

## [1.2.658] - 2026-11-13

## [1.2.657] - 2026-11-13

### Changed

- A button's card shows the notice its events share, such as a hint that the controller does not send these presses yet

## [1.2.656] - 2026-11-13

### Changed

- Device page, search, locations and helper templates use the device's role icon, and the Locations tables now draw the shared type icons too (a hub is a network glyph, a climate device a thermometer); the device header and the Locations rows no longer say Online, only Offline

## [1.2.655] - 2026-11-13

### Changed

- Customize offers the switch role On/off light (switch-light) for a relay that drives a lamp
- The light group's member picker offers relays whose role is switch-light.

## [1.2.654] - 2026-11-12

### Changed

- The device card page opened by the viewer draws the card bare on a transparent page, so the viewer's sheet frames it
- The heat-pump and water-heater device pages show the new device card.

## [1.2.653] - 2026-11-12

### Changed

- A device command step reads as one sentence with a Change button; the device modal picks it by device or by action, lists only the commands every picked device offers, and asks the command's settings before Confirm
- A selected remote button no longer pops the command picker: an unfinished binding shows a Choose row, and a call the vocabulary cannot name stays read-only until Change
- Strings for the sensor card's state corner and for a control that could not be set (English and Italian)

## [1.2.652] - 2026-11-12

### Changed

- A cover's Customize role selector offers the cover kinds (blind, shutter, awning, curtain, garage, gate, door, window)
- The Kind column of an instances table shows the provider icon when the addon declares one.

## [1.2.651] - 2026-11-12

### Changed

- Creating an integration whose kind brings devices leaves the id to the hub, so it is no longer refused
- The remote editor gets a Learn button for IR transmitters that can learn a code
## [1.2.650] - 2026-11-12

### Changed

- On the device page, a media player with a known volume sets it with a slider; an unknown level, or volume up and down only, keeps the minus and plus buttons
- A notification rule shows how many seconds to group its notifications.

## [1.2.649] - 2026-11-12

### Changed

- The device page shows the new card for washers, dryers, dishwashers, media players, robot vacuums and lawn mowers
- The device page keeps a dishwasher's options, delayed start and care reminders under the card
- A new integration is prefilled "<provider> - Home" (editable), including one found on the network.
- Testing a new instance of a provider with several kinds (an Alexa Echo) tests the kind being created; the many-choice hint line is gone

## [1.2.648] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.
## [1.2.647] - 2026-11-12

### Changed

- Automation editor: a 'A button or device fires' row picks the device, then the button and the event it declares

## [1.2.646] - 2026-11-12

### Added

- The automation editor offers "Stop the run", "Set variables" and "Continue if this step fails"; a failed step the run passed over is shown red in the run trace
- Automations: a Choose step in the action list, with branches read top to bottom and an optional Otherwise list; a run shows which branch ran and its steps
- Automations: a Wait until step in the action list (condition, timeout, what to do when it runs out); a "started by" row inside a stop condition, a Choose branch or a Wait until now gives the trigger rows their ids
- Automation editor: an "At the same time" step runs up to five commands, actions or waits together; each one has its own row in the run trace
- Automation editor: a Repeat step (a count, while/until a condition under a maximum, or once for each device); the run shows how many rounds ran and why the loop ended
- Automations: inside a repeat over devices, a command step can run on the device of each round and offers the commands all the listed devices share
- Automations: block steps (choose, repeat, at the same time, wait until) can be placed inside a branch or a repeat, one level deep; the run view shows their steps
- Automation editor: a 'A button or device fires' row picks the device, then the button and the event it declares
- A notification rule on a button or remote offers the events that device declares, under their readable names

### Changed

- Token view links, Log watch and the automation device fields (event source, command target, scene cameras) use the device search picker
- The page of an event device (a remote, a button) lists each button with its labelled presses, and the last event names its button
- The device page and the device embed show the new cover, light, fan and heater cards

## [1.2.645] - 2026-11-11

### Changed

- Customize: the role of a provider-spawned accessory device (e.g. a Home Assistant cover) is now editable, like its name.
- Customize offers the heater and fan roles on a switch and the climate roles (thermostat, AC, floor, radiator, heater, heat pump circuit) on a climate device; a composed heater can no longer be created, a switch with the heater role replaces it.
- Customize labels for the fan-control card and its oscillation-axes section.
- The fan preset editor sets speed, preset mode, direction and each oscillation axis directly, and Customize lists a fan’s axis links under their own section with readable titles.

## [1.2.644] - 2026-11-11

### Added

- Automation editor: a 'Time is' condition with its window (clock time or sun event with an offset) and weekdays; a sun-based window is refused at save when the site has no location.
- Automation editor: the "Started by" condition picks among the automation's own trigger rows, in the rules and in a step's condition
- Automation editor: a step argument can insert the device, the old value and the new value of a "device becomes" trigger

### Changed

- The shared device card follows the signed-in user's real device permission instead of assuming admin; inside the viewer it drops its duplicate name and is centred at a readable width on desktop
- The shared device card asks the hub whether the signed-in user may command THIS device (instead of assuming admin) and disables its controls with the reason when not; inside the viewer it drops its duplicate name and is centred at a readable width on desktop
- The "Started by" condition is offered only inside an automation, not in a standalone action list or a scheduler

## [1.2.643] - 2026-11-11

### Changed

- Automation editor: each WHEN block draws its rows on a coloured rail of its own, so sibling and nested blocks are told apart; move arrows at an edge stay disabled and say why; the Ungroup button is gone.

## [1.2.642] - 2026-11-11

### Changed

- Device page and embedded device view show the new device card for plugs and climate devices
- Adding a target, relay or log destination opens the New Integration dialog with provider icons; ticking several Echoes creates one Alexa target per Echo in one confirm.

## [1.2.641] - 2026-11-11

### Changed

- Automation row types take their name and description from one catalogue; the type list shows the same wording everywhere.
- Automation editor: Add row, a row's new Change type control and a step's Only if open a searchable condition picker; events are shown disabled, with the reason, where they cannot be used.

## [1.2.640] - 2026-11-11

### Changed

- An integration's page says "<addon> is not running: start it first" under its On/Off switch when the switch is refused because the addon is down
- The device page offers a History tab only when the device has recorded history; a gateway no longer opens an empty one

## [1.2.639] - 2026-11-11

### Changed

- System → Terminal is one table: the Nodes card and the legacy-cameras list are gone; a node without Terminal is offered disabled, with the reason, and legacy cameras are adopted with one button
- The On/Off switch of an instance whose addon is not running is disabled and says "<addon> is not running: start it first"
- System → Terminal: the page header explains what a terminal is for, and the table no longer repeats a title

### Removed

- Removed the Hub device hero and the Hub discovery panel on the device Overview tab; Hub devices are retired

## [1.2.638] - 2026-11-11

### Changed

- System → Settings no longer repeats sign-in and connection settings that already live on their own page.

## [1.2.637] - 2026-11-11

### Changed

- New chrome-less /embed/device/<id> page that draws one device's card through the signed-in session
- Automation editor: a hold control (for N s, held or stable ± tolerance) on device and expression conditions, and a Becomes picker with thresholds and ranges
- A running fixed builtin switches through the one instance switch; the hub flag is written directly only while its addon is down

## [1.2.636] - 2026-11-10

### Changed

- Summary, timelapse and calendar-events editors now have per-target settings (text, priority, picture, schedule) like the notification rule editor

## [1.2.635] - 2026-11-10

### Changed

- Device fields in settings forms use the new device → value picker, with search, filters and live readings
- Nodes and Addons follow the hub cluster-update job (preview, confirm, step list) instead of updating each node from the browser.
- The notification rule editor's per-target panel offers the notifier's own priority levels, the picture kind and a no-buttons switch.
- The device page and its hero follow the child a container declares as its primary
- Admin UI: Authentication, Connectivity, Remote Access and TURN Servers each show one provider table (Remote Access tunnel state and Start/Stop are in the rows; the Calendars legend links to Connectivity instead of repeating the source switch)
- The device page and its hero follow the child a container declares as its primary
- The device hero card drops the Power, Supply and cover rows: the scene is the on/off, commands sit beside the animation, and history, consumables and the power source are buttons at the card foot

## [1.2.634] - 2026-11-10

### Changed

- The rule editor opens each selected target to its own texts, priority, schedule and options, and shows only the fields the selected targets can deliver, naming the targets that drop each one.

## [1.2.633] - 2026-11-10

### Changed

- Notification texts (the shipped-sentence catalog) stay plain text with their variable chips: the device-value picker only appears where the hub renders device values
- The mosaic caption and the timelapse preview caption stay plain text with their variable chips: no device-value picker where the hub fills variables only
- Automation editor: rows and blocks in WHEN and IF move up and down, nested blocks collapse to a one-line summary, the Ungroup button is labelled, and the per-block warnings inside the tree are gone: a WHEN that cannot run is still explained beside the disabled Save, and a step's IF that can never be true now shows one non-blocking note under its tree.

## [1.2.632] - 2026-11-10

### Changed

- Free-text action arguments and notification texts take device values: pick a device and a field to insert it, see it as a chip, and get the hub's verdict under the field; the expression box of an automation condition now autocompletes the names it binds

## [1.2.631] - 2026-11-10

### Changed

- Notification rules and buttons now pick an existing Action instead of authoring steps; the notification Sequences tab is gone (a rule's steps move to Actions automatically).
- A rule can open a new Action that already presses the alarm panel

## [1.2.630] - 2026-11-09

### Changed

- The device page passes the device type when it resolves which child a container stands for

## [1.2.629] - 2026-11-09

### Changed

- An action step has an Only if toggle with the automation condition editor and an Otherwise list

## [1.2.628] - 2026-11-09

### Changed

- The device page draws its hero from the hero model: an animated scene, state and power chips and the controls of the device's own caps; devices the model does not cover yet keep the previous hero.
- The device page draws its hero from the hero model (layout A), live through the device state, dropping the duplicated power strip
- The device detail hero, History and runs are one props-only module (DeviceDetailModule) that the admin page mounts directly
- Device hero card: countdown with Stop and run again for a timed run, speed dial for a fan, end clock time on appliances
- Device hero: an AC no longer repeats its power in a second row, and a device with only tiles or facts is drawn by the hero
- The heat pump card lists every circuit with its own label, a power row with the instantaneous COP, and a System group of mode selectors

## [1.2.627] - 2026-11-09

### Changed

- The add-integration wizard reads its create form from the one instance door
- An unknown integration switch is no longer drawn green; a fixed builtin switches without its addon
- Integration page: Config opens the shared instance editor (name, test connection, sign-in) instead of a second form
- Integration page: a fixed builtin switches like every other integration, and a switch the addon could not answer shows Unknown instead of a stale on/off
- An integration whose addon is not running can be deleted, and a fixed builtin can be switched on while its addon is down.

## [1.2.626] - 2026-11-09

### Changed

- The account sign-in paste hint asks for the address the browser stopped on, or only its code
## [1.2.625] - 2026-11-09

### Changed

- The Calendars page lists every imported calendar with an on/off switch, so a calendar can be switched off and back on without leaving the page

### Fixed

- Calendars page joins calendars to their switch by the owning record, no longer shows an enabled waste calendar twice, and says when the switches could not be loaded
- Remote: edit the layout inside the remote modal, one colour-keys set with optional letters, Samsung layout with source and app rows, and a default-emitter choice for infrared sources

## [1.2.624] - 2026-11-08

### Changed

- The new-integration wizard creates through the one instance door, so the hub gates the create on the connection test and the discovery candidate is kept on the integration
- Deleting an integration on its page goes through the one instance door

## [1.2.623] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.622] - 2026-11-08

### Changed

- Remote customize: browse the Flipper-IRDB library and import a remote's buttons

## [1.2.621] - 2026-11-08

### Changed

- Customize tab: a Power source or Running row shows which device it reads, is edited through a pencil, and the formula editor opens on the stored source instead of null; the table fills a phone's width.
- Remote control: the Customize row's pencil opens the layout editor directly; a selected button shows what it does, its transmitter and its code (infrared timings or the capability call) with a copy button; a source can be an infrared code.

## [1.2.620] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.619] - 2026-11-08

### Changed

- The Remote button shows a remote-control icon.

## [1.2.618] - 2026-11-08

### Changed

- The Remote editor has a Sources section: declare channel numbers and button sequences (from bound buttons only), reorder them, and set the pause between steps; mistakes show next to the field.
- The remote shows a Sources key that opens a picker of the declared channels and inputs; a remote with no sources hides it

## [1.2.617] - 2026-11-08

### Changed

- Editing an integration no longer sends its on/off switch as a form value.
- A notification target's owner shows the user name instead of an id.
- The Settings page shows the server settings form on a hub without addons.
- The storage Add dialog is titled and named after the kind it adds, the default name follows the kind you pick until you type your own, and only the selected provider's section shows.
- The calendars tab no longer shows 'No calendar sources installed' under a populated list, the storage Add dialog is named after the kind it adds, the Settings page shows the server settings form on a hub without addons, and a notification target's owner shows the user name instead of an id.
- The Customize running-state form pre-fills a media player's power threshold with its own faster dwell defaults

## [1.2.616] - 2026-11-08

### Changed

- Removed the unused 'assumed' media player labels from the translations.

## [1.2.615] - 2026-11-08

### Changed

- Notification rules: the delivery settings now live in the Notification section.
- Timed run: Stop and Restart labels (en, it).

## [1.2.614] - 2026-11-08

### Changed

- The addon settings panel reads and writes through the scoped settings only; the integration surface and the settings forwarding are gone.
- Automation expression bindings to a device now carry the owning addon, so two addons sharing a stable id no longer resolve to the wrong device.

## [1.2.613] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.612] - 2026-11-07

### Changed

- A heater, fan or fountain composed on a plug gets a Running row in Customize with a Follow the device's switch toggle

## [1.2.611] - 2026-11-07

### Changed

- Local access, the Terminal configuration and the passkey relying-party card read their own scoped settings form instead of the retired addon-level one
- A device that a camera can link (a light, a sensor, a switch) now shows the cameras on its Customize tab, so you can tick which cameras link it without leaving the device.
- The passkey relying-party card says the addon did not answer when it is unreachable.
- The generic addon settings panels read and save the addon's scoped settings (per capability and scope) instead of the addon-level form; an addon that cannot be asked now says it is not available.

## [1.2.610] - 2026-11-07

### Changed

- A system-event notification rule now picks any combination of when it starts, when it clears and on a schedule on one screen, with one switch for a notification per category and a Send the summary now test

## [1.2.609] - 2026-11-07

### Changed

- Customize threshold overrides gain a Samples field: consecutive readings needed before the state changes

## [1.2.608] - 2026-11-07

### Changed

- Customize change dialog: the source, the threshold fields and the proposal with Apply sit in one compact card, so editing an existing source works on a phone
- Backup texts no longer mention config.yaml; the key rotation hint names the mounted master key path

## [1.2.607] - 2026-11-07

### Changed

- Authentication, Settings and the first-login server name read and save the server name and sign-in policy through the system-config bootstrap form actions

## [1.2.606] - 2026-11-07

### Changed

- The placement board refreshes the scoped settings it reads after a save, no longer the retired addon-level query

## [1.2.605] - 2026-11-07

### Changed

- A Camera grids page lists, adds, switches and deletes grids
- The node roles tab saves through the scoped settings API; the placement board reads the same values.
- Terminals are now instances on the Terminal page: the list is kept as records, migrated in place with the same ids and cameras

## [1.2.604] - 2026-11-07

### Changed

- The cluster roles tab reads and writes the orchestrator cluster settings through the scoped settings API.

## [1.2.603] - 2026-11-07

### Changed

- Notification settings and the cluster recording, events and roles pickers use the scoped settings API

## [1.2.602] - 2026-11-07

### Changed

- Waste sources use the shared Calendars list, with a Fetch now button on each source row
- Notifications > Targets is the shared instances table (with the owner column and a test-send action); the bespoke target page and its dialog are gone, and Duplicate with them
- AI profiles use the shared instances table, with the model and provider parts in the edit dialog; the other AI pages read profiles from the instance model.
- Network → Mesh Networks is the shared instances list; the join, leave and log-in controls and the live status sit in the tailnet's editor
- The Storage page is the instance table: each location is a row with its capacity and state, edited in one dialog, with the forced delete as its own confirmed action
- Identity → Authentication lists the sign-in connections in the shared instances table
- The Calendars page gets a Fetch all now action in its header; the per-addon settings button is gone

## [1.2.601] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.600] - 2026-11-06

### Changed

- The new-integration form tests the draft through the integration's own Test (one test method for every integration)
- Customize lists a built device one row per field, grouped by capability, with the state of each source (to fill, bound, not answering, missing), clocks under Advanced, and a keyed item such as a filter as a small form
- Picking a source in Customize uses the shared device-to-value picker: devices and values that do not fit are no longer listed, and a transform plus a preview sit beside the pick
- Customize: Fill from device proposes a fitting value per field, and the picker offers only values whose unit fits (a minutes value is no longer offered for a percent level); fits as is / convertible wording
- Customize: a source in another unit than a consumable level (hours, minutes) is offered as convertible and the operator enters the scale; a battery percent fits as is
- Instances tables take row actions and an operator-typed id on create, and the Matter pairing code is a tab of the Add device modal

## [1.2.599] - 2026-11-06

### Changed

- Fountain wizard no longer asks for the drink counters; a consumables list the card cannot edit shows Custom instead of Unreadable
- The broker picker of an instance link honours a disabled field and offers an empty choice for an optional link
- Removed the broker-select field type; every broker link is now an instance-select field on the one link primitive
- The integration on/off toggle switches the instance through integration-instances

## [1.2.598] - 2026-11-06

### Changed

- The exported-devices list opens full page and a row click no longer leaves for the device; Add device rows lose the leading dash and name the container they sit in.

## [1.2.597] - 2026-11-06

### Changed

- Instance pickers of settings forms use the broker picker (default pick, create in place) for broker links, and notification targets keep their first-broker default and device-based name
- Connectivity → Calendars is a list of calendar instances with an Add calendar action

## [1.2.596] - 2026-11-06

### Changed

- Add device: a candidate whose integration cannot create a device now says so, and a failed lookup shows its error, instead of an endless spinner.

## [1.2.595] - 2026-11-06

### Changed

- The Customize tab shows every extension slot a device hosts from the slot table, not from a camera check
- The Add device modal of an integration that adopts devices and can also scan the network now keeps its full adopt list and adds the network scan above it; a board found by both is listed once, and the modal waits for the scan answer before drawing either.
- Creating a broker from a picker or the wizard uses the same instance dialog as the function page
- Broker pickers (Matter commissioning, notification targets, broker create) offer only brokers that are on, configured and working, and keep the chosen one visible with its state.
- Update all nodes now updates the hub first and waits for it to run the new version before touching agents; if the hub step fails the agents are listed as not attempted.
- The Update all nodes hint now says the hub is updated first, then the agents.

## [1.2.594] - 2026-11-05

### Changed

- Add device hides the Enter parameters tab when the provider refuses manual creation for that integration

## [1.2.593] - 2026-11-05

### Changed

- The integration page has one Add device button: boards and devices found on the network, a scan scoped to the integration and the manual form live in one modal.
- Deleting a device in the Devices and integration tables shows a Removing… row until the removal has completed, and reports a failure with a toast

## [1.2.592] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.591] - 2026-11-05

### Changed

- Signing an existing account in again from its edit dialog now keeps the region already stored on it instead of falling back to the default

## [1.2.590] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.589] - 2026-11-05

### Changed

- Connection lists (Brokers, Exporters, Email, TURN, Remote Access, Logging, Training) show one row of provider pills with no All pill; Add moves to the page header

## [1.2.588] - 2026-11-05

### Changed

- Rebuilt against updated dependencies.

## [1.2.587] - 2026-11-05

### Changed

- An integration's configuration form is its instance record

## [1.2.586] - 2026-11-05

### Changed

- Device History tab shows an appliance's runs panel and run bands on the power chart (Italian strings added)

## [1.2.585] - 2026-11-04

### Changed

- Connectivity → Exporters is now one table like Email and Brokers, with a Devices column that opens the devices each export target publishes.

## [1.2.584] - 2026-11-04

### Changed

- The Customize tab is one table: linked actions are rows, lists show their items, and linked devices stay a separate table on cameras only.

## [1.2.583] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.582] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.581] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.580] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.579] - 2026-11-04

### Changed

- Exporter pages show and change exposure per export instance instead of every instance at once, with new strings for the instance states

## [1.2.578] - 2026-11-04

### Changed

- Broker connections (Home Assistant, Alexa, Matter, Google, MQTT, SMTP) are created and edited in the same instances dialog and table; the old broker manager is gone
- The device Customize tab is one table: event and extension rows show their last event or configured summary and source, and other fields and linked devices are rows of that table instead of blocks below it
- New Training providers page lists the cloud training accounts as an instances table, reached from the Training page's Providers tab
- Broker integration pages count their connections from the same list the table shows, and no longer repeat the Connections heading, the Activity panel or an empty Settings block

## [1.2.576] - 2026-11-04

### Changed

- Connection lists offer a kind picker on Add, an interactive sign-in or connect action, the provider's own status word and a restore under the old id, when the provider declares them

## [1.2.575] - 2026-11-04

### Changed

- Rebuilt against updated dependencies.

## [1.2.574] - 2026-11-03

### Changed

- System logs page: filter to the viewer app's own lines
- The alarm profile bar uses the surface background

## [1.2.573] - 2026-11-03

### Changed

- The remote grid shows an icon for every key, with its name as tooltip and accessible label, from the shared role vocabulary
- Customize tab: one sectioned table of every customization the device offers (value and source, edit and remove per row, a picker to add), a missing power-source title, and no more incompatible values in the source picker

## [1.2.572] - 2026-11-03

### Changed

- Logs → Destinations and the other connection lists are one table with provider filter pills, and a provider that allows several instances can always add another

## [1.2.571] - 2026-11-03

### Changed

- Customize running: the scalar dialog proposes a running threshold and dwells from the device's power history, with an Apply button; nothing is saved until Save.

## [1.2.570] - 2026-11-03

### Changed

- A remote attached to a built media player now gives it the media-player commands, and the appliance and heater creation templates are removed.
- Debug layers: switches to turn off the outlines and the top layer, and the header's compositing styles

## [1.2.569] - 2026-11-03

### Changed

- The installed iPhone app no longer blurs the header under the status bar

## [1.2.568] - 2026-11-03

### Changed

- The debug-layers mode can be turned on from the menu, for the installed app

## [1.2.567] - 2026-11-03

### Changed

- Adopt devices: a candidate's model and id now sit under its name instead of shortening it
- Remote configure: selecting a button shows its own action in plain words (target device and command), with Test and Clear
- The remote used from a device no longer prints group names such as Numbers or Volume; they only appear in the layout editor
- Opening the admin with ?debugLayers=1 outlines and labels every layer near the top of the screen (fixed, sticky, blur, opacity) and shows the safe-area insets, to track down the blurred mobile top bar
- The remote used from a device no longer prints group names such as Numbers or Volume; they only appear in the layout editor
- The device hero no longer links to the remote layout editor (it stays on the Customize page)
- A built device's Customize tab now shows the same lists as a native device of its type, helper devices included; removing the last facet leaves the device naked instead of being refused.
- A sensor's page no longer repeats its own reading in a second Power line under the hero
- One creation dialog: a Device section creates a naked device (a heater with its plug, a media player with its commands when the source has them) and the appliance tile is gone; removing a composed device's last facet keeps the device

## [1.2.566] - 2026-11-03

### Changed

- Rebuilt against updated dependencies.

## [1.2.565] - 2026-11-03

### Changed

- Infrared TVs get a Remote button on the device page, a per-button command panel with Test in the remote editor, layout edit shortcuts, readable binding targets and Samsung BN59-01315 and Hisense ERF3 layouts
- Remote Access lists tunnels as records with a separate Start/Stop control per provider.
- Toasts over the top bar are no longer blurred on iPhone

## [1.2.564] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.563] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.562] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.561] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.560] - 2026-11-02

### Changed

- A notification target is no longer named after an optional discovered picker such as the email relay.
- Logs → Destinations and Connectivity → Email: every instance row gets its own on/off switch (an off row reads one neutral Off badge), a Restart action and the provider's Logs / Events under the list.
- TURN Servers lists every provider in one table with per-row switch, test, restart and activity
- The pet fountain composition preset has an optional pump cycle group and maintenance cadence groups

## [1.2.559] - 2026-11-02

## [1.2.558] - 2026-11-02

### Changed

- Export tables: new strings for the Integration filter and the bulk selection bar (English and Italian)
- A sensor notification rule can opt out of waking a sleeping battery camera for its linked picture
- Logs → Destinations and Connectivity → Email are one list of instances: add through a provider picker, edit, test and delete a relay or destination in a dialog.
- A notification target is no longer named after an optional discovered picker such as the email relay.
- Logs → Destinations and Connectivity → Email: every instance row gets its own on/off switch (an off row reads one neutral Off badge), a Restart action and the provider's Logs / Events under the list.

## [1.2.557] - 2026-11-02

### Changed

- Loki is configured on the Logging page again and no longer listed among integrations
- Connectivity → Email links to the Integrations page, where each SMTP relay is configured

## [1.2.556] - 2026-11-02

### Changed

- Connection integrations such as Loki are configured from the Integrations page, without a device list; the Logging page links to it

## [1.2.555] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.554] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.553] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.552] - 2026-11-02

### Changed

- The Integrations page shows a banner when new devices were found on the network, with Adopt and Dismiss
- Logs has a Watch tab: switch a debug channel on for chosen cameras for 10 minutes (renewed while the page is open, 60 minutes at most) and read it live.

## [1.2.551] - 2026-11-02

### Changed

- An addon page that needs a newer UI library than this admin UI provides now shows a clear message instead of failing to render.
- The AI profile editor hides the reasoning switch for a model that declares it cannot reason
- Actions ask for their variables before Run now, command options that depend on the device become a choice list, the detection editor uses the class taxonomy labels, and parked-object rules can require a minimum count
- Node page has a launch settings card for the heap ceiling and the hub RSS budget (takes effect on restart)
- System → Settings now holds your units and a read-only list of keyboard shortcuts (moved out of My access → Preferences, whose old link redirects there); the passkey relying-party settings moved to Identity → Authentication.

## [1.2.550] - 2026-11-01

### Changed

- A fan's Customize tab has a Presets editor: name a preset, pick its steps on the fan and the devices beside it, or fill it from their current values.
- Fan presets: Use current values now proposes every switch and control beside the fan (oscillation, angle limits, fixed angles) as a ticked checklist, in the order a fan wants to be driven.
- The heater device page uses the new heater card and shows the timed run.

## [1.2.549] - 2026-11-01

### Changed

- Fixed the blurred, dimmed mobile top bar on the installed iPhone app.
- System → Secrets labels the external master key as the mounted key file (/run/secrets)
- Washer and dryer device pages show the appliance card instead of the generic hero

## [1.2.548] - 2026-11-01

### Changed

- System → Data has a read-only Migrations tab: every migration with its status, owner, level, body kind and a detail with all its metadata, error and dependencies
- Notification template editor: the timelapse caption offers {{device}} instead of {{camera}}

## [1.2.547] - 2026-11-01

### Changed

- Notify when on a sensor rule now reads starts/finishes, with an info tooltip saying what they mean for the selected sensor kinds

## [1.2.546] - 2026-11-01

### Changed

- Customize offers replacing a device's native running state with an assigned source

## [1.2.545] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.544] - 2026-11-01

### Changed

- The add-integration broker step and every broker picker now pre-select the first broker of the kind.
- Installed on an iPhone home screen, the admin UI top bar now sits on one solid band under the status bar instead of a translucent, blurred one
- The notifier creation dialog names each provider group by its friendly name instead of its id.
- The Adopt devices dialog shows each device's type under its name on a phone and keeps the selection column in view when a name is long.

## [1.2.543] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.542] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X
- The hub sign-in policy (session and access token lifetimes, trusted proxies, trusted networks, allowed browser origins) moves from System > Settings to Identity > Authentication

## [1.2.541] - 2026-11-01

### Changed

- Sign-in hides the passkey option when the desktop app has no platform authenticator, and the single sign-in completion page links back to sign-in when its window has no opener
- Secrets moved from System to a fourth tab of Data; old Secrets links keep working
- New /approve page to approve a terminal sign-in by its code, and a Pending terminal sign-ins card under Login sessions.
- The terminal sign-in approval page compares the requester's address with yours, marks the self-reported name unverified and states what is granted

## [1.2.540] - 2026-10-31

### Changed

- The device page shows the state of the linked power switch above the hero card
- The automation editor's run history now paints every condition row, block and step with its own result, showing observed and expected values in the row's unit, trigger values and step outcomes inside them; the Runs panel keeps a list and one summary line, and starts collapsed on narrow screens.

## [1.2.539] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.538] - 2026-10-31

### Changed

- A device with a linked power switch gets Power on, Power off and Force restart (power) in its menu

## [1.2.537] - 2026-10-31

### Changed

- Saving an integration's configuration now shows a pending button, a success toast and an error toast; the Integrations page shows a reconnecting notice (and polls) while a provider addon restarts instead of an error page

## [1.2.536] - 2026-10-31

### Changed

- Build page: a Schedulers tab to create and edit schedulers with profiles, a draggable day timeline, point editor and runs ledger
- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [1.2.535] - 2026-10-31

### Changed

- An integration instance can have its own settings form: a Reolink NVR / Home Hub shows its connection only, the default integration keeps the full form

## [1.2.534] - 2026-10-31

### Changed

- Setting up an integration from a scan result remembers which discovered device it came from
- Customize offers the door contact on a lock that serves lock-control.

## [1.2.533] - 2026-10-31

### Changed

- New notification targets pre-select the first broker and name themselves '<notifier> — <device>' until you type a name

## [1.2.532] - 2026-10-31

### Changed

- Devices page: Add device (opens an installed integration's add / scan / adopt flow) and Browse integrations; Addons page filters on integrations with ?kind=integration
- The action and notification editors read the new step target

## [1.2.531] - 2026-10-31

### Changed

- Remote template editor: slim separators with size and hide-label options, undo/redo (Cmd/Ctrl+Z), and the Add component window stays open after adding

## [1.2.530] - 2026-10-31

### Changed

- Admin UI is now hub-only: it is removed from agents that still carry it

## [1.2.529] - 2026-10-31

### Changed

- Terminal page: one table of every terminal across nodes with a New terminal dialog; nodes without Terminal show as not installed
- The adoption list now nests devices under their gateway and shows the model and device id next to same-named rows.

## [1.2.528] - 2026-10-30

### Changed

- Terminal page: node picker on instance edit, a clear 'node not in cluster' state, and loading/unknown states instead of 'no instances'.
- Notification targets pick a broker and list their options inside the add/edit form; the page-wide Find devices dialog is gone
- Detection pipeline device tab is one tab bar: Steps, Zones, Object detection, Tracking, Motion, Stationary, Audio, Cluster; ?sub= names the tab

## [1.2.527] - 2026-10-30

### Changed

- Scan network lists each integration's devices with gateway children nested, lets you tick several devices to add at once, and edits the extra networks to scan; the integration form gets a Scan button that fills it.
- A failed integration create no longer shows its error in the next provider you pick, the network scan shows devices the provider already matched as Already added, and the broker sign-in defaults to the device code
- Automations: the list is a table with trigger and last run, save closes the editor with a toast, New automation no longer closes itself, and each run shows its values
- Automations: the editor has one When tree of nested all/any/not blocks mixing events and states; a detection row picks a class and an optional label (species, known face, plate); the Runs panel shows what each step sent
- Collapsible headers in forms and the script/automation log toggles use the shared larger chevron
- Add integration, Adopt devices and Add device dialogs are now standard dialogs: Escape closes them and they follow the shared sizing

## [1.2.526] - 2026-10-30

### Changed

- Gateway device type label translations
- Broker sign-in offers a choice between device code (recommended) and guided login when the broker kind supports both

## [1.2.525] - 2026-10-30

### Changed

- Automation editor: the unit save boundary now comes from the shared prepareRecipeUnits, behaviour unchanged

## [1.2.524] - 2026-10-30

### Changed

- Remote templates: add ready-made components (power, D-pad with OK, rockers, keypad, colour keys) from a palette, drag keys and groups on the grid, and see button shapes, colours and group frames; app icons use their brand colour.
- Automation conditions and action quantities (a bowl weight, a feed portion) are now typed in a unit you pick, such as grams or ounces, and saved with that unit

## [1.2.523] - 2026-10-29

### Changed

- The built-in Samsung classic and Hisense remote presets are rebuilt from the new components, with section dividers

## [1.2.522] - 2026-10-29

### Added

- The remote template editor offers six built-in starting points (Samsung classic, Hisense VIDAA, Samsung Smart, LG Magic, Google TV, Apple TV) and app buttons with real brand icons

## [1.2.521] - 2026-10-29

### Changed

- The automation editor keeps the unit a person picked on a condition or step value
- The pet feeder card shows the bowl weight with its unit (22 g, or oz in imperial).

## [1.2.520] - 2026-10-29

### Changed

- The Automations table scrolls sideways on a phone instead of squeezing every column.

## [1.2.519] - 2026-10-29

### Changed

- The node page shows the desktop app version and can install its downloaded update.

## [1.2.518] - 2026-10-29

### Added

- A built device's commands can be edited, and a pet fountain can be created from a preset

## [1.2.517] - 2026-10-29

### Added

- A pet fountain device page uses the new hero card

### Changed

- Cluster page shows a node's memory as unknown when it could not be read
- A built device's methods are wired to other devices in a Commands card, and a Pet fountain preset creates a fountain from its entities.

## [1.2.516] - 2026-10-29

### Changed

- The sign-in result page explains a sign-in that finished without granting access (no_authorization_code)

## [1.2.515] - 2026-10-29

### Added

- A helper's Customize tab shows a summary and edits it in the helper dialog instead of an inline step flow

### Changed

- The helper member picker shows the value fields of every selected device, not only the last one
- The cluster pages show an unset node role (detect, audio, ingest) as on, matching the orchestrator

## [1.2.514] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.513] - 2026-10-29

### Added

- Media players get a Remote control card in Customize: pick a layout template, bind each button to a device command, import a SmartIR file, and test a saved command
- New System > Templates page to create, edit, duplicate and delete reusable layouts, with a touch-friendly remote button grid editor
- The Device details list of a container shows its children without the container's name, and the primary-child picker does the same.
- My access has a Preferences tab where each user picks temperature in °C or °F and metric or imperial for other measurements; the choice follows the account on every device

## [1.2.512] - 2026-10-29

### Added

- The helper creation dialog uses the full screen height; the member list scrolls instead of being cut short

### Changed

- The Actions tab shows an empty state with a create button when there are no actions, and an error instead of an endless loading message when the list cannot be read
- Creating a helper waits for the new device to appear, keeps both save buttons disabled while saving so a second click cannot create a duplicate, and a retry reuses the helper already created

## [1.2.511] - 2026-10-28

### Changed

- Agents found on the network shows a Name column

## [1.2.510] - 2026-10-28

### Changed

- An alert whose action runs a command now shows a button that runs it in place
- A finished alert no longer shows its run-action button

## [1.2.509] - 2026-10-28

### Fixed

- An agent whose pairing was left open can be resumed from Agents found on the network

## [1.2.508] - 2026-10-28

### Changed

- A pet feeder shows whether it runs on mains or on its battery

## [1.2.507] - 2026-10-28

### Changed

- The AI profile editor can turn the model's thinking off or set its effort

## [1.2.506] - 2026-10-28

### Changed

- Build: one New composed device entry with Group, Calculation and Advanced sections (a sum is now an aggregation of a readings group), and a Built as badge on every composed device.

## [1.2.505] - 2026-10-28

### Changed

- Integrations page places an integration in System or Providers from the addon's declared integrationSection, falling back to the framework-package rule
- The notification rule editor shows delivery options (such as Echo mode and volume) when a selected target supports them.
- The New Integration dialog shows the integrations like the Integrations page: bigger icons, up to three columns, Providers and System
- Integrations are listed alphabetically by name, on the page and in the New Integration dialog
- Build-your-self picks devices with the common device selector everywhere, and the helper member picker lists only compatible devices
- A temperature or humidity group can include thermostats and climate devices, read from their current temperature/humidity
- ⌘F / Ctrl+F jumps to the page's search field instead of the browser's find

## [1.2.504] - 2026-10-28

### Changed

- Integrations page splits integrations into Providers and System blocks in both the grid and the table; grid cards drop the id line and the chevron

## [1.2.503] - 2026-10-28

### Changed

- Device pages, history and helper forms read device values by their quantity name (power, level, speed) after the field rename

## [1.2.502] - 2026-10-28

### Added

- The Build page now has an Actions tab to create, run and trace actions, automations edit detection, parked-object and interval blocks with a run mode and a Runs panel, and a camera's Customize tab can link actions to it.

## [1.2.501] - 2026-10-28

### Changed

- The automation editor shows parked-object, detection and interval triggers and the parked-object condition read-only instead of dropping them

## [1.2.500] - 2026-10-28

### Changed

- AI profile editor: opening a saved profile loads its models and features automatically, and typing a listed model id applies that model's features.

## [1.2.499] - 2026-10-28

### Changed

- The AI runtimes table has a Feature column and a translated state chip, red when stopped
- Automations using the parked-object trigger or condition open read-only in the editor instead of breaking it

## [1.2.498] - 2026-10-28

### Changed

- A sign-in step that gets a non-JSON answer now names the step and HTTP status instead of a browser parse error
- AI Runtimes table: the Features column is now Feature, a stopped runtime reads Stopped (Fermo) in red, and Apple is capitalised.

## [1.2.497] - 2026-10-27

### Changed

- The broker sign-in dialog opens the provider's login page on the hub's own address and no longer warns about LAN-only links.

## [1.2.496] - 2026-10-27

### Fixed

- The broker sign-in panel shows the sign-in link, says to open it from the hub's network, and warns when this page cannot reach it

## [1.2.495] - 2026-10-27

### Fixed

- The device page's save bar appears only after you change something, and the page background fills the whole screen on phones

## [1.2.494] - 2026-10-27

### Changed

- Addon names follow the shorter product names; a page that never loads or a route that throws stays a message inside the shell; a page whose addon is absent is greyed in the nav and reads as not installed.

### Fixed

- The pet feeder card no longer repeats the desiccant; the Save footer shows only after a change; device pages fill the phone screen

## [1.2.492] - 2026-10-27

### Added

- Admin UI: Admin UI — Vite frontend build and server-side addon.
- Provides the addon Admin UI.
