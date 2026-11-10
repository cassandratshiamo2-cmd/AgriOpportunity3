export function shouldOpenGlobalDiscoveryCircuit(
  recentStatuses: ReadonlyArray<'completed' | 'failed' | 'queued' | 'running' | 'skipped'>,
  failureThreshold = 3,
): boolean {
  return recentStatuses.length >= failureThreshold &&
    recentStatuses.slice(0, failureThreshold).every((status) => status === 'failed');
}
