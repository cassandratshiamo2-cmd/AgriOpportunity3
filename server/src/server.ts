import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import type { Server as NetServer } from 'node:net';

import app from './app.js';
import { env } from './config/env.js';
import { closeDatabasePool } from './db/client.js';
import {
  synchronizeDeploymentDiscoverySources,
  synchronizeDeploymentDiscoverySourcesSafely,
} from './services/discovery-source-bootstrap.js';
import { startNotificationScheduler } from './services/notification-service.js';
import { startScheduledDiscoveryRun } from './services/opportunity-discovery-service.js';
import { startOpportunityDiscoveryScheduler } from './services/opportunity-discovery-scheduler.js';

const webHttpsServer = env.web.localHttps
  ? createHttpsServer(
      {
        cert: readFileSync(env.web.localHttps.certificateFile),
        key: readFileSync(env.web.localHttps.keyFile),
      },
      app,
    )
  : undefined;
const httpServer = createHttpServer(app);
let stopOpportunityDiscoveryScheduler: (() => Promise<void>) | undefined;

function listen(
  server: NetServer,
  port: number,
  label: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      reject(
        new Error(
          `Unable to start the ${label} on port ${port}: ${error.message}`,
          { cause: error },
        ),
      );
    };

    server.once('listening', onListening);
    server.once('error', onError);
    try {
      server.listen(port);
    } catch (error) {
      server.off('listening', onListening);
      server.off('error', onError);
      reject(error);
    }
  });
}

function closeServer(server: NetServer): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function startServers(): Promise<void> {
  const servers = [
    { server: httpServer, port: env.port, label: 'HTTP API' },
    ...(webHttpsServer && env.web.localHttps
      ? [
          {
            server: webHttpsServer,
            port: env.web.localHttps.port,
            label: 'HTTPS browser API',
          },
        ]
      : []),
  ];

  const results = await Promise.allSettled(
    servers.map(({ server, port, label }) => listen(server, port, label)),
  );
  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );

  if (failure) {
    await Promise.allSettled(servers.map(({ server }) => closeServer(server)));
    throw failure.reason;
  }

  console.log(`AgriOpportunity HTTP API listening on port ${env.port}.`);
  const initialSourceSync = await synchronizeDeploymentDiscoverySourcesSafely();
  const deploymentSourceUrls = initialSourceSync.sourceUrls;
  const ownershipColumnAvailable = initialSourceSync.ownershipColumnAvailable;
  startNotificationScheduler();
  let useInitialSourceConfiguration = true;
  stopOpportunityDiscoveryScheduler = startOpportunityDiscoveryScheduler(
    env.opportunityDiscoveryIntervalMs,
    async () => {
      const sourceUrls = useInitialSourceConfiguration
        ? deploymentSourceUrls
        : ownershipColumnAvailable
          ? await synchronizeDeploymentDiscoverySources()
          : [];
      useInitialSourceConfiguration = false;
      await startScheduledDiscoveryRun(env.opportunityDiscoveryIntervalMs, sourceUrls);
    },
  );
  if (env.web.localHttps) {
    console.log(
      `AgriOpportunity browser HTTPS API listening on port ${env.web.localHttps.port}.`,
    );
  }
}

let isShuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`${signal} received; shutting down API servers.`);
  const servers = [httpServer, ...(webHttpsServer ? [webHttpsServer] : [])];
  void Promise.all(
    [
      ...servers.map(closeServer),
      stopOpportunityDiscoveryScheduler?.() ?? Promise.resolve(),
    ],
  )
    .then(() => closeDatabasePool())
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error('Failed to shut down the API servers cleanly.', error);
      process.exit(1);
    });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

void startServers().catch((error: unknown) => {
  console.error('AgriOpportunity API startup failed.', error);
  process.exit(1);
});
