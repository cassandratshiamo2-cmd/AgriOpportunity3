export async function runIsolatedSourceJobs<Source, Result>(
  sources: readonly Source[],
  runSource: (source: Source) => Promise<Result>,
  onFailure: (source: Source, error: unknown) => void | Promise<void>,
): Promise<Result[]> {
  const results: Result[] = [];

  for (const source of sources) {
    try {
      results.push(await runSource(source));
    } catch (error: unknown) {
      try {
        await onFailure(source, error);
      } catch {
        console.error('Unable to record a discovery source failure; continuing with remaining sources.');
      }
    }
  }

  return results;
}
