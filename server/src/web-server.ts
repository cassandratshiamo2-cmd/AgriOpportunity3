import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';

import app from './app.js';
import { env } from './config/env.js';
import { closeDatabasePool } from './db/client.js';

const localHttps = env.web.localHttps;
if (!localHttps) {
  throw new Error(
    'The HTTPS API requires WEB_HTTPS_PORT, WEB_HTTPS_CERT_FILE, WEB_HTTPS_KEY_FILE, and WEB_ORIGIN.',
  );
}

const server = createServer(
  {
    cert: readFileSync(localHttps.certificateFile),
    key: readFileSync(localHttps.keyFile),
  },
  app,
);

server.listen(localHttps.port, () => {
  console.log(
    `AgriOpportunity browser API listening on HTTPS port ${localHttps.port}.`,
  );
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received; shutting down browser API.`);
  server.close((error) => {
    if (error) {
      console.error('Failed to shut down the browser API cleanly.', error);
      process.exitCode = 1;
      return;
    }

    void closeDatabasePool().catch((poolError: unknown) => {
      console.error('Failed to close the browser API database pool.', poolError);
      process.exitCode = 1;
    });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
