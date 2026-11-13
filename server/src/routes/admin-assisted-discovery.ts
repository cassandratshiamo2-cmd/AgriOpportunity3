import { Router } from 'express';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';

import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/require-role.js';
import {
  AssistedDiscoveryError,
  type AssistedOpportunityExtraction,
} from '../services/assisted-opportunity-discovery.js';
import {
  authorizeAssistedOpportunityUrl,
  extractAssistedOpportunityFromAuthorizedSource,
  recordAssistedOpportunityCandidate,
} from '../services/opportunity-discovery-service.js';
import type { AssistedDiscoveryAuthorization } from '../services/opportunity-discovery-service.js';
import type { opportunityDiscoveryCandidates } from '../db/schema/index.js';
import { getAuthenticatedUserId } from './route-utils.js';

type Candidate = typeof opportunityDiscoveryCandidates.$inferSelect;

export type AdminAssistedDiscoveryDependencies = {
  authorize: (url: string) => Promise<AssistedDiscoveryAuthorization>;
  extract: (
    url: string,
    authorization: AssistedDiscoveryAuthorization,
  ) => Promise<AssistedOpportunityExtraction>;
  record: (
    authorization: AssistedDiscoveryAuthorization,
    extraction: AssistedOpportunityExtraction['candidate'],
  ) => Promise<{
    candidate: Candidate;
    duplicate: 'none' | 'possible' | 'exact';
  }>;
};

const defaultDependencies: AdminAssistedDiscoveryDependencies = {
  authorize: authorizeAssistedOpportunityUrl,
  extract: extractAssistedOpportunityFromAuthorizedSource,
  record: recordAssistedOpportunityCandidate,
};

const inputSchema = z.object({
  url: z.string().trim().min(1).max(2_048),
}).strict();

function getErrorStatus(error: AssistedDiscoveryError): number {
  switch (error.code) {
    case 'INVALID_URL':
    case 'UNSAFE_DESTINATION':
      return 400;
    case 'ROBOTS_DENIED':
    case 'ACCESS_RESTRICTED':
      return 403;
    case 'PERMISSION_REQUIRED':
      return 403;
    case 'INVALID_PAGE':
    case 'REDIRECT_REJECTED':
    case 'RESPONSE_TOO_LARGE':
    case 'UNSUPPORTED_CONTENT_TYPE':
      return 422;
    case 'DNS_UNAVAILABLE':
    case 'REQUEST_TIMEOUT':
    case 'SOURCE_UNAVAILABLE':
    case 'HTTP_ERROR':
      return 502;
  }
}

export function createAdminAssistedDiscoveryRouter(
  dependencies: AdminAssistedDiscoveryDependencies = defaultDependencies,
  authenticateMiddleware: RequestHandler = authenticate,
) {
  const router = Router();
  router.post(
    '/candidates/from-url',
    authenticateMiddleware,
    requireRole('admin'),
    rateLimit({
      windowMs: 15 * 60 * 1_000,
      limit: 8,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many assisted discovery requests. Try again later.' },
    }),
    async (request, response, next) => {
      const adminUserId = getAuthenticatedUserId(request, response);
      if (!adminUserId) return;
      const input = inputSchema.safeParse(request.body);
      if (!input.success) {
        response.status(400).json({ error: 'Provide one valid opportunity URL.' });
        return;
      }
      try {
        const authorization = await dependencies.authorize(input.data.url);
        const extraction = await dependencies.extract(input.data.url, authorization);
        const recorded = await dependencies.record(authorization, extraction.candidate);
        response.status(recorded.candidate.status === 'duplicate' ? 200 : 201).json({
          candidate: recorded.candidate,
          duplicate: recorded.duplicate,
          missingFields: extraction.missingFields,
          warnings: extraction.warnings,
          message: recorded.candidate.status === 'duplicate'
            ? 'A matching candidate or opportunity was found and flagged as a duplicate.'
            : recorded.candidate.status === 'expired'
              ? 'The extracted opportunity has expired and cannot be published.'
              : 'The candidate was added to the administrator Review Queue and remains unpublished.',
        });
      } catch (error) {
        if (error instanceof AssistedDiscoveryError) {
          response.status(getErrorStatus(error)).json({ error: error.message });
          return;
        }
        next(error);
      }
    },
  );
  return router;
}
