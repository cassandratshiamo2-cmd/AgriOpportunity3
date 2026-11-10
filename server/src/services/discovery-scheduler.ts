export type DiscoveryScheduler = {
  runOnce(): Promise<boolean>;
  start(): void;
  stop(): Promise<void>;
};

export function createDiscoveryScheduler(
  intervalMs: number,
  runDiscovery: () => Promise<void>,
  onError: (error: unknown) => void,
): DiscoveryScheduler {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) {
    throw new Error('Discovery scheduler interval must be a positive integer.');
  }

  let interval: NodeJS.Timeout | undefined;
  let activeRun: Promise<void> | undefined;

  async function runOnce(): Promise<boolean> {
    if (activeRun) return false;
    const currentRun = runDiscovery();
    activeRun = currentRun;
    try {
      await currentRun;
      return true;
    } finally {
      if (activeRun === currentRun) activeRun = undefined;
    }
  }

  return {
    runOnce,
    start() {
      if (interval) return;
      void runOnce().catch(onError);
      interval = setInterval(() => {
        void runOnce().catch(onError);
      }, intervalMs);
      interval.unref();
    },
    async stop() {
      if (interval) {
        clearInterval(interval);
        interval = undefined;
      }
      await activeRun?.catch(() => undefined);
    },
  };
}
