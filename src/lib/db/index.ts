import "server-only";

/**
 * The database entry point for app code.
 *
 * `server-only` turns any Client Component import into a build error, so the
 * connection string and the driver can never be pulled into the browser bundle.
 *
 * Scripts that run in plain Node (see `seed.ts`) import `./client` instead,
 * because `server-only` throws outside the React Server Components runtime.
 */
export { closeDb, db, schema } from "./client";
