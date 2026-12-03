import type { Context } from 'koa';

type Check = { ok: true; value: unknown } | { ok: false; error: string };

async function check(run: () => Promise<unknown>): Promise<Check> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export default {
  async status(ctx: Context) {
    const knex = strapi.db.connection;
    const articles = strapi.documents('api::article.article');
    const isPostgres = strapi.config.get('database.connection.client') === 'postgres';

    const content = await check(async () => ({
      categories: await strapi.documents('api::blog-categories.blog-category').count({}),
      articlesDraft: await articles.count({ status: 'draft' }),
      articlesPublished: await articles.count({ status: 'published' }),
    }));

    if (!isPostgres) {
      ctx.body = { client: strapi.config.get('database.connection.client'), content };
      return;
    }

    ctx.body = {
      client: 'postgres',
      serverVersion: await check(async () => (await knex.raw('SHOW server_version')).rows[0].server_version),
      extensions: await check(
        async () => (await knex.raw('SELECT extname, extversion FROM pg_extension ORDER BY extname')).rows
      ),
      content,
      noPrimaryKey: await check(
        async () =>
          (await knex.raw('SELECT count(*)::int AS rows, sum(value)::int AS total FROM pg17_no_pk')).rows[0]
      ),
      trigram: await check(
        async () =>
          (
            await knex.raw(
              "SELECT body, round(similarity(body, 'postgres')::numeric, 3) AS score FROM pg17_trgm_docs WHERE body % 'postgres' ORDER BY score DESC"
            )
          ).rows
      ),
      vector: await check(
        async () =>
          (
            await knex.raw(
              "SELECT label, round((embedding <-> '[1,0.9,0]')::numeric, 3) AS distance FROM pg17_embeddings ORDER BY embedding <-> '[1,0.9,0]' LIMIT 2"
            )
          ).rows
      ),
      bootLog: await check(
        async () =>
          (await knex.raw('SELECT id, booted_at, server_version, host FROM pg17_boot_log ORDER BY id DESC LIMIT 5'))
            .rows
      ),
      writeProbe: await check(
        async () =>
          (await knex.raw('SELECT count(*)::int AS rows, max(id) AS last_id FROM pg17_write_probe')).rows[0]
      ),
    };
  },

  async write(ctx: Context) {
    const knex = strapi.db.connection;
    await knex.raw(`
      CREATE TABLE IF NOT EXISTS pg17_write_probe (
        id serial PRIMARY KEY,
        written_at timestamptz NOT NULL DEFAULT now(),
        server_version text NOT NULL
      )
    `);
    const { rows } = await knex.raw('SHOW server_version');
    const [row] = await knex('pg17_write_probe')
      .insert({ server_version: rows[0].server_version })
      .returning(['id', 'written_at', 'server_version']);
    ctx.body = row;
  },
};
