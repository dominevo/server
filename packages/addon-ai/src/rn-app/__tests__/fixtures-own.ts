/** The person's own accounts as a hub tells them. Everything in it is made up. */
export const KEYS_URL = 'https://keys.example.com/new'
export const LIMITS_URL = 'https://limits.example.com/raise'

const service = (id: string, name: string, company: string) => ({
  service: id,
  name,
  company,
  keysUrl: KEYS_URL,
})
export const SERVICES = [
  service('anthropic', 'Claude', 'Anthropic'),
  service('openai', 'OpenAI', 'OpenAI'),
  service('google', 'Gemini', 'Google'),
  service('mistral', 'Mistral', 'Mistral AI'),
]

export const GRANDE = { id: 'g', label: 'Orizzonte Grande', images: true, picked: true }
export const VELOCE = { id: 'v', label: 'Orizzonte Veloce', images: true, picked: true }
export const MINI = { id: 'n', label: 'Orizzonte Mini', images: false, picked: false }

export const claude = (more: object = {}) => ({
  ...service('anthropic', 'Claude', 'Anthropic'),
  accountId: 'a1',
  limitsUrl: LIMITS_URL,
  state: 'works',
  since: null,
  until: null,
  lastAnswerAt: null,
  usesYourData: false,
  models: [GRANDE, VELOCE, MINI],
  ...more,
})
export const gemini = (more: object = {}) => ({
  ...claude(),
  ...service('google', 'Gemini', 'Google'),
  accountId: 'a2',
  models: [{ id: 'p', label: 'Prisma Uno', images: true, picked: true }],
  ...more,
})

export const owning = (...accounts: readonly object[]) => ({
  allowed: true,
  services: SERVICES,
  accounts,
})
export const turnedOff = (...accounts: readonly object[]) => ({
  allowed: false,
  services: [],
  accounts,
})
