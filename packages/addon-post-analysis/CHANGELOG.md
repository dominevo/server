# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.138] - 2027-01-02

### Added

- A row of a notification list can silence its device for the reader (one day or seven), and an administrator can take the device out of the rule, with a preview and an undo

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

### Fixed

- A device you silenced is left out of the grouped lists and of the scheduled state summary you get, which say how many were left out; Silence on a list covers the devices it names

## [0.1.137] - 2027-01-01

### Added

- The "General" notification settings are flagged for the settings page of the Notifications app.

## [0.1.135] - 2027-01-01

### Fixed

- Where the camera keeps a clip for its rules, a notification whose event frame was no longer held (a hub that is behind, as after a restart) carries a frame of that clip with the first push when the frame is ready in time: the notification never leaves later for it, and the log says which source the still came from
- The 'notification delivered' log line splits the time from event to send into three parts (before the row was written, before the send started, inside the send), so a late notification can be attributed
- Time-lapse exports run one at a time: windows that close together no longer order their exports in the same second, which had slowed every write on the disk the databases share. Every due time-lapse is made in its turn, a Test goes before the scheduled ones that wait, an export that timed out is cancelled, and a time-lapse whose rule was removed or switched off while it waited is dropped

## [0.1.134] - 2027-01-01

### Fixed

- Analytics: a delete by track reads every row of the track in pages of the size the records engine serves; a list that stops loading at its row cap says so

## [0.1.133] - 2027-01-01

### Changed

- A silence pressed on a notification sent through a group now counts only for the person who pressed it: the other members keep being notified, and any member can silence for themselves. A link that cannot tell who pressed, in a group of several people, is refused and says why.

## [0.1.132] - 2026-12-31

### Changed

- A tracked frame says when its picture was decoded and which node analysed it, so a live view can place it on the picture it belongs to.

## [0.1.131] - 2026-12-31

### Changed

- An unreachable device notifies each person once: the device fault or the device-offline notice, not both; history shows the one left out.
- A notification about a sensor or lock linked to no camera no longer offers a live view of the sensor itself

## [0.1.130] - 2026-12-31

### Changed

- A live view opened from a notification follows the hub's suggestion when the phone's choice is automatic.

## [0.1.129] - 2026-12-31

### Changed

- The Cameras app's download is about a quarter smaller
- Discarded tracks: a per-camera report proposes a lower confirmation bar from your labels, a queue lists the next ones to label, "It was real" adds the picture to the retraining set, and labelled ones are kept 90 days.

## [0.1.128] - 2026-12-30

### Added

- A live view opened from a notification uses the live protocol the phone chose.

## [0.1.127] - 2026-12-30

### Changed

- A doorbell press is told at once: the notification no longer waits for the camera's picture before its rules are read, and its photo is the moment of the press
- Every notification sent logs how long after the event it left and how old its picture was
- An Android phone gets a notification that asks for a GIF at once, with its picture; the notification history in the app shows the GIF as loading until it is ready.
- An iPhone with app 0.1.257 or newer gets it at once too, and shows the GIF as loading until it is ready. An older app still waits for the GIF.
- A GIF or picture the hub is still making shows as loading in the notification history, and appears by itself when it is ready
- When some members of a group wait for a GIF, the phones told first keep their history entry even if the rule is deleted or silenced in between, and nobody waits for a member that would not be notified
- A notification told at once waits at most five seconds for its picture, then leaves without it

## [0.1.126] - 2026-12-30

### Changed

- When a device goes back to a container, only the rules and mutes it had taken from its child return to the child

## [0.1.125] - 2026-12-30

### Fixed

- A notification set to open on the live view now opens on it also when the rule does not send the live link

## [0.1.124] - 2026-12-29

### Added

- The rule editor of the Notifications app has "Opens on", for event rules and timelapses: first attachment, live, clip or GIF, debug tools; a choice that is not possible says why

### Changed

- The text search model is downloaded only when the disk of its node has room for it.
- The calendar digest and the estimated end of a storage drain say a near day in words, with the date in brackets

## [0.1.123] - 2026-12-29

### Added

- A rule can name the camera that leads a device linked to several: its picture comes first, and the live view and the controls open on it.
- A notification with a live view offers the live view of up to two cameras of the device, only of cameras the person may see.

### Changed

- A notification about a device linked to several cameras, and the alarm's own notification, now send one picture per camera to phones and notifiers with room for all of them. The others get one combined picture. A new setting brings the combined picture back for every rule that does not choose.

## [0.1.122] - 2026-12-29

### Changed

- A notification about a timed "Turn on" names the command in words.
- Notification rules about the old "Run for" commands work again, for both ways of asking for a timed run
- Clearing a retired delivery setting of a notification rule no longer keeps old command names in the stored rule
- A rule or a timelapse can say what the opened notification shows first, and one destination may differ; it is sent only when the notification has that view, and the log says why when it is not

## [0.1.121] - 2026-12-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.120] - 2026-12-28

### Changed

- When the alarm arms, it names the locks, doors and windows that do not answer, with the last state they told and when; it arms anyway, and sends no command to a lock that does not answer

## [0.1.119] - 2026-12-28

### Changed

- "Open longer than" rules count from the moment a sensor is first seen when nobody knows when it opened, instead of being due at once
- The alarm believes a lock that is found open at an unknown time, instead of keeping it as locked
- Vision models are those whose pictures ability is on; update it together with the AI addon

## [0.1.118] - 2026-12-28

### Added

- A person can stop the notifications of one camera on their own phones, with no end time: shared destinations, the other members of a notifier group, alarm rules and dangers (smoke, gas, water) still get through, and the history says who was left out and why

### Changed

- A rule that sets off the alarm through a condition on an armed state is an alarm rule: no snooze silences it, it carries no snooze buttons, and no other rule replaces it. Its notifications are in the alarm category
- A rule for when a lock opens is about the bolt: with a linked door contact, opening and closing the door no longer gives an "opened" notification, and an unlock made while the door is open is notified at once. Alarm rules still hear the door
- A notification says that a lock is not fully locked when it was told to lock and reports that its bolt is not home
- A lock rule whose Action runs a script, starts an external automation, presses a button or sends a web request hears the door like an alarm rule: what those do cannot be read

## [0.1.117] - 2026-12-28

### Changed

- The Notifications app reopens on the rule or the Settings page you had open; a rule not saved yet is not reopened
- A link that reaches the open Notifications app asks before it drops unsaved changes to a rule or to the alarm settings
- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.116] - 2026-12-28

### Changed

- A notification rule about the system can be limited to when a value of a service compares true
- The scheduled summary of a notification rule follows its condition on a service value: it is sent only when the condition lets it, read once when the summary is due

## [0.1.115] - 2026-12-28

### Changed

- A notification rule can apply only while a service value says so, such as rain expected, and says itself whether to notify when the value is not known (notify by default)
- The notification rules that wait on a value of a service are named when that item is about to be removed
- Whether a personal notification rule with a service condition fired, and what its condition says, is told to its owner alone; only the owner changes more than its name, its tags and whether it is on
- A notification rule knows its service value as soon as the rule is turned on or the hub starts
- Notifications in the app: the last run and the history of a rule only its owner can see say so
- Notifications in the app: saving a rule keeps its sound, its live view and its choice about the linked devices, and the history of a rule says when it could not be read
- Notifications in the app: the pictures of a personal rule with a service condition are listed for its owner and for whoever received them
- A lock notification rule can fire only when the lock opens, or only when it locks; one opening gives one notification
- A lock user without a name reads "User 3" in {{lockUserName}} instead of nothing.
- The default text of a lock's opening says who opened it: the person, else the service or automation that asked, else how (badge, by hand), else that it is not known. New variable {{openedBy}}.
- The alarm and the rules hear a lock's opening without waiting for an earlier event of that lock or for the name of who opened it; only the text of a notification that is not the alarm's waits for the name
- A locking that a quick reopening undoes gives no notification: the lock is open again
- The alarm asks again whether it still secures a lock once it has read it, and a lock whose reading comes back empty counts as not known

## [0.1.114] - 2026-12-27

### Changed

- The alarm no longer sends a lock command to a lock that already reads locked, on arming, after an opening or at an interval: on some locks that command could jam the bolt and leave the door open. A lock that reads locked no longer shows an old failure

## [0.1.113] - 2026-12-27

### Changed

- Update notifications tell available and installed updates apart, in the title and in every row, and no longer list an update a node already has.
- A newly released container image is announced once and is not repeated in the scheduled summary.

## [0.1.112] - 2026-12-27

### Changed

- The alarm locks every lock it secures when it arms, whatever the lock reports, and again after every opening; it tells you by name when a lock did not lock. What the lock reports because of that command does not set the siren off for up to two minutes; an open door, tamper or an unlock with a code still does
- The alarm locks every lock it secures when it arms, whatever the lock reports, and again after every opening; it tells you by name when a lock did not lock. What the lock reports because of that command does not set the siren off for up to two minutes; an open door, tamper or an unlock with a code still does

### Fixed

- An alarm profile keeps the notification switches of each mode (during the entry delay, watched again, ignored) and the season or holiday of its schedule when you save or switch profile

## [0.1.111] - 2026-12-27

### Changed

- Debug tools: a notification about how many are in a zone asks whether the count was right; a wrong one is reported with the real number and the zone does not change. When something arrived, the picture goes to the Library with the answer; when something left, only the number is asked and no picture is kept
- Event rules, summaries, timelapses and device reports can keep their notification in front for 1, 2 or 5 minutes; doorbell rules start at 2 minutes.

### Fixed

- Settings the analytics addon keeps for itself are no longer listed as stale.

## [0.1.110] - 2026-12-27

### Changed

- The search of events can leave out a source of tracks, such as sensors and sound

## [0.1.109] - 2026-12-27

### Added

- The notification center tells which batteries, consumables, nodes and updates have an open alert, for the phone widgets (planning#1667)

### Changed

- Notifications: checking when scheduled reports, timelapses and summaries are due no longer keeps the hub busy; the times they are sent at do not change.

## [0.1.108] - 2026-12-27

### Changed

- Debug tools: a delivered parcel now has the correction bar in the app, on its own box and on the frame nearest the delivery
- A delivered parcel checked by a model keeps the picture it was checked on, instead of a smaller one taken later

## [0.1.107] - 2026-12-26

### Changed

- The energy summary carries its chart again: it was left out after every restart of the hub
- The energy summary counts 0 kWh, not n/d, for a counter that stood still for days while its power was steady

## [0.1.106] - 2026-12-26

### Changed

- The energy summary says its result in one sentence, compares it with the window before, and draws figures, power over the day, sources of the house and peaks when opened
- The energy summary knows that a heat pump, a battery or the sun is at rest from what the system says now and from sunset, so an evening report has no missing hours; when the heat pump cannot be read the house is drawn without it

## [0.1.105] - 2026-12-26

### Added

- An opened occupancy notification lists the last ten changes, each with its time, state and count
- With the debug tools on, an occupancy notification shows which objects were counted, which one changed, the threshold, the scores and the AI check

### Changed

- An occupancy notification says the count against the threshold with the count before, and how long the zone had been free or occupied; opened, it shows them as figures, with the AI check when a model looked at the picture.
- The timelapse notification says how many people, vehicles and animals the window held and when the last person came; opened, it shows the counts beside those of the day before and the main moments. A quiet night says so.
- Detection pictures follow the access to the camera that took them. Update the server first.
- People, plates and the search over events follow the cameras the caller may view.
- The training review set shows the frames, boxes and tracks of the cameras the caller may view. Update the server first.
- The energy summary is now offered like the rules of the apps: the same rules, recipients and times, and saving one never sends a summary again. The tags and the settings per destination of an existing one are kept, but cannot be edited for now
- The review picture is sent at the width the Watch asks for instead of the full camera frame, so it opens on a slow link
- The face detail draws the box on the picture the face was found on; when that picture was not kept, the track's picture is shown without a box

### Fixed

- The hours of a timelapse notification, and of its preview caption, are told in the time zone of the rule.
- The AI check of a notification always looks at the clean picture, never at the one with the debug drawings
- The count before in an occupancy notification is the last one seen, not the one of the previous change; after a restart it is left out until the zone is seen again, and so is a duration that may include time the hub was off
- An occupancy notification with a title of your own says the zone or the camera in its text, and its times are those of the site's time zone
- A timelapse of a camera whose detection is off no longer says there was nothing to report
- An opened occupancy notification with a title of your own names the zone or the camera above its figures
- A timelapse whose detections could not be read no longer prints a count of 0 in a text of your own
- A frame enters the training review set under the camera of its track, and only from a picture of that track.
- Frames are added to and removed from a training collection for the cameras the caller may view. Update the server first.

## [0.1.104] - 2026-12-26

### Added

- AI descriptions sent through Zentik may be as long as on the other push services

## [0.1.103] - 2026-12-26

### Added

- Notifications app: a group shows its own picture, notifications you scroll past are marked read, the list remembers compact or expanded, and a notification whose text was removed says so
- The History of the Notifications app has two named views, compact (one block per day) and expanded (every photo, GIF, clip and sound of a notification on its card, full width), chosen in the header; the filters open from a button in the search field
- Notifications app: pull the History down to refresh it; it also refreshes when you come back after a while. The app's own Refresh entry is gone, the viewer's menu already has Reload.
- The History of the Notifications app has a third view, a timeline: the time and a dot on the day's line beside each notification, with its picture when it has one
- Notifications app: a new group can start from a template, a group can have its own picture (from a file or a web address, framed by dragging and zooming), and its page has Send from outside: the group's code, examples to copy and a test
- Notifications app: only what stayed in view is marked read, not what a fast scroll passed; Cancel stops a group picture on its way; a group's outside code is read only when you ask to see or copy it
- Notifications app: a group deleted or created after you left its page no longer closes the group you opened since, and a picture you are choosing while the group is created is kept
- Notifications app: everybody can create, change and delete their own notification groups, not administrators alone
- Notifications app: an image address you are typing, or a file you are choosing, is kept while the group is being created
- Notifications app: a notification you delete no longer comes back when the list refreshes at the same moment

### Changed

- In the Notifications app, people who are not administrators see, add, change, test and delete their own notifiers instead of getting an error
- The Notifications app offers a person only the device types they may add, and shows what an administrator set as such
- The Notifications app asks for a device's saved passwords again when its account or recipient changes

## [0.1.102] - 2026-12-26

### Changed

- A list an addon sends without a text of its own reaches email, chat and push notifiers row by row in their own format, not as one text cut for all of them
- The default length of an AI description for a Zentik target is 12 words, for the 500 characters that service takes

## [0.1.101] - 2026-12-26

### Changed

- Arming the alarm outside a mode's schedule from an action, an automation or a device card now fails with the reason, the remaining steps of that action or automation do not run, and the Alarm page of the app says that nothing was armed
- Arming outside a mode's schedule while its siren is due to end disarmed says that nothing was armed

## [0.1.100] - 2026-12-26

### Added

- Every alarm notification offers the other alarm modes; changing the mode of an alarm that is not disarmed asks for the unlocked phone, and a tap on the mode it is already in changes nothing and says so (#1550)

### Changed

- A notification button that asks for an alarm mode outside its schedule says that nothing was armed instead of answering done (#1622)
- Of two arms asked close together the last one asked wins, and a disarm or a trigger that lands while the openings are being read is no longer undone by the arm (#1550)
- An arm dropped because the alarm changed while the openings were read closes no cover and locks no door (#1550)

## [0.1.99] - 2026-12-26

### Added

- A camera can keep part of its picture out of the alarm: a detection in an excluded alarm zone triggers nothing, and it triggers as soon as the subject walks out.

### Changed

- Summaries, grouped notifications and updates are drawn as lists, updates with a section per node; a notification an app raises carries the app's icon
- A closed notification says first what failed, and why; an opened one no longer shows its list twice, as text and drawn (with an up-to-date phone app)
- A notification keeps its whole text whenever its drawn list would cut a word or leave out a row; an edited alarm text keeps the list with why each device is skipped; the texts you edited for update messages before they became lists are used again

## [0.1.98] - 2026-12-25

### Changed

- Its widgets have Italian names and descriptions
- A dashboard offers only cameras for its widgets

## [0.1.97] - 2026-12-25

### Changed

- The review of a notification in the app offers the label of each box to choose from, takes an imprecise box beside any label, and draws where the subject went after the picture (#1499)
- The review of a notification no longer reads a licence plate or an unknown object as an animal, and the training page is told when a box was called imprecise or was not touched (#1499)

## [0.1.96] - 2026-12-25

### Added

- A notification about something a person may not see (a hidden title, an age limit) no longer reaches them, alone, in a group or in a grouped summary; it is kept out of their history too.

### Changed

- Notifications of addons are no longer held or lost when the list of installed addons does not answer.
- The logs no longer write the name an addon gave to a notification about something not everybody may see
- An addon that a node received with its server update is no longer announced as available, and an available addon in a grouped notification names its node (#1580)

## [0.1.95] - 2026-12-25

### Added

- Alarm notifications tell the app what each alarm button does, so a coming app version can draw its own alarm controls
- After a change of owner of a phone linked to a camera, the camera's sensor events no longer show the new owner where the former owner was

### Changed

- An update of the hub and its nodes is one notification, sent when it is over, with the version, the nodes and the addons; a node that fails is announced at once by name (#1580)
- An update that stops at its backup or its addons is announced as that and blames no node; a failure is always worded by Dominevo, never by a rule's own text for a finished update, and a rule that only sends a summary reports it there (#1580)
- A successful update makes no sound between 22:00 and 07:00, and "update available" is no longer sent for what an update is already installing (#1580)
- After a restart a camera is no longer announced as back online or not recording when nothing about it changed (#1580)
- Alarm notifications: in the Dominevo app and in notifiers that can ask for the phone's unlock, Disarm, Bypass until disarm and Arm anyway ask for it first; other notifiers and plain arming work as before

## [0.1.94] - 2026-12-25

### Changed

- Calendar digests move to the calendars: the notification centre hands each one over once, and keeps sending any it cannot move, with the reason in the rules list.
- A calendar digest still sent by the notification centre is not sent when its owner is deleted, disabled or no longer allowed to see the calendars; the rule is kept

### Fixed

- The rule editor on the phone shows the seconds the hub really uses for a GIF or clip (4 before, 6 after) and keeps 3 and 7 when you choose them

## [0.1.93] - 2026-12-25

### Changed

- Debug tools: a notifier that takes several pictures now sends the rule's own picture first and the debug picture second; one that takes a single picture still sends the debug picture in its place. The debug picture and the correction bar also show the path the subject walked.
- Notification pictures are clean: a rule ships the whole scene, a crop or no picture, and a rule with no choice ships the whole scene. Boxes, zones and the path are drawn only with a notifier's debug tools. Saved rules that asked for the boxed scene are moved to the whole scene once.
- A notification an addon sends to a person reaches only that person's own phones and tablets; a group, speaker, e-mail or messaging target is reached only when it is chosen

## [0.1.92] - 2026-12-24

### Changed

- A notification button that is expired, used or no longer known answers in the hub's language
- Notification rules no longer have "Ask me to confirm detections": the review bar of a target with Debug tools replaces the Correct / Wrong buttons. A button on an older notification answers that it is no longer available; earlier answers are kept
- Alarm messages list open, skipped, active and triggering devices in the expanded notification
- The arming message says no device is active when the rules exclude every device they name; it said there was no device restriction
- Slow storage no longer delays a notification that carries its own content: after 3 seconds it goes out with its title and text

## [0.1.91] - 2026-12-24

### Changed

- An addon's notification can carry a content with questions to answer; a draft the hub refuses is answered with the reason and queues nothing.
- A notification with a question keeps each person's answer on the hub: the phone posts it to content/<delivery>/answers, the first answer stands, and a hub that cannot know yet answers 503 so the phone keeps the answer.
- An answer given from a notification is handed to the addon that asked, and tried again (5 s, 30 s, 2 min, then every 10 min, for 24 h) when the addon is not answering; an answer saved before a hub restart is handed over after it.
- An answer from a notification is no longer lost when it is posted late, when many other notifications follow it, or when one addon hangs: the retry day runs from when the hub saved it, a notification that asks keeps its place for 24 h, and the hub answers 503 (the phone keeps the answer) for anything it dropped or cannot read.
- An answer for an addon that is missing waits its 24 h instead of being dropped at once; an addon with many answers waiting no longer keeps the others out; a notification that asks is sent after at most 5 s when the hub cannot store its delivery.
- A notification an addon raises can offer up to three choice buttons: they are kept on its row and sent to the person's own app only; every other target and every group gets the words alone
- A choice button of a notification an addon raised is kept on the hub when tapped and handed to that addon, also when the hub or the addon restarted in between; the first choice of a person stands.
- A notification with choice buttons keeps answering a tap for its whole day, however many notifications follow it; a tap the hub cannot judge is refused as a temporary failure, never as unknown.
- A tapped choice button takes its turn among the waiting notifications, no longer after every waiting answer; a tap on a notification its recipient deleted is refused as unknown.

## [0.1.90] - 2026-12-24

### Changed

- A detection notification carries the destination of the phone's open button
- The notification detail in the app shows every attached file in the viewer's media gallery (needs a viewer with host API 19), with the send-out actions in a header menu, and says why a file is missing
- A notification's header menu is offered for every entry including recording exports, a file that could not be checked is marked on its own tile while the found ones stay shown, and a clip's poster no longer appears as an extra picture
- A parked car that really left is retired even when the confirmation look is refused, and the look now goes to the node that has the camera
- A scheduled summary of a single consumable now says it in one plain sentence (for example "Finita da ieri alle 21:10.") instead of the overview, with the moment it ran out and the last refill when the history knows them; an item measured at 0% reads empty, not almost empty
- A person's notification inbox: one durable row per person and notification with read state, unread counts, search and 35 days of history
- A person's notification inbox answers the texts of their own tracks in one bounded read, and a group post's push now opens that person's entry in the Notifications app
- A group post's reference now resolves also for a member whose push outcome was unknown (pending or failed after the send)
- The Notifications app has a new History inbox (group chips, quick filters, search, filter sheet, swipe-free select mode, detail with media, rich body and a more menu) and a Groups tab; an administrator also gets an All deliveries page and an Exports and files page (recording exports and timelapse or summary files) under Settings; it needs viewer host API 24
- Debug tools on an app notification target: the hub freezes the clean frame with its boxes and zones, and the app answers each box (correct, wrong, wrong as, box off); the answer trains from the frozen frame.
- The Notifications app has a Debug tools switch per notifier on a rule, between its picture and its active hours.
- A notification's own content is checked and kept for a day when the notification is made, and served only to the person it was sent to
- The hub can deliver a notification's own content once an app sends one: it is kept for a day when the notification is made and served only to the person it was sent to
- An installed addon can raise its own notification for a person or a target and cancel it: it is queued with retry, snooze, mute and history like any other, keeps the addon's own words, is not sent after its deadline, and an addon that sends too many is refused and reported to the administrators

### Fixed

- A group notification whose member's push never left is retried for that member only, with the outbox backoff, and the row ends sent when the other members got it, naming the unreached member; such a row does not suppress another rule's notification
- A notification whose database write was refused (a calendar digest, a device report, a timelapse, a summary) is no longer marked delivered and lost: it is retried on the next ticks, and an error is logged if it never lands

## [0.1.89] - 2026-12-23

### Changed

- A Correct/Wrong tap on a detection notification whose track is gone no longer boxes the whole walk on the training frame; only a box measured at the event instant is kept
- Calendar digests leave out a calendar whose events cannot be read and log it, instead of reading it as no events

## [0.1.88] - 2026-12-23

### Changed

- A package delivery notification can ask Correct / Wrong like a detection (never on a pick-up; Wrong means there is no package there), and its picture is the stored frame nearest the delivery, drawing the parcel box only within 5 s before or 60 s after it (a crop of a delivery is now cut around the parcel on a near frame, the whole scene on a distant one); when no stored frame is near it, one frame of the clip ring at the delivery instant is used (the ring is held 11 s for such a rule even without a gif) A miss is retried on each poll within one shared still-wait deadline, a rule that attaches nothing asks no ring, and Correct / Wrong on a ring-frame picture trains on the recording frame of the delivery instant.
- A device re-point also moves a phone's notification target in rules, timelapse and summary rules and the alarm announce list.
- Internal: the app's theme sizes match the viewer's full type scale; nothing changes on screen.
- A covered notification waits for the replacing rule and is dropped only if that rule really notified the same recipient; History shows it as replaced by the rule; the Notifications app editor can set Replaces these rules
- A notification a rule replaces now waits out the replacing rule's wait in a group window too, and is dropped only when every folded notification is covered
- A notification another rule replaced no longer shows in a person's own history, a rule's last run or a track's notifications; history and Activity say which rule replaced it. A summary of a group window can now be replaced, and a replaced parcel rule keeps its picture warm for the wait.

## [0.1.87] - 2026-12-22

### Changed

- pipelineAnalytics.getTrackFunnel: why a camera's events do not become tracks, answered by the hub (the track_funnel tool); server log lines are not part of the answer
- Post-analysis answers the occupancy audit itself (pipelineAnalytics.getOccupancyAudit), bounded reads; the parked-object registry history stays unavailable without server logs.
- The parked-object registry's decisions (retired, promoted, strikes, confirmation looks) are kept in a bounded ledger, so the occupancy audit answers why a zone read free the morning after; the audit keeps its occlusion, registry-churn and registry-promotion verdicts
- track_review_triage is served by the hub (pipelineAnalytics.getTrackReviewTriage): the same ranking, control sample and corpus skip for every MCP client; an unreadable retrain corpus is reported instead of failing the call
- A new admin method answers whether each Timeline event of chosen cameras has its images and a recording under it (the timeline_audit tool)
- The parked-registry ledger now says why an occupancy audit window is incomplete (runner restart, dropped appends, trimmed rows, another node), bounds un-awaited writes, and trims exactly the rows over its ceiling; track review triage names requested cameras it skipped
- ops_track and ops_events are answered by the hub: a track's media audit with every missing kind and its reason, and a bounded search over tracks and events with links on the flagged app address.
- ops_events answers a failed read with a fixed reason (timeout, unavailable or failed) instead of the raw error text, and never returns a track outside the named cameras

## [0.1.86] - 2026-12-22

### Changed

- The test push group picker is offered to administrators only and says when the groups could not be read; the test push names its group groupId

### Removed

- The bucket and audience rule targets and the bucket gate are removed; the delivery History shows an external group post through a groupPost block, and the test push picks a notifier group

## [0.1.85] - 2026-12-21

### Changed

- Notification live and linked-devices references answer GET with the phone's credential; the linked-devices reference carries a state-free version.

### Fixed

- A notification about no device, or about a device with no linked controls, no longer carries a linked-devices reference when the device links no control (the check ignores per-person view limits, so a person allowed to see none of the linked devices can still get an empty block)

## [0.1.84] - 2026-12-21

### Changed

- Notification media (timelapses, digests, event stills) now lives in the hub artifact store and is read by id; old per-camera notification media is removed once on the first start
- Notification delivery paths (live, controls, action) take an opaque delivery reference, minted once and kept across restarts
- Own notification history: each row has a stable opaque id and, while the delivery is held, a ref; the page cursor no longer carries an internal id
- Notification rules can now fire on a node whose video decode produces no frames (node-decode-failed)

## [0.1.83] - 2026-12-20

### Added

- Track notifications: a track's detail can list the notifications it raised (rule, time, targets, images), including those of a fused piece; an unreadable notification centre and an expired image are said, not hidden

### Changed

- Track notifications: the answer says how far back the notification history is held and when the scan was cut
- A discarded track labelled It was real or Correct discard is counted per camera by the new getDiscardLabelCensus, the false negatives the retrain census and the threshold report read

## [0.1.82] - 2026-12-20

### Changed

- System notifications about a node (updating, updated, update available, addon update) now show the node's name instead of its id
- The track media-contract audit now runs in the hub from the analytics stores (getTrackMediaAudit, auditTracksMedia), one answer for every client; a check a failed read kept from running is reported as UNVERIFIED, never as clean

### Fixed

- An app push whose delivery id held a character the phone extension refuses (a + from an audio label, a slash) now arrives with its picture and live view: the id travels as one path-safe segment

## [0.1.81] - 2026-12-19

### Changed

- A notification opened up to 24 h after delivery still serves its attachments and opens its live view, including after a restart: the delivery index is now stored, and the live window matches the attachment window.

## [0.1.80] - 2026-12-19

### Changed

- Tracks the confirmation gate retracts as a near miss are now kept for review as discarded tracks, with a retention setting (default 7 days) and a cap of 300 per camera.

## [0.1.79] - 2026-12-19

### Changed

- A parked car is no longer retired (and its zone no longer flips free then occupied) while people stand in front of it, or when the departure confirmation look was refused (it is asked again until one answers)
- The track confirmation score can no longer be set to 1.0 (a bar no detection can reach, which blocked every new track): the slider stops at 0.95 and a stored higher value is applied as 0.95 with a warning; a track that was lost before it was ever confirmed is now judged by the confirmation gate when it reappears instead of being treated as resumed.

## [0.1.78] - 2026-12-19

### Changed

- The live-view exchange names the rule's live transport (webrtc or hls) and, for hls, the session path and profile; the WebRTC embed stays as the fallback

## [0.1.77] - 2026-12-18

### Changed

- Every signed-in person, and every credential minted for one, can read their own notification history, including what was sent to a group or bucket they belong to (notificationOwnHistory.getOwnHistory, moved out of notificationRules).

## [0.1.76] - 2026-12-18

### Changed

- notificationRules.getOwnHistory lists the calling device's own delivered notifications, newest first, with a media thumbnail path while the delivery is remembered

## [0.1.75] - 2026-12-18

### Changed

- Notification live exchange answers whether the pass carries talk-back, so the native live view hides the mic on cameras without an intercom

## [0.1.74] - 2026-12-18

### Changed

- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).

## [0.1.73] - 2026-12-18

### Changed

- The package's slow specs moved to the heavy test lane and its suite shares modules between spec files; no change for operators.

## [0.1.72] - 2026-12-17

### Changed

- The notification centre can move its rules, summaries, alarm lists and mutes from one device to another

## [0.1.71] - 2026-12-17

### Changed

- A notification rule's action counts a run that a newer start interrupted as done, not failed.
- A scheduled summary is titled with the rule's name when the name carries placeholders ("Sostituire {{item}}" sends "Sostituire Acqua").
- The delivery History lists external posts to a notifier group beside bucket posts

## [0.1.70] - 2026-12-17

### Changed

- An app delivery's still and GIF can be fetched at a smaller width with ?w=<px> (64 to 1280), a HEAD on a delivery's media answers its size, and each media carries its size to the push.

## [0.1.69] - 2026-12-17

### Changed

- Rebuilt against updated dependencies.

## [0.1.68] - 2026-12-16

### Changed

- Notifications app, This phone: the Server picker is removed; a test notification and a simulated call always go to the server the app has selected

## [0.1.67] - 2026-12-16

### Changed

- Notifications app, This phone: when the phone is registered on two or more servers, a Server picker sends the test notification and the simulated doorbell call to the chosen one (needs a viewer with host API 18)

## [0.1.66] - 2026-12-16

### Changed

- Notifications app, This phone: the test notification can simulate a group, and a new Simulate doorbell call block rings the phone (camera, start delay, ring time, optional simulated end); needs a viewer with host API 17

## [0.1.65] - 2026-12-16

### Changed

- A scheduled state summary names a consumable in your language even when its alert was opened by an older version

## [0.1.64] - 2026-12-16

### Changed

- The live view opened from a notification can talk back on a camera with two-way audio, when you may talk on it

## [0.1.63] - 2026-12-16

### Changed

- An app notification's media is now opened by the phone's own device credential from the delivery it belongs to, instead of a signed link
- An app notification's live view and rule buttons are now opened with the phone's own device credential by camera, delivery and code, instead of signed links
- A rule that notifies a group now gives every app member its own media and rule buttons, opened with the phone's own sign-in; the phone test push uses the same media paths

## [0.1.62] - 2026-12-16

### Changed

- An occupancy arrival notification whose subject is a parked car now shows the frame from the moment it was seen, not a live photo taken a sustain window later

## [0.1.61] - 2026-12-16

### Changed

- The app's test-push camera and the rule editor's device pickers use the viewer's standard selector (searchable, Select all, long lists) when the viewer has it; an older viewer keeps the previous lists.

## [0.1.60] - 2026-12-16

### Changed

- Notifications app: Settings pages are tabs, Activity shows only your own notifications, clusters close notifications into one card and pages older days on scroll, and a link to a rule's history opens Activity filtered to it
- A live view sent through a notification group is minted per member for that member's owner; an app member shows the group's name, icon and colour as the sender
- A scheduled summary notification can use {{item}}: it lists the names of the items it covers, comma-separated and in the operator's language
- The app scrolls its screens in the kit screen scroller (host API 13), so the last rows are never hidden behind the bottom nav; it needs a viewer with host API 13
- The live view in a notification hides the camera name, the linked-devices bulb, More actions and PTZ, keeping only the speaker

## [0.1.59] - 2026-12-15

### Changed
- A snooze pressed from a typed push action opens the same per-rule snooze as the link button, and Delete removes the delivery's history record.
- A notification deleted from the app stays deleted after a hub restart: the delete leaves a tombstone that the boot replay respects, collected at the usual history age.
- Deleting a delivery from the app no longer skews history pages or the rules last-run read, a send finishing mid-delete cannot bring it back, and the app can only snooze for the durations the rule offers.

## [0.1.58] - 2026-12-15

### Changed

- Snooze buttons default to 30 minutes, 2 hours and 24 hours

## [0.1.57] - 2026-12-15

### Changed

- Device events, appliance and calendar notifications and device facts (battery, consumables, window open) are the Home category; timelapse, summary and export notifications are Detections

## [0.1.56] - 2026-12-15

### Changed

- Notifications Activity: the timeline draws flat, entry bodies render formatted, and Copy / Export JSON use the phone clipboard and a real .json share, on viewers that offer them

## [0.1.55] - 2026-12-15

### Changed

- The Notifications app's History section becomes Activity: one timeline of notifications and recording exports, with their files, a detail view to play, download and delete them, and filters (the filters apply to the days loaded so far)
- The Activity timeline opens at its newest entry in 30-minute rows, and its footer clears the bottom bar
- The Notifications app's Activity has a Timeline and a List view (remembered per device), the entry detail opens beside the list on a wide screen, and an entry can be copied, shared or exported as JSON

## [0.1.54] - 2026-12-15

### Changed

- Notifications app: opens on History, with Rules and a Settings section (Targets and Snooze moved under it), and can be opened at a place by launch parameters
- Notifications app: Settings › This phone shows this phone's push status and sends a test notification (viewers with host API 10)
- Notifications app: History shows delivery pictures and an admin Mine / Everyone scope; a rule switched off by a deleted device says why
- Notifications app: a rule's row menu can snooze it for 30 minutes (or end the snooze); This phone shows a pending state until the host has read the push status
- Notifications app: Settings > Alarm (admin) with the panel, per-mode sensor tables and delays
- Notifications app: an admin sees each rule's last run and its delivery history from the rule menu
- The Notifications app: an admin can dry-run a rule's draft against the last hour and fire a saved rule with Test now, as in the viewer
- The Notifications app: an alarm rule's editor links to Settings > Alarm (asks first when the rule has unsaved edits)
- The Notifications app: on a hub that does not accept a digest write, every digest rule row is read-only

## [0.1.53] - 2026-12-15

### Changed

- Notification rules can filter a lock notification by who operated it and how (lockUsers, lockMethods); the lock's operation is awaited briefly after its state edge, and {{lockUserName}} / {{lockMethod}} are available in the text

## [0.1.52] - 2026-12-14

### Added

- Notification rules: a scheduled send can be verbatim (the rule's own title and body, no summary appended), and an appliance-cycle rule can state its own minimum duration and energy

### Changed

- A state-summary line now names a provider's consumable (e.g. the clean water tank) in the summary's language, like the single alert
- Forgetting a cluster node now closes the open system states (crash loops, inference outages, available updates) that named it.
- A state-summary line now names a provider's consumable (e.g. the clean water tank) in the summary's language, like the single alert
- The native-app rule editor now names the finished appliance cycle condition and explains why an occupancy rule drops it
- The app's pages scroll under the shell's bottom bar and end with its inset, so the last row clears it (needs viewer host API 8; an older viewer is unchanged)

## [0.1.51] - 2026-12-14

### Changed

- A viewer test push that asks for the live view now carries a live view link, like a rule notification
- Each notification gets a category judged per event, and rules on the old Admin/Alarm/Regular rows move to the new recipient audiences at boot without losing an enabled target
- The notification device label asks the shared container predicate; behaviour unchanged

## [0.1.50] - 2026-12-13

### Added

- The Notifications app now offers the notification buckets you may post to when you pick where a rule delivers

### Changed

- The notification rule editor still lists your own notifiers when the notification buckets cannot be read, and only blocks saving a rule that targets a bucket.

### Fixed

- The Notifications app shows a notification bucket's name, not its id, in the Rules and History tabs

## [0.1.49] - 2026-12-13

### Added

- A person may address a notification rule to a bucket they are allowed to use
- A rule saved against a notification bucket is re-checked at send time; external bucket posts appear in the History
- The notification History shows bucket posts on every page, and a paged History no longer steps over a post

## [0.1.48] - 2026-12-13

### Added

- A notification rule can attach the audio of the event; when the audio is missing the reason is logged

## [0.1.47] - 2026-12-12

### Changed

- The live-view exchange of an app notification also returns the hub base and the camera id for camera controls
- The scheduled energy summary now carries peak powers and percentage shares (solar, battery and grid share of the house, heat pump, export, self-sufficiency) as template variables and attaches an infographic image; switch it off per rule with Attach the infographic
- A failed notification retry now logs a warning, reuses its unclaimed live-view link instead of minting a new one, and deleting a rule cancels its pending deliveries (an unreadable rule never does).

## [0.1.46] - 2026-12-12

### Changed

- A notification that carries a live view now logs the grant it minted, so a delivered live view can be told from a dropped one.

## [0.1.45] - 2026-12-12

### Changed

- A notification to a group is sent once and never retried; a failed or timed-out member is only recorded.

## [0.1.44] - 2026-12-12

### Fixed

- A notification carries the id of the outbox row that delivers it, so a group recognises a retry of one delivery and never confuses two.

## [0.1.43] - 2026-12-12

### Changed

- A notification rule on consumable events can now name which consumables it speaks about, or leaves out, so one rule can report only food and water while another skips them

## [0.1.42] - 2026-12-12

### Changed

- A sensor dwell rule now reports, per sensor, whether it is holding, owed, notified or unknown, and what its gates read, from memory without touching a device.

## [0.1.41] - 2026-12-12

### Changed

- Testing a rule that notifies when a sensor stays in a state too long now sends the real "still open" notice, and a rule gated on a device reading says whether that gate currently passes, fails or could not be read

## [0.1.40] - 2026-12-12

### Changed

- Notification rules can gate on a device number (for example only while the rain rate is above a floor); an unreadable or stale reading never fires the rule
- A sensor-dwell rule gated on a device number or state waits for the gate instead of spending its notice, and a new shower in a still-open window notifies again
- The viewer's notification rule editor shows a device reading gate as a read-only summary

## [0.1.39] - 2026-12-11

### Changed

- New notification rule kind: a scheduled energy summary of one energy-system device over the last N hours (produced, exported, imported, house, heat pump, battery)
- A notification rule can attach a live-view link: the phone exchanges a one-shot grant for a 10-minute single-camera viewer token
- New app icon in the shell, drawn for this app in the shared Dominevo style
- Notification schedules can be limited to a season or to holidays
- Notification rules notify when a sensor stays in a state for a set time, with repeats and an end notice
- A sensor dwell notice shows the live picture of the cameras linked to the sensor, and its repeats are no longer held back by the rule cooldown

## [0.1.38] - 2026-12-11

### Added

- The notification centre makes the media of a test push: a snapshot, and a gif or video cut from the camera's clip ring, as links

### Changed

- A second media test for the same user while one is still running is refused as busy instead of cutting the clip ring twice
- Motion history chart polls the slim motion list, and a motion episode that already holds its full hour of per-second timeline stops rewriting it every minute

## [0.1.37] - 2026-12-11

### Changed

- Declares the viewer plugin host API from the shared @dominevo/viewer-kit types instead of its own ambient copy (no change to the app)

## [0.1.36] - 2026-12-11

### Changed

- The Notifications app's rule editor now uses the same tabs as the admin rule dialog (Rule, Cameras, Conditions, Notification, Actions, Advanced), with a tab holding a problem marked and Save / Discard shared across them
- Notification rule editor: the Snooze buttons chips and their hint show durations ("15 min", "2 h") instead of raw keys
- Cameras with audio analysis report each recognised sound and each loud peak to automations, so an audio trigger can act on them; a loud peak is reported even during a recognised sound or one not yet confirmed
- A loud-noise audio trigger no longer misses a bang that follows a quieter sound within 20 s: a level peak clearly louder than the last reported one is reported too.
- The notification centre decides which users may see a device through the same scope model the API enforces, not the retired per-user allowedDevices
- The notification centre decides which users may see a device through the same scope model the API enforces, not the retired per-user allowedDevices Intended widening: a non-admin is now notified for every device their access scopes let them see (the old per-user map could narrow it); an `{addon: '*'}` map is frozen at the devices that exist today, later devices need a new grant.

## [0.1.35] - 2026-12-10

### Changed

- A track's face and plate reads are no longer dropped after three lost frame leases; the step resumes when the track is next observed, up to 3 times per step per track, and every give-up is now logged.
- Notification rule editor: a selected camera or device chip shows its name again (the label was drawn in the accent colour on an accent fill).

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.34] - 2026-12-10

### Changed

- The rule store writes a system rule through the shared stored-form composition (no behaviour change)
- A notification rule can no longer name the class package on an immediate or track-end delivery (a parcel is a package-event rule); stored rules keep loading and are reported once
- Notification-rule schedules resolve sunrise/sunset against the site location, falling back to the clock when it is unknown.
- A notification-center history read can now list every person's deliveries for an administrator (allUsers); anyone else asking is refused
- Notifications Rules tab: on the wide desktop table Name, Kind, Targets and Last fired are filled in, and the filter bar is one multi-select per dimension (Kind, State, Target, Scope)
- Notifications Targets and Snooze tabs: Name, Type, Scope and Until are filled in on the wide desktop table
- A notification for an addon event with a subject (e.g. one series) now offers both snooze windows: silence this subject, or the whole rule
- Notification rules and device mutes now report which devices they refer to, and what a device delete would do to them
- The notification centre mints the action buttons of a notification sent by an automation, on the same single-use link as its own buttons (planning#1102).

## [0.1.33] - 2026-12-08

### Changed

- Rebuilt against updated dependencies.

## [0.1.32] - 2026-12-08

### Changed

- The Notifications app rule editor lets a device-attention rule notify errors only or warnings too; new rules start with errors only

## [0.1.31] - 2026-12-07

### Changed

- Device-attention notifications list the fault wording without its raw vendor code
- An addon event's notification title and body are worded in the recipient's language from the addon's own translations
- Notification delivery log lines now say whether a tap link was sent (origin and path only) and why a camera notification has none

## [0.1.30] - 2026-12-07

### Added

- A new admin action nc.discardPending throws away every notification, of one rule or of all rules, that is still waiting to be delivered, including those the outbox had not loaded yet; nothing is dropped automatically.

### Changed

- The notification editor's device picker groups and filters by area instead of site zone
- Notification delivery no longer runs one row at a time: every due row is sent concurrently, a target can set maxConcurrent to bound its in-flight sends, a send still unsettled after 120 s is logged as slow but keeps its slot and is never repeated while it runs (it is abandoned and retried only after 10 minutes), a target's maxConcurrent applies from the very first delivery pass after a start, at most 256 sends run at once, and a send already in flight when a rule's pending notifications are discarded still goes out, but its late result is ignored and cannot revive the row.
- An unreachable target catalog is logged once per interval with a failure count, not on every outbox tick.
- The SigLIP2 CLIP image model lists its verified fp32 ONNX build
- The CLIP encoder honours a model's input normalization, so siglip2 vectors are no longer mis-scaled
- The embedding encode leg refuses a last-resort model build, so it never writes mixed-build vectors into the index

### Fixed

- Discarding a rule's pending notifications now reads past stored rows the outbox cannot parse instead of stopping at them.
- Notification delivery is fair across rules and targets: a bulk rule can no longer starve another target's alerts, delivery to different targets runs in parallel, a backlogged rule is logged, and a message folded into a group summary reads sent only once the summary was delivered.

## [0.1.29] - 2026-12-06

### Changed

- Notifications app: removed code and strings left over from the old section screens.
- Notifications app: the History filters (kind, rule, notifier, camera, status, age) now search the whole delivery history on the hub instead of only the pages already loaded, and a target without an on/off state no longer shows a switch.

## [0.1.28] - 2026-12-06

### Changed

- The alarm's {{locations}} names a device by its area path (House / Floor 1 / Lounge) when it sits in an area.
- Notifications app: Rules is one table for every rule kind with Kind, State, Target, Camera and Source filters, search, sortable headers, a stable order, an instant on/off switch and a row menu (Duplicate, Delete with a named confirm); non-admins only receive their own rules; the app opens on Rules and History is last.
- The Notifications rule editor opens as a full screen with Back instead of a sheet, with Duplicate and Delete in its menu and a Notify me switch per own notifier; a shared rule is read-only except those switches
- A climate window notification offers a Spegni button that turns the climate off
- Notifications app: Targets, Snooze and History are filterable tables like Rules, with search, filters and sort, a row menu for edit, test, delete and end now, and a detail for each delivery

## [0.1.27] - 2026-12-06

### Changed

- Notifications app: History, Rules, Targets and Snooze are now sections of the app's bottom bar, each with its own toolbar; the app opens on History, and "My devices" is now "Targets" (needs viewer 0.1.51 or newer)

## [0.1.26] - 2026-12-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.25] - 2026-12-06

### Changed

- The Notifications app opens the rule editor again, and toggling a rule no longer moves it in the list

## [0.1.24] - 2026-12-05

### Changed

- Notifications name a personal device by its type label.
- A rule button with confirm also mints a direct run URL, so a notifier that can demand an unlock skips the confirm page
- A parked car that drives away is now retired within seconds of leaving when its departure was witnessed on camera, instead of waiting for the 5-minute timeout.

## [0.1.23] - 2026-12-05

### Changed

- Notification rules addressed to users no longer notify people about a device owned by someone else unless it was shared with them
- A user's notification rules also reach the targets shared with them; revoking a share stops it at once
- Targets that used to be global now belong to an admin, so the verdict and add-on update buttons appear on their notifications like on any owned target

## [0.1.22] - 2026-12-05

### Changed

- A disabled hub user no longer receives notification-rule messages.
- The Notifications app has its own icon in the viewer's apps drawer: the drop mark with a bell, matching the Media app.
- Fixed: the Notifications app no longer fails to load with "expected void, received object".

## [0.1.21] - 2026-12-05

### Fixed

- A parked car the model briefly stops seeing no longer flips its zone to free before the track closes.

## [0.1.20] - 2026-12-05

### Changed

- A Notifications app in the drawer for every user: your rules (create, edit, enable, delete, opt out per device), snooze windows and your notification devices.
- Notifications app: History tab of your own deliveries, snooze for everyone and by class, create/edit/test your notification devices, and the rule editor's notification and advanced sections
- Notifications app: the rule editor now has conditions (zones, people, plates, leave-outs, quality bars), per-notifier overrides and the AI sentence; the notifier editor offers linked instances and device discovery
- The Notifications app's rule editor now has the full set of rule kinds, conditions, media, grouping, schedule and per-notifier overrides of the viewer
- The Notifications app can now create, edit, enable and delete timelapse and summary (digest) rules, with the same fields as the viewer; rule test, dry-run and last-run come with the admin sections.

## [0.1.19] - 2026-12-04

### Changed

- A parked car whose motion session closed now keeps counting in its zone until two spaced, non-blind reads confirm it left, so a weaker node reading nothing no longer fires a false free edge and a duplicate occupied one.

## [0.1.18] - 2026-12-04

### Changed

- Favouriting a track is served by the new setTrackFavourite method

## [0.1.17] - 2026-12-04

### Changed

- Parked-object diagnostics: one rate-limited debug line per entry says why a frame confirmed, struck or ignored it, and every TTL retirement now names its proof basis (planning#923).
- A large parked car that drives away now frees its zone within seconds, and a parked car is no longer retired by the TTL just because another vehicle was seen elsewhere (planning#923).

## [0.1.16] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.15] - 2026-12-03

### Changed

- A notification of an addon event whose kind names its subject (a series) now offers snooze buttons that silence only that subject, not the whole rule

## [0.1.14] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.13] - 2026-12-02

### Changed

- System event tap links open the device page through the shared URL builder
- Added the notification-rule draft action: describe a rule in plain words and get a rule to review.

## [0.1.12] - 2026-12-02

### Fixed

- A dropped addon event now logs why it was dropped (the kind was not declared).

## [0.1.11] - 2026-12-02

### Changed

- A notification-center snooze can silence one payload value of an addon event (for example one series) and its end-of-window digest names the filter

## [0.1.10] - 2026-12-01

### Added

- Notification rules can fire on an event an addon declared (system event kind addon-event), with its payload in the text

### Changed

- Notifications word provider faults and consumables in your language, and the members of a grouped online/offline notification keep their own title and body in history

## [0.1.9] - 2026-12-01

### Changed

- Notification class nouns (Dog, Cat) are translated again: the addon ships the framework catalogs and warns at boot when they are missing

## [0.1.8] - 2026-12-01

### Fixed

- A device fault notification's Confirm button reads the same in every language, with the fault code when several faults are listed.

## [0.1.7] - 2026-12-01

### Changed

- Notification action labels are read through the VocabText reader (no visible change)
- Notification captions and class nouns read the event-kind names from the delivery language's catalog
- The AI analyst language clause is a per-language instruction, no longer an inline en/it pair
- The AI verdict sentences of a notification rule (confirmed / not confirmed) now live in the notification text catalog beside the other notification texts; wording is unchanged.

## [0.1.6] - 2026-12-01

### Changed

- A notification command label is read in the delivery language from the framework catalogs.

## [0.1.5] - 2026-11-30

### Added

- A device fault notification sent to a person's own destination now carries a Confirm button that acknowledges that fault on the device.
- A device fault notification offers a Confirm button only for faults the device can actually acknowledge.

### Changed

- The addon name and description are translated; Italian included

## [0.1.4] - 2026-11-30

### Changed

- Reads the active provider of a device binding from its addon, as bindings no longer carry a kind
- The face suggestion-threshold readout is available in Italian.
- Page text bypassing the translation call is now marked as non-translatable (units, flags, dev shells); no visible change

## [0.1.3] - 2026-11-30

### Changed

- The list of languages is read from one registry instead of being repeated; no behaviour change.
- The detection, tracking, retention, audio, package and face-recognition settings are shown in Italian when the hub language is Italian (242 texts).

## [0.1.2] - 2026-11-29

### Changed

- The Dominevo app link and the hosted viewer are now viewer.dominevo.app.

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- Imports the Node-only helpers it uses from @dominevo/types/node; no behaviour change

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-post-analysis, restarting at version 0.1.0.

## [1.2.734] - 2026-11-27

### Changed

- Motion events now keep where the motion regions were over the whole episode (one sample per second, up to 6 boxes), not only on the first frame

## [1.2.733] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.732] - 2026-11-26

### Changed

- Timelapse notifications name the camera even when they are sent right after a restart.

## [1.2.731] - 2026-11-25

### Changed

- A hub restart no longer sends a group 'devices offline' for accessories: an offline from a cold device directory is held until the directory loads, and an accessory or unknown device is dropped when it would be announced

## [1.2.730] - 2026-11-25

### Changed

- A restart no longer announces devices as back online while their integration has not answered yet.

## [1.2.729] - 2026-11-25

### Changed

- The confirmation page of a notification button now names the device instead of showing its numeric id
- Device online/offline notifications now wait for the new state to hold for 90 seconds; a device that comes back within that time sends nothing

## [1.2.728] - 2026-11-25

### Changed

- A notification button set to ask for confirmation opens a confirm page first; a background tap can no longer run it, so one accidental tap never unlocks a door

## [1.2.727] - 2026-11-24

### Changed

- A device that is only unknown after an integration restart no longer raises a device-offline notification
- A lock or contact marker whose camera snapshot failed at the moment of the event now gets its picture attached a few seconds later instead of staying empty.

## [1.2.726] - 2026-11-24

### Changed

- Device and stream online/offline notifications wait 15 seconds of stable state instead of 5 minutes.

## [1.2.725] - 2026-11-24

### Changed

- Notification rules carry the ids of their tags, so renaming a tag no longer detaches it from a rule
- Detail enrichment no longer re-requests camera frames whose native lease already expired; one expired handle is dropped for every track at once.

## [1.2.724] - 2026-11-23

### Changed

- A camera stream that drops and comes back within 5 minutes no longer sends offline/online notifications, the same window devices already had

## [1.2.723] - 2026-11-22

### Added

- Notifications carry their rule, event type and detected class so a notifier group can filter per member

### Changed

- Notification rules: device command messages and the outcome filter are ok or failed.
- A warning fault of a device now reaches notification rules, carrying its severity; a rule can be limited to warnings or errors, and a warning is delivered one priority level lower

### Fixed

- The events maintenance log no longer fills with empty 'device deleted' rows from the periodic removal replay (one row per deleted device per node every 6 hours)
- Notification rules: a rule that filtered device commands by a retired outcome still loads, as the done outcome.

## [1.2.722] - 2026-11-22

### Changed

- Rebuilt against updated dependencies.

## [1.2.721] - 2026-11-21

### Changed

- A device attention notification names every active fault with its code and label in the default text, and the resolved one names what cleared

### Fixed

- Notification rules see an alarm-panel command nested inside an action's choose, parallel or repeat when deciding whether a rule belongs to the alarm.

## [1.2.720] - 2026-11-20

### Changed

- A sensor notification now takes a live picture of every linked camera instead of attaching the camera's cached frame, so a door sensor linked to a mains or awake battery camera no longer ships without a picture.
- A camera's own event picture is now taken live from an awake camera instead of reusing its cached frame, and a camera just woken for a sensor notification is asked once more if its frame is still old.
- An alert notification now carries the alert's own action: an open link on the public address, and for a custom action a one-tap button that runs it; a rule can switch it off (offerAlertAction).

## [1.2.719] - 2026-11-20

### Added

- A notification rule on a device fault can be narrowed to fault codes; the message can use {{faultCode}}, {{faultLabel}} and {{faults}}

## [1.2.718] - 2026-11-19

### Fixed

- A stored-media rebuild pass treats a node with no usable inference device as unfit and moves on to another node

## [1.2.717] - 2026-11-18

### Changed

- Notifications never show a device's numeric id: a device that could not be named reads as (unnamed) instead.

## [1.2.716] - 2026-11-18

### Changed

- A parked car with a wide, flat box now settles as stationary and is never taken for one that drove off: stillness (the still window, a split track's continuation, and the moved check at promotion) keeps the old rule and adds one exception for a flat box only: sideways wander within 0.35 of its median width is still, as long as vertical wander stays within 0.35 of its short side; any box that is not flat, people included, is judged exactly as before

## [1.2.715] - 2026-11-18

### Changed

- Sensor events on the timeline record only what the device reported, never a command still waiting for confirmation.

## [1.2.714] - 2026-11-17

### Changed

- Birth confirmation re-judges a new subject on a window four times its size instead of a tight crop, so real people at a distance are no longer retracted as false births; a track shorter than 1.5 s or with fewer than 4 sightings is no longer hidden as motionless scenery.

## [1.2.713] - 2026-11-17

### Changed

- A linked camera is woken on an unknown state only when it sleeps; a device that only reports a battery is no longer woken

## [1.2.712] - 2026-11-17

### Changed

- The zones alarm panel reports codeRequired: false.

## [1.2.711] - 2026-11-17

### Changed

- Notifications name a Workload device by its type label

## [1.2.710] - 2026-11-16

### Added

- Notification rules keep operator tags; renaming or removing a tag in the tag manager updates the rules too

### Changed

- Summary, timelapse and calendar-events rules keep operator tags; only an admin can set them

## [1.2.709] - 2026-11-15

### Changed

- Rebuilt against updated dependencies.

## [1.2.708] - 2026-11-15

### Changed

- A plate whose sharper read missed its live crop keeps the earlier crop, and a plate saved with no crop now records why; saved vehicle and person samples list a mediaId or a key frame with its box so every sample can be drawn, and a sample can be moved to another vehicle or person

## [1.2.707] - 2026-11-15

### Changed

- A sensor, button or lock notification is titled with the device and its state, and a camera going offline or coming back is titled with its name.

## [1.2.706] - 2026-11-14

### Changed

- A grouped burst of one kind is titled with what happened — devices back online, low batteries, consumables to replace, critical alerts — instead of the section or the rule name.

## [1.2.705] - 2026-11-14

### Fixed

- A grouped burst of alerts is titled with its rule name instead of ": 2"

## [1.2.704] - 2026-11-14

### Added

- Notification Center can now author rules on a storage drain's progress and completion events (#538).

## [1.2.703] - 2026-11-13

### Changed

- Detection notifications are titled with the subject and the place, not the rule name.
- Grouped device, node and update notifications are titled with the count, not the rule name.
- Notification copy names the event: a timelapse window, a low consumable, a disarm, a device command and a finished appliance cycle.
- An update restart and its return send no push, and history keeps the title and body that were sent.
- A node that does not come back within 10 minutes of an update restart is notified once.

## [1.2.702] - 2026-11-13

### Changed

- Notifications name an Energy system device by its type

## [1.2.701] - 2026-11-13

### Changed

- A post-analysis restart no longer sends a 'back online' push for devices whose offline was never notified (an offline younger than the 5-minute hold-off hydrates as a silent bounce).

## [1.2.700] - 2026-11-13

### Changed

- A notification rule saved with the retired thermostat device type matches climate devices again

## [1.2.699] - 2026-11-12

### Changed

- The snooze exemption for alarm rules reads the vocabulary action of an Action's command steps.
- Notifications about a device that hangs off another one name it with its parent, e.g. 'Battery (System)': battery, offline/online, commands, consumables, alarm sensors and the state summary
- A device's label in a notification is one parenthesis: 'Battery (System · Sensor)', never 'Battery (System) (Sensor)'.
- A detection, timelapse or digest notification names a child device with its parent too: 'Battery (System)'.
- A low-battery alert on a device that no longer has a battery (the Enpal storage battery) closes by itself, silently, after two refreshes agree.
- A child sensor's notification title names its parent too, and a device's own parenthesis is no longer mistaken for its parent.

## [1.2.698] - 2026-11-12

### Changed

- Notification rules can match a settled device command (device-command), with English and Italian texts.
- A notification about a device shows the device type beside its name.

## [1.2.697] - 2026-11-12

### Added

- System-event rules send one summary when several devices change within a few seconds.

## [1.2.696] - 2026-11-12

### Changed

- The stream-health intake comment now states that a battery connection error is emitted only after the broker has held it for the sustained window, for the whole camera.

## [1.2.695] - 2026-11-12

### Changed

- A large parked car stays parked when its box covers the centre of a smaller parked car.

### Fixed

- A large vehicle passing in front of a small parked car no longer marks that car as departed.

## [1.2.694] - 2026-11-12

### Changed

- Rebuilt against updated dependencies.

## [1.2.693] - 2026-11-10

### Changed

- A rule's per-target settings (priority, text, schedule, picture kind, buttons) now apply to every delivery the rule makes: event alerts, summaries, timelapses and calendar digests.

## [1.2.692] - 2026-11-10

### Changed

- A rule's targets each have their own settings: title and body, priority and an active schedule; a target outside its schedule is skipped and logged, and every target receives only the fields its notifier delivers.
- A title-only target (Alexa) whose rendered title is empty now speaks the rule's body, cut to the title limit, instead of nothing.

## [1.2.691] - 2026-11-10

### Changed

- A summary or timelapse notification no longer evaluates braces that sit inside a camera name or the AI sentence: only the text you wrote is rendered as a device template

## [1.2.690] - 2026-11-10

### Changed

- Notification rules and buttons run Actions from the Actions page; existing rule actions and sequences are converted to Actions on the first start
- A rule fire's Action that presses the alarm panel is attributed to that fire; an Action press with no fire is refused while the arm excludes sensors

## [1.2.689] - 2026-11-09

### Changed

- Notification rule titles and bodies may carry device value templates

## [1.2.688] - 2026-11-09

### Changed

- Internal: the instance form comments and specs follow the one instance door

## [1.2.687] - 2026-11-08

### Changed

- Alarm panel integration is seeded through the single instance create door

## [1.2.686] - 2026-11-08

### Changed

- The Notification Center integration now keeps an instance record under its registry id

## [1.2.685] - 2026-11-08

### Changed

- Comments and the addon template no longer name the retired addon-level settings hooks; they point at the scoped settings API.

## [1.2.684] - 2026-11-07

### Changed

- A sensor notification without a custom title is now titled with the sensor's name instead of the rule's, and a battery camera that answers awake with no or an old picture is woken once for the linked still

## [1.2.683] - 2026-11-07

### Changed

- System-event rules send per delivery mode (start, clear, schedule); existing rules keep their behaviour and a migration rewrites them

## [1.2.682] - 2026-11-07

### Changed

- The default Italian title of an appliance finished notification reads "<name> ha finito"

## [1.2.681] - 2026-11-07

### Changed

- Fleet-default analytics settings no longer offer the per-camera tracking-tape switch, so one click cannot arm continuous recording on every camera.

## [1.2.680] - 2026-11-07

### Fixed

- A Correct / Wrong tap on a detection notification now saves the frame you were shown as a retraining example, so the track appears on the Training page and in the viewer; taps already made are backfilled at the next boot

## [1.2.679] - 2026-11-07

### Changed

- Pipeline analytics retires its stale face-threshold keys through a one-time ledger migration.
- Face rescore interval and cluster model pin are read from the orchestrator's scoped cluster values (same keys, same refresh)

## [1.2.678] - 2026-11-07

### Changed

- The face matching form's derived suggestion floor is also served through the scoped settings overlay; the readout is unchanged.

## [1.2.677] - 2026-11-07

### Changed

- The notification centre reads its targets from the instances of notification-output
- Notification and retrain AI-profile reads go through the AI profile instances.

## [1.2.676] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.675] - 2026-11-06

### Changed

- Notification targets are instances of the notification function: Telegram, Home Assistant, Alexa and the rest keep their ids, switches and secrets, and rules naming them keep dispatching

## [1.2.674] - 2026-11-06

### Changed

- A supply that reports only a fill level now raises low at 10% or less and empty at 0
- Detection verdicts sent from notification buttons are shown again in the retrain view after the analytics runner restarts

## [1.2.673] - 2026-11-06

### Changed

- A node going offline for a planned update is now notified ("restarting for an update") instead of silenced, so its back-online always has its offline, even across a notification-center restart
- A finished appliance cycle whose run was aborted, used almost no energy or lasted under three minutes is no longer notified; the drop is logged.

## [1.2.672] - 2026-11-06

### Changed

- The crash-loop notification names the core block or addon and the real cause.

## [1.2.671] - 2026-11-06

### Changed

- Stored media can be counted per storage location (rows, bytes, unstamped, unknown location) for the support report

## [1.2.670] - 2026-11-05

### Changed

- Fixed: the face-recognition switch and the parked-object suppression switch shared one setting, so turning one on or off flipped the other; each now has its own setting, and your current choice is carried into both
- The analytics settings are now declared per capability (face recognition under face-gallery, the rest under pipeline-analytics); the form you see is unchanged

## [1.2.669] - 2026-11-05

### Changed

- Embedding encoder model setting is declared on the cluster hook; the form and stored value are unchanged.

## [1.2.668] - 2026-11-05

### Changed

- The finish notification's cycle facts match a run that ended up to 30 minutes before the announcement

## [1.2.667] - 2026-11-03

### Changed

- A package delivery with no stored key frame now writes its picture once, so a rule asking for an image no longer ships text-only.
- An appliance cycle that started before a restart now raises its finished notification: the transition gate seeds its last running state from history instead of dropping the first off.

### Fixed

- A sensor notification now wakes a sleeping battery camera even when its snapshot state could not be read, so the alarm keeps its picture; the read failure is now logged with its cause
- A sensor notification now re-polls a linked camera whose first frame is older than the event, instead of dropping it, for up to a few seconds

## [1.2.666] - 2026-11-02

### Changed

- An alarm triggered by a sensor now names the location and what changed: "Intrusione: Lavanderia — Serratura lavanderia aperta", one entry per device
- A sensor slice that passes the transition gate is now logged at debug with its device, state word and change time, so an unexplained alarm names its slice
- A lock whose first reading was a stale open word or had no change time no longer turns the real locked word into a transition after a provider restart
- Enum sensors no longer trigger notification rules on every refresh: only a changed value counts.

## [1.2.665] - 2026-11-02

### Changed

- A finished-cycle notification whose custom template drops the run summary is now logged once per rule; the cycle default text is served to editors
- A parcel the model sees inside a scene-difference zone now opens a candidate, a lower-confidence continuing box keeps it alive, and a day-to-IR switch no longer blinds the scene check
- A courier who never became a tracked person no longer blocks a parcel delivery: person-sized motion beside the drop-off zone backs the candidate

## [1.2.664] - 2026-11-02

### Changed

- A package notification's still is now taken from a live camera frame when the look frame's handle has expired, so parcel notifications on cameras like 615 carry their picture again.

## [1.2.663] - 2026-11-02

### Changed

- A sensor or alarm notification now wakes a sleeping battery camera once, waits up to 15 s for its still, and a rule can opt out

## [1.2.662] - 2026-11-01

### Changed

- An appliance that finishes its cycle now notifies by default as "<Device> ha terminato dopo N minuti", and the text can carry the energy used
- The appliance finish notification reads the recorded run, so duration and energy survive a restart.

## [1.2.661] - 2026-11-01

### Changed

- A capture request now expires exactly at its deadline instead of one millisecond after, so an abandoned confirmation crop no longer holds the head of the lane and sheds key frames.
- Notification templates: {{camera}} is now {{device}}. Your saved rules, timelapse captions and text overrides are rewritten once at the first start; {{camera}} keeps rendering in a template an older app still writes

## [1.2.660] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.659] - 2026-11-01

### Changed

- Notification rules fire once per appliance start/finish (running-state flip), not on every status refresh

## [1.2.658] - 2026-11-01

### Changed

- A still object whose notification was delivered is no longer discarded while its Correct/Wrong buttons are valid, so the verdict tap finds its track.

## [1.2.657] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.656] - 2026-10-31

### Changed

- A lock reporting door-open counts as an opening for the alarm.

## [1.2.655] - 2026-10-31

### Changed

- A verdict tapped after the track is gone keeps the notified subject on the stored still; new "Wrong label, class OK" button on detection notifications
- Notification sequences accept a device-domain target and are rewritten to the target shape once at start
- Sun times moved to the shared time module (no behaviour change)

## [1.2.654] - 2026-10-30

### Changed

- A camera you switched off is no longer listed as offline in the state summary and no longer sends an offline notification
- A package-delivered notification now carries a picture of the parcel and its gif, even when the parcel was spotted without a track and the AI confirm took several seconds

## [1.2.653] - 2026-10-30

### Changed

- A node that announced an update is no longer reported offline for 10 minutes; if it comes back nothing is sent, otherwise the offline says it went down while updating

## [1.2.652] - 2026-10-29

### Changed

- Node update notifications for the desktop app and the container image keep their own slot, so they never swallow a server update on the same node

## [1.2.651] - 2026-10-29

### Changed

- The live detection overlay no longer shows boxes from replayed pre-roll frames

## [1.2.650] - 2026-10-28

### Changed

- A Correct/Wrong tap on a notification whose track has already been discarded now still saves a training frame from the recording, into the Notification verdicts collection.

## [1.2.649] - 2026-10-28

### Changed

- The Notification center now appears under System on the Integrations page
- A notification rule passes the delivery parameters its target's notifier declares (such as Echo mode and volume) along with the message.

## [1.2.648] - 2026-10-28

### Changed

- Battery alerts, state summaries and analytics history read device values by their quantity name after the field rename

## [1.2.647] - 2026-10-28

### Changed

- The parked-object appeared/departed event now names the zones the object is in

## [1.2.646] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.645] - 2026-10-28

### Fixed

- A track read now answers only for the camera it was asked under

## [1.2.644] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.643] - 2026-10-27

### Added

- Post-Analysis: Post-Analysis bundle — enrichment, embedding-encoder, pipeline-analytics. Multi-entry npm package shipping addons that consume pipeline output.
- Provides the addons Embedding Encoder, Pipeline Analytics.
