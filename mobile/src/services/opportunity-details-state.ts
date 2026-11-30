export type OpportunityDetailsFailureStatus = 'unavailable' | 'error';
export type OpportunityDetailsStatus =
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'error';

export type OpportunityDetailsResult = {
  id: string;
  status: OpportunityDetailsStatus;
};

export type ApplicationTrackerEntrySummary = {
  application: { id: string };
  opportunity: { id: string };
};

export function findTrackerEntryForOpportunity<T extends ApplicationTrackerEntrySummary>(
  entries: readonly T[],
  opportunityId: string,
): T | undefined {
  return entries.find((entry) => entry.opportunity.id === opportunityId);
}

export function getApplicationTrackerRoute(applicationId: string): {
  pathname: '/applications';
  params: { applicationId: string };
} {
  return { pathname: '/applications', params: { applicationId } };
}

export function getOpportunityDetailsFailureStatus(
  error: unknown,
): OpportunityDetailsFailureStatus {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 404
  ) {
    return 'unavailable';
  }
  return 'error';
}
