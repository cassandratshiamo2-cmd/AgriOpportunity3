export type OpportunityExternalLinkSource = {
  officialApplicationUrl?: string | null;
  advertUrl?: string | null;
  sourceUrl?: string | null;
};

export type OpportunityExternalLink = {
  url: string;
  label: string;
};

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
  addLink(opportunity.sourceUrl, 'Visit source website');

  return links;
}
