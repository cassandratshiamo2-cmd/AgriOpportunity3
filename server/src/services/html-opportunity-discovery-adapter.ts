import { load } from 'cheerio';
import mammoth from 'mammoth';
import { createRequire } from 'node:module';

import {
  getHtmlDiscoverySource,
  isAllowlistedAdvertUrl,
  type HtmlDiscoverySourceConfig,
} from './html-discovery-sources.js';
import {
  AssistedDiscoveryError,
  requestSafePublicPage,
  type AssistedDiscoveryNetwork,
  type SafePageResponse,
} from './assisted-opportunity-discovery.js';
import { canonicalizeUrl, isValidIsoDate } from './discovery-validation.js';

const userAgent = 'AgriOpportunityBot/1.0';
type RobotsPolicy = {
  isAllowed(url: string, userAgent?: string): boolean | undefined;
  getCrawlDelay(userAgent?: string): number | undefined;
};
type PdfParser = (data: Buffer) => Promise<{ text: string }>;
const require = createRequire(import.meta.url);
const robotsParser = require('robots-parser') as (url: string, contents: string) => RobotsPolicy;
const pdfParse = require('pdf-parse') as PdfParser;
const maxPageBytes = 2 * 1024 * 1024;
const maxDocumentBytes = 12 * 1024 * 1024;
const maxDocumentsPerSource = 10;
const requestTimeoutMs = 15_000;
const minimumRequestIntervalMs = 1_000;
const maxRequestAttempts = 3;
const maxRetryAfterMs = 60_000;
const nextRequestByHost = new Map<string, Promise<void>>();

export type ParsedDiscoveryCandidate = {
  sourceUrl: string;
  advertUrl: string;
  externalIdentifier: string;
  title: string | null;
  description: string | null;
  category: 'Bursary' | 'Internship' | 'Learnership' | 'Graduate placement' | 'Programme' | 'Job' | null;
  organisation: string | null;
  location: string | null;
  requirements: string[];
  educationRequirements: string[];
  eligibilityRequirements: string[];
  skillsRequirements: string[];
  openingDate: string | null;
  closingDate: string | null;
  fundingBenefits: string | null;
  applicationInstructions: string | null;
  sourceWithdrawn: boolean;
  officialApplicationUrl: string | null;
};

export type HtmlDiscoveryResult = {
  candidates: ParsedDiscoveryCandidate[];
  warnings: string[];
};

export class DiscoveryAdapterError extends Error {
  constructor(
    readonly code: 'ROBOTS_DENIED' | 'SOURCE_HTTP_ERROR' | 'SOURCE_TOO_LARGE' |
      'SOURCE_REDIRECT_REJECTED' | 'SOURCE_UNAVAILABLE' | 'SOURCE_PARSE_ERROR' |
      'SOURCE_DNS_UNAVAILABLE' | 'SOURCE_UNSAFE_DESTINATION' | 'SOURCE_TIMEOUT',
    readonly statusCode?: number,
  ) {
    super(code);
  }
}

function mapSafeRequestError(error: unknown): DiscoveryAdapterError {
  if (!(error instanceof AssistedDiscoveryError)) {
    return new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
  }
  switch (error.code) {
    case 'DNS_UNAVAILABLE':
      return new DiscoveryAdapterError('SOURCE_DNS_UNAVAILABLE');
    case 'UNSAFE_DESTINATION':
      return new DiscoveryAdapterError('SOURCE_UNSAFE_DESTINATION');
    case 'REQUEST_TIMEOUT':
      return new DiscoveryAdapterError('SOURCE_TIMEOUT');
    default:
      return new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
  }
}

function toResponse(response: SafePageResponse): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined) headers.set(name, value);
  }
  return new Response(Buffer.from(response.body), {
    status: response.statusCode,
    headers,
  });
}

type AdvertLink = {
  url: string;
  label: string;
  context: string;
  applicationUrl: string | null;
};

function isPageUrlAllowed(config: HtmlDiscoverySourceConfig, value: string): boolean {
  try {
    const url = new URL(value);
    const page = new URL(config.pageUrl);
    return url.protocol === 'https:' &&
      url.hostname === page.hostname &&
      !url.username &&
      !url.password &&
      url.port === '' &&
      url.pathname.replace(/\/+$/, '') === page.pathname.replace(/\/+$/, '');
  } catch {
    return false;
  }
}

function hasOpportunityContext(value: string): boolean {
  return /\b(vacanc(?:y|ies)|advert(?:isement)?|bursar(?:y|ies)|internship|graduate|placement|learnership|job|career|funded learning)\b/i
    .test(value);
}

async function waitForHostLimit(
  host: string,
  delayMs: number,
  pause: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const previous = nextRequestByHost.get(host) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => { release = resolve; });
  nextRequestByHost.set(host, current);
  await previous;
  await pause(delayMs);
  release();
  if (nextRequestByHost.get(host) === current) nextRequestByHost.delete(host);
}

function getRetryDelay(response: Response | undefined, attempt: number): number {
  const retryAfter = response?.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const retryAt = Number.isFinite(seconds)
      ? Date.now() + seconds * 1_000
      : Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
      const delay = Math.max(0, retryAt - Date.now());
      return delay <= maxRetryAfterMs ? delay : Number.POSITIVE_INFINITY;
    }
  }
  return Math.min(1_000 * (2 ** attempt), maxRetryAfterMs);
}

async function requestWithRetries(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  pause: (milliseconds: number) => Promise<void>,
  maximumBytes: number,
  network?: AssistedDiscoveryNetwork,
): Promise<Response> {
  let lastResponse: Response | undefined;
  for (let attempt = 0; attempt < maxRequestAttempts; attempt += 1) {
    try {
      if (fetcher !== fetch || network) {
        if (network) {
          const safeResponse = await requestSafePublicPage(
            url,
            maximumBytes,
            requestTimeoutMs,
            network,
          );
          lastResponse = toResponse(safeResponse);
        } else {
          lastResponse = await fetcher(url, init);
        }
      } else {
        const safeResponse = await requestSafePublicPage(
          url,
          maximumBytes,
          requestTimeoutMs,
        );
        lastResponse = toResponse(safeResponse);
      }
    } catch (error) {
      if (error instanceof AssistedDiscoveryError) throw mapSafeRequestError(error);
      if (error instanceof DiscoveryAdapterError) throw error;
      if (attempt === maxRequestAttempts - 1) {
        throw new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
      }
      await pause(1_000 * (2 ** attempt));
      continue;
    }
    if (lastResponse.status !== 429 && lastResponse.status < 500) return lastResponse;
    if (attempt === maxRequestAttempts - 1) return lastResponse;
    const delay = getRetryDelay(lastResponse, attempt);
    if (!Number.isFinite(delay)) return lastResponse;
    await pause(delay);
  }
  if (!lastResponse) throw new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
  return lastResponse;
}

function getAnchorContext(
  anchor: ReturnType<ReturnType<typeof load>>,
  pageUrl: string,
): {
  text: string;
  applicationUrl: string | null;
} {
  const node = anchor.get(0);
  if (!node) return { text: anchor.text().trim(), applicationUrl: null };

  let current = node.parent;
  for (let depth = 0; current && depth < 5; depth += 1, current = current.parent) {
    const container = load(current);
    const text = container.text().replace(/\s+/g, ' ').trim();
    if (text.length >= 20 && text.length <= 2_500 && hasOpportunityContext(text)) {
      let applicationUrl: string | null = null;
      container('a[href]').each((_index, element) => {
        if (applicationUrl) return;
        const linked = container(element);
        if (!/\b(apply|application|e-recruitment|recruitment portal)\b/i.test(linked.text())) {
          return;
        }
        try {
          const url = new URL(linked.attr('href') ?? '', pageUrl);
          if (url.protocol === 'https:' && !url.username && !url.password) {
            applicationUrl = url.toString();
          }
        } catch {
          return;
        }
      });
      return { text, applicationUrl };
    }
  }
  return {
    text: anchor.text().replace(/\s+/g, ' ').trim(),
    applicationUrl: null,
  };
}

export function extractOfficialAdvertLinks(
  html: string,
  config: HtmlDiscoverySourceConfig,
): AdvertLink[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const links = new Map<string, AdvertLink>();

  $('a[href]').each((_index, element) => {
    const anchor = $(element);
    const rawUrl = anchor.attr('href');
    if (!rawUrl) return;
    let url: URL;
    try {
      url = new URL(rawUrl, config.pageUrl);
    } catch {
      return;
    }
    if (!isAllowlistedAdvertUrl(config.pageUrl, url.toString())) return;

    const label = anchor.text().replace(/\s+/g, ' ').trim();
    const context = getAnchorContext(anchor, config.pageUrl);
    if (!hasOpportunityContext(`${label} ${context.text} ${url.pathname}`)) return;

    const canonicalUrl = canonicalizeUrl(url.toString());
    links.set(canonicalUrl, {
      url: url.toString(),
      label,
      context: context.text,
      applicationUrl: context.applicationUrl,
    });
  });

  return [...links.values()].slice(0, maxDocumentsPerSource);
}

function parseDateText(text: string): string | null {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
  if (iso && isValidIsoDate(iso)) return iso;

  const monthNames = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ];
  const match = text.match(
    /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i,
  );
  if (!match) return null;
  const month = monthNames.indexOf(match[2].toLowerCase()) + 1;
  const date = `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return isValidIsoDate(date) ? date : null;
}

export function extractClosingDate(text: string): string | null {
  const labelledDate = text.match(
    /closing\s+date(?:\s+for\s+applications)?\s*[:\-–]?\s*([^\n.;]{1,100})/i,
  )?.[1];
  return labelledDate ? parseDateText(labelledDate) : null;
}

function extractDateByLabel(text: string, label: string): string | null {
  const labeledDate = text.match(
    new RegExp(`${label}\\s*[:\\-–]?\\s*([^\\n.;]{1,100})`, 'i'),
  )?.[1];
  return labeledDate ? parseDateText(labeledDate) : null;
}

export function createAdvertIdentifier(advertUrl: string): string {
  return canonicalizeUrl(advertUrl);
}

function extractCategory(text: string): ParsedDiscoveryCandidate['category'] {
  if (/\bbursar(?:y|ies)\b/i.test(text)) return 'Bursary';
  if (/\binternship\b/i.test(text)) return 'Internship';
  if (/\blearnership\b/i.test(text)) return 'Learnership';
  if (/\bgraduate\s+(?:placement|programme|program)\b/i.test(text)) return 'Graduate placement';
  if (/\bjob\s+title\s*:/i.test(text) || /\bjob|vacanc(?:y|ies)|position|post\b/i.test(text)) {
    return 'Job';
  }
  if (/\b(?:programme|program)\b/i.test(text)) return 'Programme';
  return null;
}

function meaningfulTitle(label: string, documentText: string, fileUrl: string): string | null {
  const labeledTitle = documentText.match(
    /\b(?:job|opportunity|position)\s+title\s*[:\-]?\s*([^\r\n]{3,250})/i,
  )?.[1]?.trim();
  if (labeledTitle) return labeledTitle;
  if (
    label.length >= 4 &&
    !/^(download|click here|view|read more|advert|advertisement|job advert|pdf)$/i.test(label)
  ) {
    return label.slice(0, 250);
  }
  const firstLine = documentText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find((line) => line.length >= 5 && line.length <= 250 &&
      !/^(page\s+\d+|http|www\.|closing date|council members|type of position)/i.test(line));
  if (firstLine) return firstLine;
  const filename = decodeURIComponent(new URL(fileUrl).pathname.split('/').pop() ?? '')
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return filename.length >= 5 ? filename.slice(0, 250) : null;
}

function extractLocation(text: string): string | null {
  const value = text.match(
    /\b(?:location|based(?:\s+at)?|place of work)\s*[:\-]?\s*([^\n.;]{2,100})/i,
  )?.[1];
  return value?.trim() || null;
}

function extractLabeledValue(text: string, label: string): string | null {
  return text.match(
    new RegExp(`\\b${label}\\s*[:\\-]?\\s*([^\\r\\n]{2,250})`, 'i'),
  )?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
}

function extractApplicationUrlFromText(text: string): string | null {
  const urlPattern = /https:\/\/[^\s<>"')]+/gi;
  for (const match of text.matchAll(urlPattern)) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    const precedingText = text.slice(Math.max(0, match.index! - 120), match.index);
    if (!/\b(apply|application|submit your application|e-recruitment|recruitment portal)\b/i
      .test(precedingText)) continue;
    try {
      const applicationUrl = new URL(url);
      if (
        applicationUrl.protocol === 'https:' &&
        !applicationUrl.username &&
        !applicationUrl.password
      ) return applicationUrl.toString();
    } catch {
      continue;
    }
  }
  return null;
}

function extractRequirements(text: string): string[] {
  const match = text.match(
    /(?:minimum requirements|requirements|eligibility criteria|who can apply)\s*[:\n]\s*([\s\S]{1,1500}?)(?:\n\s*(?:how to apply|application|closing date|enquiries)\b|$)/i,
  )?.[1];
  return match
    ? match.split(/\n|[•●▪]/).map((item) => item.replace(/^[\s\-*]+/, '').trim())
      .filter((item) => item.length >= 8 && item.length <= 500).slice(0, 20)
    : [];
}

function extractBulletSection(
  text: string,
  heading: string,
  nextHeadings: string,
): string[] {
  const headingMatch = new RegExp(
    `(?:^|\\n)\\s*${heading}\\s*:?\\s*(?:\\r?\\n|$)`,
    'i',
  ).exec(text);
  if (!headingMatch) return [];
  const start = headingMatch.index + headingMatch[0].length;
  const remainder = text.slice(start);
  const end = new RegExp(`\\n\\s*(?:${nextHeadings})\\b`, 'i').exec(remainder);
  const section = end ? remainder.slice(0, end.index) : remainder;
  return section
    .split(/(?:^|\n)\s*[•●▪]\s*/u)
    .map((item) => item.replace(/\r?\n\s*\d{1,2}\s*$/, '').replace(/\s+/g, ' ').trim())
    .filter((item) => item.length >= 8 && item.length <= 500)
    .slice(0, 30);
}

function extractLabeledSection(text: string, labels: string[]): string | null {
  const labelPattern = labels.join('|');
  const match = text.match(
    new RegExp(
      `(?:${labelPattern})\\s*[:\\n]\\s*([\\s\\S]{1,1200}?)(?=\\n\\s*(?:how to apply|application|closing date|opening date|enquiries|minimum requirements|eligibility)\\b|$)`,
      'i',
    ),
  )?.[1];
  const value = match?.replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, 2_000) : null;
}

function buildMetadataDescription(
  title: string | null,
  positionType: string | null,
  location: string | null,
  referenceNumber: string | null,
  closingDate: string | null,
): string | null {
  if (!title) return null;
  const details = [
    positionType ? `Position type: ${positionType}.` : null,
    location ? `Location: ${location}.` : null,
    referenceNumber ? `Reference: ${referenceNumber}.` : null,
    closingDate ? `Closing date: ${closingDate}.` : null,
  ].filter((detail): detail is string => detail !== null);
  return [
    `Official advertisement for ${title}.`,
    ...details,
    'See the original advertisement for full requirements and application details.',
  ].join(' ');
}

function extractApplicationInstructions(
  text: string,
  hasApplicationLink: boolean,
): string | null {
  const labeled = extractLabeledSection(text, ['how to apply', 'application instructions']);
  if (labeled) return labeled;
  const explicit = text.match(
    /\bapplications?\s+(?:must|should|are to)\s+be submitted\b[^\r\n.;]{0,180}/i,
  )?.[0]?.replace(/\s+/g, ' ').trim();
  if (explicit) return explicit;
  if (hasApplicationLink && /\bapply online|online application|submit.*application/i.test(text)) {
    return 'Submit the application through the official online portal linked from the source page.';
  }
  return null;
}

export function parseAdvertText(
  config: Pick<HtmlDiscoverySourceConfig, 'pageUrl' | 'organisation'>,
  link: AdvertLink,
  documentText: string,
): ParsedDiscoveryCandidate {
  const combinedText = `${link.label}\n${link.context}\n${documentText}`;
  const title = meaningfulTitle(link.label, documentText, link.url);
  const category = extractCategory(`${title ?? ''}\n${combinedText}`);
  const positionType = extractLabeledValue(documentText, 'type of position');
  const location = extractLocation(documentText) ?? extractLocation(link.context);
  const referenceNumber = extractLabeledValue(documentText, 'reference(?:\\s+no\\.?)?');
  const closingDate = extractClosingDate(documentText) ?? extractClosingDate(link.context);
  const qualificationRequirements = extractBulletSection(
    documentText,
    'qualification and experience',
    'knowledge and skills|competencies|key focus area|how to apply|closing date',
  );
  const generalRequirements = extractRequirements(documentText);
  const requirements = [...new Set([...qualificationRequirements, ...generalRequirements])]
    .slice(0, 30);
  const skillsRequirements = extractBulletSection(
    documentText,
    'knowledge and skills',
    'competencies|key focus area|how to apply|closing date',
  );
  return {
    sourceUrl: config.pageUrl,
    advertUrl: link.url,
    externalIdentifier: canonicalizeUrl(link.url),
    title,
    description: buildMetadataDescription(
      title,
      positionType,
      location,
      referenceNumber,
      closingDate,
    ),
    category,
    organisation: config.organisation || null,
    location,
    requirements,
    educationRequirements: qualificationRequirements.filter((item) =>
      /\b(?:degree|diploma|qualification|bachelor|honou?rs?|masters?|ph\.?d|bsc|beng|bvsc)\b/i
        .test(item),
    ),
    eligibilityRequirements: qualificationRequirements.length > 0
      ? qualificationRequirements
      : requirements,
    skillsRequirements: skillsRequirements
      .filter((item) => item.length <= 150),
    openingDate: extractDateByLabel(documentText, 'opening date'),
    closingDate,
    fundingBenefits: extractLabeledSection(documentText, [
      'funding',
      'benefits',
      'stipend',
      'remuneration',
      'salary',
    ]),
    applicationInstructions: extractApplicationInstructions(
      combinedText,
      link.applicationUrl !== null,
    ),
    sourceWithdrawn: /\b(?:status\s*:\s*(?:withdrawn|cancelled|canceled|closed|inactive)|(?:this\s+)?(?:advert|opportunity|vacancy|position)\s+(?:has been\s+)?(?:withdrawn|cancelled|canceled|closed)|position no longer available)\b/i
      .test(`${link.context}\n${documentText}`),
    officialApplicationUrl: link.applicationUrl ?? extractApplicationUrlFromText(documentText),
  };
}

export function parseAssistedAdvertText(input: {
  sourceUrl: string;
  advertUrl: string;
  titleHint: string | null;
  organisation: string | null;
  context: string;
  applicationUrl: string | null;
  documentText: string;
}): ParsedDiscoveryCandidate {
  const parsed = parseAdvertText(
    { pageUrl: input.sourceUrl, organisation: input.organisation ?? '' },
    {
      url: input.advertUrl,
      label: input.titleHint ?? '',
      context: input.context,
      applicationUrl: input.applicationUrl,
    },
    input.documentText,
  );
  return {
    ...parsed,
    organisation: input.organisation ??
      extractLabeledValue(input.documentText, '(?:organisation|organization|employer)'),
    requirements: parsed.requirements.slice(0, 10).map((value) => value.slice(0, 250)),
    educationRequirements: parsed.educationRequirements.slice(0, 10)
      .map((value) => value.slice(0, 250)),
    eligibilityRequirements: parsed.eligibilityRequirements.slice(0, 10)
      .map((value) => value.slice(0, 250)),
    skillsRequirements: parsed.skillsRequirements.slice(0, 10)
      .map((value) => value.slice(0, 150)),
    fundingBenefits: parsed.fundingBenefits?.slice(0, 500) ?? null,
    applicationInstructions: parsed.applicationInstructions?.slice(0, 500) ?? null,
  };
}

export async function extractAdvertDocumentText(
  bytes: Uint8Array,
  contentType: string,
): Promise<string> {
  if (contentType.includes('pdf')) {
    return (await pdfParse(Buffer.from(bytes))).text;
  }
  if (contentType.includes('wordprocessingml')) {
    return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  }
  throw new DiscoveryAdapterError('SOURCE_PARSE_ERROR');
}

async function readLimitedBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new DiscoveryAdapterError('SOURCE_TOO_LARGE');
  }
  if (!response.body) return new Uint8Array();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new DiscoveryAdapterError('SOURCE_TOO_LARGE');
    }
    chunks.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function getRobotsPolicy(
  config: HtmlDiscoverySourceConfig,
  fetcher: typeof fetch,
  pause: (milliseconds: number) => Promise<void>,
  network?: AssistedDiscoveryNetwork,
): Promise<RobotsPolicy> {
  const url = new URL('/robots.txt', config.pageUrl);
  await waitForHostLimit(url.hostname, minimumRequestIntervalMs, pause);
  let response: Response;
  try {
    response = await requestWithRetries(url.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'user-agent': userAgent },
      signal: AbortSignal.timeout(requestTimeoutMs),
    }, fetcher, pause, 256 * 1024, network);
  } catch (error) {
    if (error instanceof DiscoveryAdapterError) throw error;
    throw new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
  }
  if (response.status === 404) {
    return robotsParser(url.toString(), 'User-agent: *\nAllow: /');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DiscoveryAdapterError('SOURCE_HTTP_ERROR', response.status);
  }
  const bytes = await readLimitedBody(response, 256 * 1024);
  return robotsParser(url.toString(), new TextDecoder().decode(bytes));
}

async function fetchAllowedResource(
  initialUrl: string,
  config: HtmlDiscoverySourceConfig,
  robots: RobotsPolicy,
  fetcher: typeof fetch,
  maxBytes: number,
  pause: (milliseconds: number) => Promise<void>,
  network?: AssistedDiscoveryNetwork,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  let url = initialUrl;
  for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
    const isPage = isPageUrlAllowed(config, url);
    const isDocument = isAllowlistedAdvertUrl(config.pageUrl, url);
    if ((!isPage && !isDocument) || robots.isAllowed(url, userAgent) !== true) {
      throw new DiscoveryAdapterError('ROBOTS_DENIED');
    }

    let response: Response;
    try {
      const requestDelay = Math.max(
        minimumRequestIntervalMs,
        (robots.getCrawlDelay(userAgent) ?? 0) * 1_000,
      );
      await waitForHostLimit(new URL(url).hostname, requestDelay, pause);
      response = await requestWithRetries(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': userAgent, accept: isDocument ? 'application/pdf' : 'text/html' },
        signal: AbortSignal.timeout(requestTimeoutMs),
      }, fetcher, async (milliseconds) => {
        await pause(milliseconds);
        await waitForHostLimit(new URL(url).hostname, requestDelay, pause);
      }, maxBytes, network);
    } catch (error) {
      if (error instanceof DiscoveryAdapterError) throw error;
      throw new DiscoveryAdapterError('SOURCE_UNAVAILABLE');
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirectCount === 3) {
        throw new DiscoveryAdapterError('SOURCE_REDIRECT_REJECTED');
      }
      const redirectedUrl = new URL(location, url).toString();
      if (
        !isPageUrlAllowed(config, redirectedUrl) &&
        !isAllowlistedAdvertUrl(config.pageUrl, redirectedUrl)
      ) {
        throw new DiscoveryAdapterError('SOURCE_REDIRECT_REJECTED');
      }
      url = redirectedUrl;
      continue;
    }
    if (!response.ok) throw new DiscoveryAdapterError('SOURCE_HTTP_ERROR', response.status);
    const bytes = await readLimitedBody(response, maxBytes);
    return {
      bytes,
      contentType: response.headers.get('content-type')?.toLowerCase() ?? '',
    };
  }
  throw new DiscoveryAdapterError('SOURCE_REDIRECT_REJECTED');
}

export async function discoverHtmlSource(
  config: HtmlDiscoverySourceConfig,
  fetcher: typeof fetch = fetch,
  pause: (milliseconds: number) => Promise<void> = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  network?: AssistedDiscoveryNetwork,
): Promise<HtmlDiscoveryResult> {
  const robots = await getRobotsPolicy(config, fetcher, pause, network);
  if (robots.isAllowed(config.pageUrl, userAgent) !== true) {
    throw new DiscoveryAdapterError('ROBOTS_DENIED');
  }
  const page = await fetchAllowedResource(
    config.pageUrl,
    config,
    robots,
    fetcher,
    maxPageBytes,
    pause,
    network,
  );
  if (!page.contentType.includes('text/html')) {
    throw new DiscoveryAdapterError('SOURCE_PARSE_ERROR');
  }

  const pageHtml = new TextDecoder().decode(page.bytes);
  const links = extractOfficialAdvertLinks(pageHtml, config);
  const candidates: ParsedDiscoveryCandidate[] = [];
  const warnings: string[] = [];

  for (const link of links) {
    const extension = new URL(link.url).pathname.toLowerCase();
    if (!extension.endsWith('.pdf') && !extension.endsWith('.docx')) continue;
    try {
      const document = await fetchAllowedResource(
        link.url,
        config,
        robots,
        fetcher,
        maxDocumentBytes,
        pause,
        network,
      );
      const isPdf = extension.endsWith('.pdf');
      if (
        isPdf && !document.contentType.includes('pdf') ||
        !isPdf && !document.contentType.includes('wordprocessingml')
      ) {
        warnings.push('ADVERT_CONTENT_TYPE_UNSUPPORTED');
        candidates.push(parseAdvertText(config, link, ''));
        continue;
      }
      const documentText = await extractAdvertDocumentText(
        document.bytes,
        document.contentType,
      );
      candidates.push(parseAdvertText(config, link, documentText));
    } catch {
      warnings.push('ADVERT_DOCUMENT_UNAVAILABLE_OR_UNREADABLE');
      candidates.push(parseAdvertText(config, link, ''));
    }
  }
  return { candidates, warnings };
}

export function getConfiguredHtmlSource(pageUrl: string): HtmlDiscoverySourceConfig | undefined {
  return getHtmlDiscoverySource(pageUrl);
}
