/**
 * Test data for the Neon Postgres 14 -> 17 migration (EE-374).
 *
 * Runs on every boot and only adds what is missing, so it is safe after a
 * migration: the copied data is already there and nothing is seeded twice.
 *
 * Content: blog categories and articles (drafts and published, relations, JSON).
 * Postgres only: pg_trgm and vector extensions, a table without a primary key,
 * and a boot log that records which Postgres version each boot ran on.
 */
import os from 'os';
import type { Core } from '@strapi/strapi';

const CATEGORY_COUNT = 5;
const ARTICLE_COUNT = 60;
const NO_PK_ROW_COUNT = 100;

const PUBLIC_ACTIONS = [
  'api::article.article.find',
  'api::article.article.findOne',
  'api::blog-categories.blog-category.find',
  'api::blog-categories.blog-category.findOne',
];

export async function seed(strapi: Core.Strapi): Promise<void> {
  await step(strapi, 'content', () => seedContent(strapi));
  await step(strapi, 'public permissions', () => grantPublicRead(strapi));

  if (strapi.config.get('database.connection.client') !== 'postgres') {
    return;
  }

  const knex = strapi.db.connection;
  const extensions = {
    pg_trgm: await step(strapi, 'pg_trgm extension', () =>
      knex.raw('CREATE EXTENSION IF NOT EXISTS pg_trgm')
    ),
    vector: await step(strapi, 'vector extension', () =>
      knex.raw('CREATE EXTENSION IF NOT EXISTS vector')
    ),
  };

  await step(strapi, 'table without primary key', () => seedNoPrimaryKeyTable(strapi));
  if (extensions.pg_trgm) {
    await step(strapi, 'trigram table', () => seedTrigramTable(strapi));
  }
  if (extensions.vector) {
    await step(strapi, 'vector table', () => seedVectorTable(strapi));
  }
  await step(strapi, 'boot log', () => logBoot(strapi));
}

async function step(strapi: Core.Strapi, name: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    strapi.log.info(`[pg17-seed] ${name}: ok`);
    return true;
  } catch (error) {
    strapi.log.error(`[pg17-seed] ${name}: ${(error as Error).message}`);
    return false;
  }
}

async function seedContent(strapi: Core.Strapi): Promise<void> {
  const articles = strapi.documents('api::article.article');
  if ((await articles.count({})) > 0) {
    return;
  }

  const categories = strapi.documents('api::blog-categories.blog-category');
  const categoryIds: string[] = [];
  for (let i = 1; i <= CATEGORY_COUNT; i++) {
    const category = await categories.create({
      data: { title: `Category ${i}`, text: `Seeded category number ${i}.` },
    });
    categoryIds.push(category.documentId);
  }

  for (let i = 1; i <= ARTICLE_COUNT; i++) {
    const article = await articles.create({
      data: {
        title: `Article ${i}`,
        slug: `article-${i}`,
        body: `# Article ${i}\n\nSeeded for the Postgres 17 migration test. Ünïcödé: café, 東京, 🚀.`,
        views: i * 7,
        metadata: { index: i, tags: [`tag-${i % 4}`, 'pg17'], nested: { even: i % 2 === 0 } },
        category: categoryIds[i % CATEGORY_COUNT],
      },
    });
    // Two thirds published, the rest stay drafts
    if (i % 3 !== 0) {
      await articles.publish({ documentId: article.documentId });
    }
  }
}

async function grantPublicRead(strapi: Core.Strapi): Promise<void> {
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  if (!role) {
    throw new Error('public role not found');
  }

  const permissions = strapi.db.query('plugin::users-permissions.permission');
  for (const action of PUBLIC_ACTIONS) {
    const existing = await permissions.findOne({ where: { action, role: role.id } });
    if (!existing) {
      await permissions.create({ data: { action, role: role.id } });
    }
  }
}

async function seedNoPrimaryKeyTable(strapi: Core.Strapi): Promise<void> {
  const knex = strapi.db.connection;
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS pg17_no_pk (
      label text NOT NULL,
      value integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const [{ count }] = await knex('pg17_no_pk').count({ count: '*' });
  if (Number(count) > 0) {
    return;
  }
  const rows = Array.from({ length: NO_PK_ROW_COUNT }, (_, i) => ({
    label: `row-${i + 1}`,
    value: (i + 1) * 3,
  }));
  await knex('pg17_no_pk').insert(rows);
}

async function seedTrigramTable(strapi: Core.Strapi): Promise<void> {
  const knex = strapi.db.connection;
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS pg17_trgm_docs (
      id serial PRIMARY KEY,
      body text NOT NULL
    )
  `);
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS pg17_trgm_docs_body_trgm ON pg17_trgm_docs USING gin (body gin_trgm_ops)'
  );
  const [{ count }] = await knex('pg17_trgm_docs').count({ count: '*' });
  if (Number(count) > 0) {
    return;
  }
  await knex('pg17_trgm_docs').insert(
    ['postgres upgrade', 'postgresql migration', 'neon branch', 'strapi cloud', 'logical replication'].map(
      (body) => ({ body })
    )
  );
}

async function seedVectorTable(strapi: Core.Strapi): Promise<void> {
  const knex = strapi.db.connection;
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS pg17_embeddings (
      id serial PRIMARY KEY,
      label text NOT NULL,
      embedding vector(3) NOT NULL
    )
  `);
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS pg17_embeddings_hnsw ON pg17_embeddings USING hnsw (embedding vector_l2_ops)'
  );
  const [{ count }] = await knex('pg17_embeddings').count({ count: '*' });
  if (Number(count) > 0) {
    return;
  }
  await knex.raw(`
    INSERT INTO pg17_embeddings (label, embedding) VALUES
      ('x', '[1,0,0]'), ('y', '[0,1,0]'), ('z', '[0,0,1]'), ('xy', '[1,1,0]'), ('xyz', '[1,1,1]')
  `);
}

async function logBoot(strapi: Core.Strapi): Promise<void> {
  const knex = strapi.db.connection;
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS pg17_boot_log (
      id serial PRIMARY KEY,
      booted_at timestamptz NOT NULL DEFAULT now(),
      server_version text NOT NULL,
      host text NOT NULL
    )
  `);
  const { rows } = await knex.raw('SHOW server_version');
  await knex('pg17_boot_log').insert({ server_version: rows[0].server_version, host: os.hostname() });
}
