export type OpportunityExternalLinkSource = {
  officialApplicationUrl?: string | null;
  advertUrl?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
};

export type OpportunityExternalLink = {
  url: string;
  label: string;
};

export type OpportunityDetailsLoadStatus =
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'error';

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function getOpportunityExternalLinks(
  opportunity: OpportunityExternalLinkSource,
): OpportunityExternalLink[] {
  const links: OpportunityExternalLink[] = [];
  const addLink = (url: string | null | undefined, label: string) => {
    if (isSafeHttpsUrl(url) && !links.some((link) => link.url === url)) {
      links.push({ url, label });
    }
  };

  addLink(opportunity.officialApplicationUrl, 'Visit official application site');
  addLink(opportunity.advertUrl, 'View original advert');
  const sourceName = opportunity.sourceName?.trim();
  addLink(
    opportunity.sourceUrl,
    sourceName ? `Visit source website: ${sourceName}` : 'Visit source website',
  );

  return links;
}

export function getCurrentOpportunityExternalLinks(
  status: OpportunityDetailsLoadStatus,
  resultId: string,
  requestedId: string,
  opportunity: (OpportunityExternalLinkSource & { id: string }) | null,
): OpportunityExternalLink[] {
  if (status !== 'ready' || resultId !== requestedId || opportunity?.id !== requestedId) {
    return [];
  }
  return getOpportunityExternalLinks(opportunity);
}
