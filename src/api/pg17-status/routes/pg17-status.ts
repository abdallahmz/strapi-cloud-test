/**
 * Public test endpoints for the Postgres 17 migration (EE-374).
 * GET  /api/pg17-status        what the database looks like from the app
 * POST /api/pg17-status/write  writes one row and returns it
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/pg17-status',
      handler: 'api::pg17-status.pg17-status.status',
      config: { auth: false },
    },
    {
      method: 'POST',
      path: '/pg17-status/write',
      handler: 'api::pg17-status.pg17-status.write',
      config: { auth: false },
    },
  ],
};
