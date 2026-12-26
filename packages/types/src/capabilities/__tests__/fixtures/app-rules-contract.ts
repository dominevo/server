/**
 * One example of every shape of the addon rules (`app-rules`, `notification-source`, planning#1504).
 * The schema is frozen: the hub's specs and every app compare themselves with THIS object.
 */
export const appRulesContractFixture = {
  inputs: {
    listSources: {
      locale: 'it',
    },
    listSourcesForOther: {
      ownerUserId: 'u-anna',
      locale: 'it',
    },
    list: {
      addonId: 'calendars',
      mine: true,
      locale: 'it',
    },
    save: {
      addonId: 'calendars',
      kindId: 'reminders',
      id: 'reminders:u-anna',
      ifRev: 1789000000000,
      name: 'Calendar reminders',
      enabled: true,
      config: {
        destinationIds: ['t-phone'],
        mute: null,
      },
      locale: 'it',
    },
    saveNew: {
      addonId: 'calendars',
      kindId: 'digest',
      name: 'Morning',
      enabled: true,
      delivery: { keepInFrontMin: 5 },
      config: {
        targetIds: ['t-phone'],
      },
      locale: 'it',
    },
    saveNewForOther: {
      addonId: 'calendars',
      kindId: 'digest',
      ownerUserId: 'u-anna',
      name: 'Morning',
      enabled: true,
      config: {
        targetIds: ['t-phone'],
      },
    },
    setEnabled: {
      addonId: 'calendars',
      id: 'd-1',
      enabled: false,
      locale: 'it',
    },
    delete: {
      addonId: 'calendars',
      id: 'd-1',
      locale: 'it',
    },
    test: {
      addonId: 'study',
      kindId: 'words',
      config: {
        minutes: 20,
      },
      locale: 'it',
    },
    testForOther: {
      addonId: 'study',
      kindId: 'words',
      ownerUserId: 'u-anna',
      config: {
        minutes: 20,
      },
    },
  },
  listSources: {
    sources: [
      {
        addonId: 'calendars',
        status: 'ok',
        kinds: [
          {
            kindId: 'digest',
            label: 'Calendar digest',
            description: 'The coming events of the chosen calendars, sent at a set time.',
            icon: 'calendar-days',
            level: 'personal',
            cardinality: 'many',
            feature: 'calendars.view',
            form: {
              sections: [
                {
                  id: 'when',
                  title: 'When and where',
                  fields: [
                    {
                      type: 'notification-target-multiselect',
                      key: 'targetIds',
                      label: 'Send to',
                      maxItems: 20,
                      required: true,
                    },
                  ],
                },
              ],
            },
            defaults: {
              horizonDays: 7,
              targetIds: [],
            },
            canTest: false,
            canCreate: true,
          },
          {
            kindId: 'reminders',
            label: 'Calendar reminders',
            description: 'A notification before each event of the calendars you follow.',
            icon: 'bell',
            level: 'personal',
            cardinality: 'one-per-person',
            feature: 'calendars.view',
            form: {
              sections: [
                {
                  id: 'where',
                  title: 'Where',
                  fields: [
                    {
                      type: 'notification-target-multiselect',
                      key: 'destinationIds',
                      label: 'Send to',
                    },
                  ],
                },
              ],
            },
            defaults: {
              followed: {},
              mute: null,
              destinationIds: [],
              suggestedReminders: [
                {
                  minutesBefore: 30,
                },
              ],
            },
            canTest: false,
            canCreate: false,
          },
        ],
      },
      {
        addonId: 'climate',
        status: 'partial',
        skipped: 1,
        kinds: [
          {
            kindId: 'open-window',
            label: 'Window left open',
            icon: 'wind',
            level: 'admin',
            houseRules: 'readable',
            cardinality: 'many',
            form: {
              sections: [
                {
                  id: 'what',
                  title: 'What',
                  fields: [
                    {
                      type: 'number',
                      key: 'minutes',
                      label: 'Minutes',
                    },
                  ],
                },
              ],
            },
            defaults: {
              minutes: 10,
              windows: [],
            },
            deviceFields: ['windows'],
            canTest: false,
            canCreate: false,
            targetFields: [],
          },
        ],
      },
      {
        addonId: 'study',
        status: 'unavailable',
        kinds: [],
      },
    ],
    targetOptions: [
      {
        id: 't-phone',
        label: 'Phone',
        kindId: 'app',
        enabled: true,
      },
    ],
  },
  listSourcesForAdministrator: {
    sources: [
      {
        addonId: 'climate',
        status: 'partial',
        skipped: 1,
        kinds: [
          {
            kindId: 'open-window',
            label: 'Window left open',
            icon: 'wind',
            level: 'admin',
            houseRules: 'readable',
            cardinality: 'many',
            form: {
              sections: [
                {
                  id: 'what',
                  title: 'What',
                  fields: [
                    {
                      type: 'number',
                      key: 'minutes',
                      label: 'Minutes',
                    },
                  ],
                },
              ],
            },
            defaults: {
              minutes: 10,
              windows: [],
              phones: ['t-hall'],
            },
            deviceFields: ['windows'],
            canTest: false,
            canCreate: false,
            targetFields: ['phones'],
          },
        ],
        skippedIds: ['later'],
      },
    ],
    targetOptions: [
      {
        id: 't-phone',
        label: 'Phone',
        kindId: 'app',
        enabled: true,
      },
      {
        id: 't-hall',
        label: 'Hall tablet',
        kindId: 'app',
        enabled: false,
      },
      /** No `enabled`: whether it is switched on is not known. It is not "on". */
      {
        id: 't-desk',
        label: 'Desk',
        kindId: 'app',
      },
    ],
  },
  /**
   * Some devices could not be read: the others are offered. The rule of `listTargetsUnread` names one
   * that is missing here, and that says nothing about it.
   */
  listSourcesTargetsIncomplete: {
    sources: [],
    targetOptions: [{ id: 't-phone', label: 'Phone', kindId: 'app', enabled: true }],
  },
  /** No device could be read at all. */
  listSourcesTargetsUnread: {
    sources: [],
    targetOptions: null,
  },
  list: {
    rules: [
      {
        addonId: 'calendars',
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: true,
        delivery: { keepInFrontMin: 5 },
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone'],
        },
        rev: 3,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        knownTargets: [{ id: 't-phone', label: 'Phone', enabled: true }],
        summary: '07:00 · 7 days ahead · every calendar',
        lastSentAt: 1789000060000,
        createdAt: 1788000000000,
        updatedAt: 1788500000000,
      },
      {
        addonId: 'calendars',
        id: 'reminders:u-anna',
        kindId: 'reminders',
        name: 'Calendar reminders',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          followed: {},
          mute: null,
          destinationIds: [],
        },
        rev: 0,
        targets: {
          kind: 'ids',
          ids: [],
        },
        knownTargets: [],
        summary: '0 calendars followed',
        createdAt: 0,
        updatedAt: 0,
      },
      {
        addonId: 'climate',
        id: 'w-1',
        kindId: 'open-window',
        name: 'Bedroom window',
        enabled: true,
        ownerUserId: null,
        config: {
          minutes: 10,
          windows: [41, 42],
        },
        rev: 1,
        targets: {
          kind: 'not-shown',
        },
        readOnly: true,
        createdAt: 1788000000000,
        updatedAt: 1788000000000,
      },
    ],
    sources: [
      {
        addonId: 'calendars',
        status: 'ok',
      },
      {
        addonId: 'climate',
        status: 'partial',
        skipped: 2,
      },
      {
        addonId: 'study',
        status: 'unavailable',
      },
    ],
  },
  listForAdministrator: {
    rules: [
      {
        addonId: 'climate',
        id: 'w-1',
        kindId: 'open-window',
        name: 'Bedroom window',
        enabled: true,
        ownerUserId: null,
        config: {
          minutes: 10,
          windows: [41, 42],
          phones: ['t-hall', 't-gone'],
        },
        rev: 1,
        targets: {
          kind: 'ids',
          ids: ['t-hall', 't-gone'],
        },
        /** `t-hall` is switched off, `t-gone` does not exist any more: this rule reaches nobody. */
        knownTargets: [{ id: 't-hall', label: 'Hall tablet', enabled: false }],
        createdAt: 1788000000000,
        updatedAt: 1788000000000,
      },
      {
        addonId: 'calendars',
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone'],
        },
        rev: 3,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        knownTargets: [{ id: 't-phone', label: 'Phone', enabled: true }],
        summary: '07:00 · 7 days ahead · every calendar',
        lastSentAt: 1789000060000,
        createdAt: 1788000000000,
        updatedAt: 1788500000000,
        ownerName: 'Anna',
      },
    ],
    sources: [
      {
        addonId: 'climate',
        status: 'partial',
        skipped: 2,
        skippedIds: ['w-7', 'w-9'],
      },
    ],
  },
  /**
   * No `knownTargets`: a device it names could not be read, or is not one this person may see.
   * Nothing is claimed about any of them, not even about the ones that could be read.
   */
  listTargetsUnread: {
    rules: [
      {
        addonId: 'calendars',
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone', 't-other'],
        },
        rev: 3,
        targets: {
          kind: 'ids',
          ids: ['t-phone', 't-other'],
        },
        createdAt: 1788000000000,
        updatedAt: 1788500000000,
      },
    ],
    sources: [
      {
        addonId: 'calendars',
        status: 'ok',
      },
    ],
  },
  /** An explicit choice an addon may offer; an empty list never means this. */
  ruleToOwnDevices: {
    addonId: 'calendars',
    id: 'reminders:u-bea',
    kindId: 'reminders',
    name: 'Calendar reminders',
    enabled: true,
    ownerUserId: 'u-bea',
    config: {
      followed: {},
      mute: null,
      destinationIds: [],
    },
    rev: 0,
    targets: {
      kind: 'own-devices',
    },
    summary: '0 calendars followed',
    createdAt: 0,
    updatedAt: 0,
  },
  unreadable: {
    ruleWithUnknownTargets: {
      addonId: 'calendars',
      id: 'd-later',
      kindId: 'digest',
      name: 'Morning',
      enabled: true,
      ownerUserId: 'u-anna',
      config: {
        horizonDays: 7,
        targetIds: ['t-phone'],
      },
      rev: 3,
      targets: {
        kind: 'a-later-kind',
        of: 'everybody',
      },
      summary: '07:00 · 7 days ahead · every calendar',
      lastSentAt: 1789000060000,
      createdAt: 1788000000000,
      updatedAt: 1788500000000,
    },
    ruleDamaged: {
      addonId: 'calendars',
      id: 'd-damaged',
      kindId: 'digest',
      ownerUserId: 'u-anna',
    },
    kindOfALaterVersion: {
      kindId: 'later',
      label: 'Calendar digest',
      description: 'The coming events of the chosen calendars, sent at a set time.',
      icon: 'calendar-days',
      level: 'personal',
      cardinality: 'one-per-room',
      feature: 'calendars.view',
      form: {
        sections: [
          {
            id: 'when',
            title: 'When and where',
            fields: [
              {
                type: 'notification-target-multiselect',
                key: 'targetIds',
                label: 'Send to',
                maxItems: 20,
                required: true,
              },
            ],
          },
        ],
      },
      defaults: {
        horizonDays: 7,
        targetIds: [],
      },
      canTest: false,
      canCreate: true,
    },
  },
  sourceListRules: {
    rules: [
      {
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone'],
        },
        rev: 3,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        summary: '07:00 · 7 days ahead · every calendar',
        lastSentAt: 1789000060000,
        createdAt: 1788000000000,
        updatedAt: 1788500000000,
      },
    ],
    unreadable: [
      {
        id: 'd-damaged',
        kindId: 'digest',
        ownerUserId: 'u-anna',
      },
      {
        id: 'd-lost',
      },
    ],
  },
  changes: {
    saved: {
      status: 'saved',
      rule: {
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone'],
        },
        rev: 4,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        knownTargets: [{ id: 't-phone', label: 'Phone', enabled: true }],
        createdAt: 1788000000000,
        updatedAt: 1789000000000,
      },
    },
    'saved-targets-unread': {
      status: 'saved',
      rule: {
        id: 'd-1',
        kindId: 'digest',
        name: 'Morning',
        enabled: false,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 7,
          targetIds: ['t-phone'],
        },
        rev: 5,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        createdAt: 1788000000000,
        updatedAt: 1789000000000,
      },
    },
    done: {
      status: 'done',
    },
    invalid: {
      status: 'invalid',
      issues: [
        {
          path: 'name',
          message: 'Dai un nome al riepilogo.',
        },
      ],
    },
    conflict: {
      status: 'conflict',
      rule: {
        id: 'd-1',
        kindId: 'digest',
        name: 'Evening',
        enabled: true,
        ownerUserId: 'u-anna',
        config: {
          horizonDays: 2,
          targetIds: ['t-phone'],
        },
        rev: 5,
        targets: {
          kind: 'ids',
          ids: ['t-phone'],
        },
        knownTargets: [{ id: 't-phone', label: 'Phone', enabled: true }],
        createdAt: 1788000000000,
        updatedAt: 1789000500000,
      },
    },
    'not-found': {
      status: 'not-found',
    },
    refused: {
      status: 'refused',
      code: 'targets-unreadable',
      message: 'The notification targets cannot be read right now; try again in a moment.',
    },
    'refused-device': {
      status: 'refused',
      code: 'device-not-visible',
      message: 'This rule names a device its owner may not see.',
      deviceIds: [42],
    },
    'refused-unreadable': {
      status: 'refused',
      code: 'rule-unreadable',
      message: 'This rule is stored but cannot be read, so it cannot be changed here.',
    },
  },
}
