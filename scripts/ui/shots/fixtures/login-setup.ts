/** A hub with no account yet: the login page asks for the first administrator. */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'login-setup',
  description: 'Fresh hub: onboardingStatus says needsAdmin, the login page shows the setup form',
  handlers: {
    'auth.onboardingStatus': { needsAdmin: true },
    'auth.listLoginMethods': [],
    'auth.getServerName': { name: 'nas', isDefault: true },
  },
})
