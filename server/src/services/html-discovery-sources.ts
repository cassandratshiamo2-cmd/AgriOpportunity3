export type HtmlDiscoverySourceKey =
  | 'namc-vacancies'
  | 'agriseta-vacancies'
  | 'agriseta-funded-programmes'
  | 'arc-internships'
  | 'arc-graduate-placement'
  | 'doa-vacancies';

export type HtmlDiscoverySourceConfig = {
  key: HtmlDiscoverySourceKey;
  name: string;
  pageUrl: string;
  organisation: string;
};

export const htmlDiscoverySources: readonly HtmlDiscoverySourceConfig[] = [
  {
    key: 'namc-vacancies',
    name: 'NAMC advertised vacancies',
    pageUrl: 'https://www.namc.co.za/careers/advertised-vacancies/',
    organisation: 'National Agricultural Marketing Council',
  },
  {
    key: 'agriseta-vacancies',
    name: 'AgriSETA vacancies',
    pageUrl: 'https://www.agriseta.co.za/vacancies-2/',
    organisation: 'AgriSETA',
  },
  {
    key: 'agriseta-funded-programmes',
    name: 'AgriSETA funded learning programmes',
    pageUrl: 'https://www.agriseta.co.za/funded-learning-programmes/',
    organisation: 'AgriSETA',
  },
  {
    key: 'arc-internships',
    name: 'ARC internship programme',
    pageUrl: 'https://www.arc.agric.za/Pages/Careers/Internship-Programme.aspx',
    organisation: 'Agricultural Research Council',
  },
  {
    key: 'arc-graduate-placement',
    name: 'ARC graduate placement and development',
    pageUrl: 'https://www.arc.agric.za/Pages/Careers/PDP-and-Graduate-Placement.aspx',
    organisation: 'Agricultural Research Council',
  },
  {
    key: 'doa-vacancies',
    name: 'Department of Agriculture vacancies',
    pageUrl: 'https://www.nda.gov.za/index.php/vacancies',
    organisation: 'Department of Agriculture',
  },
];

function canonicalPageUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.port !== '' ||
      url.username ||
      url.password
    ) return undefined;
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

export function getHtmlDiscoverySource(pageUrl: string): HtmlDiscoverySourceConfig | undefined {
  const canonicalInput = canonicalPageUrl(pageUrl);
  if (!canonicalInput) return undefined;
  return htmlDiscoverySources.find(
    (source) => canonicalPageUrl(source.pageUrl) === canonicalInput,
  );
}

export function isAllowlistedAdvertUrl(
  pageUrl: string,
  advertUrl: string,
): boolean {
  try {
    const page = new URL(pageUrl);
    const advert = new URL(advertUrl);
    return advert.protocol === 'https:' &&
      advert.hostname === page.hostname &&
      !advert.username &&
      !advert.password &&
      advert.port === '' &&
      /\.(pdf|docx)$/i.test(advert.pathname);
  } catch {
    return false;
  }
}
