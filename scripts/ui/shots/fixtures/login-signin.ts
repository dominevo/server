/** A hub that already has an administrator: the login page is the normal sign-in. */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'login-signin',
  description: 'Hub with an administrator: onboardingStatus says no, the sign-in form shows',
  handlers: {
    'auth.onboardingStatus': { needsAdmin: false },
    'auth.listLoginMethods': [],
    'auth.getServerName': { name: 'nas', isDefault: true },
  },
})
