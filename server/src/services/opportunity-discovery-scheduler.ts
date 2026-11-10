import { env } from '../config/env.js';
import { createDiscoveryScheduler } from './discovery-scheduler.js';
import { startScheduledDiscoveryRun } from './opportunity-discovery-service.js';

let stopActiveScheduler: (() => Promise<void>) | undefined;

export function startOpportunityDiscoveryScheduler(
  intervalMs = env.opportunityDiscoveryIntervalMs,
  runDiscovery = () => startScheduledDiscoveryRun(intervalMs, []),
): () => Promise<void> {
  if (stopActiveScheduler) return stopActiveScheduler;

  const scheduler = createDiscoveryScheduler(
    intervalMs,
    runDiscovery,
    (error: unknown) => {
      const errorName = typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        typeof error.name === 'string'
        ? error.name
        : 'Error';
      console.error('Automatic opportunity discovery failed.', { errorName });
    },
  );
  scheduler.start();
  console.info(
    `Automatic opportunity discovery scheduler started; interval ${intervalMs / 3_600_000} hours. An initial run starts now; subsequent runs follow this interval.`,
  );
  const stop = async () => {
    await scheduler.stop();
    if (stopActiveScheduler === stop) stopActiveScheduler = undefined;
  };
  stopActiveScheduler = stop;
  return stop;
}
