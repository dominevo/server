import {
  FIRST_BOOT_ADMIN_PASSWORD,
  FIRST_BOOT_ADMIN_USERNAME,
  type UserManager,
  type UserRecord,
} from '../user-manager.js'

/**
 * The state of a hub seeded BEFORE the first-admin screen (D728 / D797, superseded by
 * D1141): `admin` / `changeme`, an administrator and the break-glass holder. Nothing seeds
 * it any more, so a spec that needs such a hub plants it.
 */
export function seedLegacyAdmin(users: UserManager): Promise<UserRecord> {
  return users.create({
    username: FIRST_BOOT_ADMIN_USERNAME,
    password: FIRST_BOOT_ADMIN_PASSWORD,
    isAdmin: true,
    breakGlass: true,
    allowedProviders: '*',
    allowedDevices: {},
  })
}
