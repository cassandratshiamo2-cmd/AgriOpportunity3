import type { opportunityDiscoveryCandidates } from '../db/schema/index.js';
import {
  decideAutomaticPublication,
  type AutomaticDiscoverySource,
  type DiscoveryDecision,
} from './discovery-decision.js';

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;

export type AutomaticPublicationStore = {
  apply(decision: DiscoveryDecision): Promise<'applied' | 'duplicate'>;
};

export async function processAutomaticOpportunity(
  candidate: Candidate,
  source: AutomaticDiscoverySource | null,
  store: AutomaticPublicationStore,
  options: {
    duplicate?: 'none' | 'possible' | 'exact';
    now?: Date;
  } = {},
): Promise<DiscoveryDecision> {
  let decision = decideAutomaticPublication(candidate, source, options);
  if (decision.outcome === 'publish') {
    decision = {
      ...decision,
      outcome: 'hold',
      reasonCodes: [...decision.reasonCodes, 'ADMIN_REVIEW_REQUIRED'],
      validationResults: [
        ...decision.validationResults,
        {
          code: 'ADMIN_APPROVAL_REQUIRED',
          passed: false,
          message: 'A verified administrator must approve every discovered opportunity.',
        },
      ],
    };
  }
    await store.apply(decision);
  return decision;
}
