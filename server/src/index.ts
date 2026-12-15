import { serve } from '@hono/node-server';
import { createDatabase } from './db/index.js';
import { createApp } from './app.js';

const { db, sqlite } = createDatabase();

const app = createApp(db);
const port = Number(process.env.PORT ?? 3001);
const hostname = process.env.HOST || undefined;

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  const displayHost = hostname ?? 'localhost';
  console.log(`BudgetApp API listening on http://${displayHost}:${info.port}`);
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
