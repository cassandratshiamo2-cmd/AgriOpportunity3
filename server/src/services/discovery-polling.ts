export function isDiscoverySourceDue(
  lastCheckedAt: Date | null,
  pollIntervalMinutes: number,
  now: Date,
): boolean {
  return !lastCheckedAt ||
    now.getTime() - lastCheckedAt.getTime() >= pollIntervalMinutes * 60_000;
}
