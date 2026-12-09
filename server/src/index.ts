import { serve } from '@hono/node-server';
import { createDatabase } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';

const { db, sqlite } = createDatabase();
seedDatabase(db);

const app = createApp(db);
const port = Number(process.env.PORT ?? 3001);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`BudgetApp API listening on http://localhost:${info.port}`);
});

function shutdown() {
  server.close(() => {
    try {
      sqlite.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(0);
  });
  // Force exit quickly if keep-alive sockets linger
  setTimeout(() => {
    try {
      sqlite.close();
    } catch {
      // ignore
    }
    process.exit(0);
  }, 500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
