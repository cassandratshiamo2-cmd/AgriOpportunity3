import { sql, type SQLWrapper } from 'drizzle-orm';

export type OpportunitySearchColumns = {
  title: SQLWrapper;
  organisation: SQLWrapper;
  description: SQLWrapper;
  location: SQLWrapper;
  category: SQLWrapper;
};

export function buildOpportunitySearchVector(
  columns: OpportunitySearchColumns,
) {
  return sql`to_tsvector('simple',
    ${columns.title} || ' ' ||
    ${columns.organisation} || ' ' ||
    ${columns.description} || ' ' ||
    ${columns.location} || ' ' ||
    ${columns.category}
  )`;
}

export function buildOpportunityLocationVector(location: SQLWrapper) {
  return sql`to_tsvector('simple', ${location})`;
}

export function normalizeOpportunitySearch(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 12)
    .join(' ')
    .slice(0, 100);
}
