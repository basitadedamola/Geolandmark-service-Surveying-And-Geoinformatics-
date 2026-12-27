import pg from 'pg';
import { env } from '../config/env.js';

/** Provision the local application database without touching an existing project database. */
async function ensureDatabase() {
  if (!env.DATABASE_ADMIN_URL) {
    console.log('DATABASE_ADMIN_URL is not set; skipping database provisioning');
    return;
  }

  const databaseName = decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1));
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(databaseName)) {
    throw new Error('DATABASE_URL must use a simple database name when provisioning is enabled');
  }

  const admin = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
  await admin.connect();
  try {
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
    if (existing.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${databaseName}"`);
      console.log(`created database ${databaseName}`);
    } else {
      console.log(`database ${databaseName} already exists`);
    }
  } finally {
    await admin.end();
  }
}

ensureDatabase().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
