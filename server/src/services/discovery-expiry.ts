export async function closeExpiredOpportunitiesIfConfiguredSources(
  isScheduledRun: boolean,
  deploymentSourceUrls: string[] | undefined,
  closeExpired: () => Promise<unknown>,
): Promise<boolean> {
  if (isScheduledRun && (!deploymentSourceUrls || deploymentSourceUrls.length === 0)) {
    return false;
  }
  await closeExpired();
  return true;
}
