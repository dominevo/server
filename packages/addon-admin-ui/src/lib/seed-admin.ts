/**
 * The password of an admin seeded by an OLDER hub (D728 / D797: `admin` /
 * `changeme`); a fresh hub seeds none (D1141) and creates its first admin on the
 * setup screen. Legacy hubs only: a sign-in with it is forced through the change-password page;
 * that page then sends it as the CURRENT password of the caller's own change,
 * since the forced state was derived from exactly this value.
 */
export const SEED_ADMIN_PASSWORD = 'changeme'
