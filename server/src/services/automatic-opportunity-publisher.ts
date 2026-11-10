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

export function shouldCloseExistingOpportunity(decision: DiscoveryDecision): boolean {
  return decision.reasonCodes.includes('CLOSING_DATE_FUTURE') ||
    decision.reasonCodes.includes('SOURCE_WITHDRAWN');
}

function markDuplicate(decision: DiscoveryDecision): DiscoveryDecision {
  return {
    ...decision,
    outcome: 'reject',
    reasonCodes: [...new Set([...decision.reasonCodes, 'DUPLICATE_CHECK'])],
    validationResults: [
      ...decision.validationResults.filter(({ code }) => code !== 'DUPLICATE_CHECK'),
      {
        code: 'DUPLICATE_CHECK',
        passed: false,
        message: 'A matching published opportunity exists.',
      },
    ],
  };
}

export async function processAutomaticOpportunity(
  candidate: Candidate,
  source: AutomaticDiscoverySource | null,
  store: AutomaticPublicationStore,
  options: {
    duplicate?: 'none' | 'possible' | 'exact';
    publicationEnabled?: boolean;
    now?: Date;
  } = {},
): Promise<DiscoveryDecision> {
  let decision = decideAutomaticPublication(candidate, source, options);
  if (options.publicationEnabled !== true && decision.outcome === 'publish') {
    decision = {
      ...decision,
      outcome: 'hold',
      reasonCodes: [...decision.reasonCodes, 'AUTOMATIC_PUBLISHING_DISABLED'],
      validationResults: [
        ...decision.validationResults,
        {
          code: 'AUTOMATIC_PUBLISHING_ENABLED',
          passed: false,
          message: 'Automatic publication is disabled by server configuration.',
        },
      ],
    };
  }
  const result = await store.apply(decision);
  if (decision.outcome === 'publish' && result === 'duplicate') {
    decision = markDuplicate(decision);
    await store.apply(decision);
  }
  return decision;
}
