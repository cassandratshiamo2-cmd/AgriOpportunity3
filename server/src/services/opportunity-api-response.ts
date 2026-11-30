import type { opportunities } from '../db/schema/opportunities.js';

type Opportunity = typeof opportunities.$inferSelect;

export type PublicOpportunity = Omit<Opportunity, 'eligibilityRequirements'>;

export function toPublicOpportunity(opportunity: Opportunity): PublicOpportunity {
  const { eligibilityRequirements, ...publicOpportunity } = opportunity;
  void eligibilityRequirements;
  return publicOpportunity;
}
