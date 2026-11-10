import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';

import { load } from 'cheerio';

import { canonicalizeUrl, discoveryCategories, isValidIsoDate } from './discovery-validation.js';
import type { CandidateDiscoveryInput } from './opportunity-discovery-service.js';

const maximumFeedBytes = 3 * 1024 * 1024;
const requestTimeoutMs = 15_000;
const maximumFeedItems = 100;
const maximumRetryAfterMs = 60_000;
const maximumRequestAttempts = 3;

export type FeedDiscoverySource = {
  name: string;
  baseUrl: string;
  sourceType: 'api' | 'rss';
  organisation?: string | null;
};

export type FeedOpportunityCandidate = Omit<
  CandidateDiscoveryInput,
  'sourceId' | 'runId'
>;

type FeedHttpResponse = {
  statusCode: number;
  contentType: string;
  body: string;
  retryAfter?: string;
};

type FeedRequester = (url: string) => Promise<FeedHttpResponse>;
type FeedPause = (milliseconds: number) => Promise<void>;

export class FeedSourceRequestError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const octets = address.split('.').map(Number);
  const [a, b] = octets;
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 2 || b === 88)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51) ||
    (a === 203 && b === 0)
  );
}

async function requestPublicHttps(urlValue: string): Promise<FeedHttpResponse> {
  const url = new URL(urlValue);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    isIP(url.hostname)
  ) {
    throw new FeedSourceRequestError(
      'Configured feed URL is not an allowed public HTTPS address.',
      false,
    );
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(url.hostname, { all: true, family: 4, verbatim: true });
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined;
    throw new FeedSourceRequestError(
      'Configured feed host could not be resolved.',
      code === 'EAI_AGAIN' || code === 'ENOTFOUND',
    );
  }
  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicIpv4(address))) {
    throw new FeedSourceRequestError(
      'Configured feed host does not resolve exclusively to public IPv4 addresses.',
      false,
    );
  }
  const address = addresses[0].address;

  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      method: 'GET',
      headers: {
        'user-agent': 'AgriOpportunityBot/1.0',
        accept: 'application/json, application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
    }, (response) => {
      const statusCode = response.statusCode ?? 0;
      if (statusCode < 200 || statusCode >= 300) {
        const retryAfter = response.headers['retry-after'];
        response.resume();
        resolve({
          statusCode,
          contentType: response.headers['content-type'] ?? '',
          body: '',
          ...(typeof retryAfter === 'string' ? { retryAfter } : {}),
        });
        return;
      }
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      response.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bytes.byteLength;
        if (totalBytes > maximumFeedBytes) {
          request.destroy(new Error('Feed response exceeded the size limit.'));
          return;
        }
        chunks.push(bytes);
      });
      response.on('end', () => resolve({
        statusCode,
        contentType: response.headers['content-type'] ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      response.on('error', () => reject(new FeedSourceRequestError(
        'Feed response stream failed.',
        true,
      )));
    });
    request.setTimeout(requestTimeoutMs, () => {
      request.destroy(new Error('Feed request timed out.'));
    });
    request.on('error', (error) => {
      const message = error instanceof Error ? error.message : '';
      const retryable = /timed out|ECONN|EAI_AGAIN|ENOTFOUND|socket hang up|network/i
        .test(message);
      reject(new FeedSourceRequestError(
        'Feed network request failed.',
        retryable,
      ));
    });
    request.end();
  });
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return load(value).text().replace(/\s+/g, ' ').trim().slice(0, 5_000) || null;
}

function readString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function findCategory(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.toLowerCase();
  return discoveryCategories.find((category) =>
    normalized.includes(category.toLowerCase()),
  ) ?? (/\bjob|vacanc(?:y|ies)|position\b/.test(normalized) ? 'Job' : null);
}

function listStrings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === 'string' && item.trim()) return [item.trim().slice(0, 500)];
      if (item && typeof item === 'object' && 'name' in item &&
          typeof item.name === 'string' && item.name.trim()) {
        return [item.name.trim().slice(0, 500)];
      }
      return [];
    }).slice(0, 50);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split(/\r?\n|[•●▪]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 50);
  }
  return [];
}

function normalizeCandidate(
  record: Record<string, unknown>,
  source: FeedDiscoverySource,
): FeedOpportunityCandidate | undefined {
  const title = readString(record, ['title', 'name']);
  const description = cleanText(readString(record, ['description', 'content', 'summary']));
  const sourceAdvert = readString(record, ['advertUrl', 'originalUrl', 'url', 'link']);
  const advertUrl = sourceAdvert
    ? safeHttpsUrl(sourceAdvert, source.baseUrl)
    : null;
  const applicationUrlValue = readString(record, [
    'officialApplicationUrl',
    'applicationUrl',
    'applyUrl',
  ]);
  const officialApplicationUrl = applicationUrlValue
    ? safeHttpsUrl(applicationUrlValue, source.baseUrl)
    : null;
  const rawClosingDate = readString(record, ['closingDate', 'deadline', 'applicationDeadline']);
  const closingDate = rawClosingDate ? parseFeedDate(rawClosingDate) : null;
  const rawOpeningDate = readString(record, ['openingDate', 'startDate', 'applicationsOpen']);
  const openingDate = rawOpeningDate ? parseFeedDate(rawOpeningDate) : null;
  const fundingBenefits = cleanText(readString(record, [
    'fundingBenefits',
    'benefits',
    'funding',
    'stipend',
  ]));
  const applicationInstructions = cleanText(readString(record, [
    'applicationInstructions',
    'howToApply',
    'applicationProcess',
  ]));
  const requirements = listStrings(record.requirements);
  const eligibilityRequirements = listStrings(
    record.eligibilityRequirements ?? record.eligibility,
  );
  const educationRequirements = listStrings(record.educationRequirements);
  const skillsRequirements = listStrings(record.skillsRequirements ?? record.skills);
  const rawCategory = readString(record, ['category', 'type']);
  const rawStatus = readString(record, ['status', 'state']);
  const identifier = readString(record, ['id', 'guid', 'identifier']);

  if (!title && !description && !advertUrl) return undefined;
  return {
    sourceUrl: source.baseUrl,
    advertUrl,
    externalIdentifier: identifier ?? (advertUrl ? canonicalizeUrl(advertUrl) : undefined),
    title,
    description,
    category: findCategory(rawCategory ?? title),
    organisation: readString(record, ['organisation', 'organization', 'employer']) ??
      source.organisation ??
      null,
    location: readString(record, ['location', 'city', 'province']),
    requirements,
    educationRequirements,
    eligibilityRequirements,
    skillsRequirements,
    openingDate,
    closingDate,
    fundingBenefits,
    applicationInstructions,
    sourceWithdrawn: Boolean(rawStatus && /^(withdrawn|cancelled|canceled|closed|inactive)$/i.test(rawStatus.trim())),
    officialApplicationUrl,
  };
}

function safeHttpsUrl(value: string, baseUrl: string): string | null {
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseFeedDate(value: string): string | null {
  if (isValidIsoDate(value)) return value;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const iso = parsed.toISOString().slice(0, 10);
  return isValidIsoDate(iso) ? iso : null;
}

function parseApiItems(body: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(body);
  const values = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>).items ??
        (parsed as Record<string, unknown>).opportunities
      : undefined;
  if (!Array.isArray(values)) throw new Error('JSON opportunity feed must be an array or contain an items array.');
  return values.filter(
    (item): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item),
  ).slice(0, maximumFeedItems);
}

function parseRssItems(body: string): Record<string, unknown>[] {
  const $ = load(body, { xmlMode: true });
  return $('item, entry').toArray().slice(0, maximumFeedItems).map((element) => {
    const item = $(element);
    const textOf = (selector: string) => item.find(selector).first().text().trim() || null;
    const linkNode = item.find('link').first();
    const link = linkNode.attr('href') ?? linkNode.text().trim() ?? null;
    return {
      title: textOf('title'),
      description: textOf('description, summary, content'),
      advertUrl: link,
      applicationUrl: textOf('applicationUrl, applyUrl'),
      id: textOf('guid, id'),
      category: textOf('category'),
      organisation: textOf('organisation, organization, author name'),
      location: textOf('location'),
      closingDate: textOf('closingDate, deadline'),
      openingDate: textOf('openingDate, startDate, applicationsOpen'),
      fundingBenefits: textOf('fundingBenefits, benefits, funding, stipend'),
      applicationInstructions: textOf('applicationInstructions, howToApply, applicationProcess'),
      status: textOf('status, state'),
      requirements: textOf('requirements'),
      eligibilityRequirements: textOf('eligibilityRequirements, eligibility'),
      educationRequirements: textOf('educationRequirements'),
      skillsRequirements: textOf('skillsRequirements, skills'),
    };
  });
}

export async function discoverFeedSource(
  source: FeedDiscoverySource,
  requestFeed: FeedRequester = requestPublicHttps,
  pause: FeedPause = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
): Promise<{ candidates: FeedOpportunityCandidate[]; warnings: string[] }> {
  let response: FeedHttpResponse | undefined;
  let requestError: unknown;
  for (let attempt = 0; attempt < maximumRequestAttempts; attempt += 1) {
    try {
      response = await requestFeed(source.baseUrl);
      const retryableStatus = response.statusCode === 429 || response.statusCode >= 500;
      if (!retryableStatus || attempt === maximumRequestAttempts - 1) break;
      const retryAfter = response.retryAfter;
      const retryDelay = retryAfter
        ? Number.isFinite(Number(retryAfter))
          ? Number(retryAfter) * 1_000
          : Date.parse(retryAfter) - Date.now()
        : 1_000 * (attempt + 1);
      await pause(Math.max(0, Math.min(maximumRetryAfterMs, retryDelay)));
    } catch (error) {
      requestError = error;
      const retryable = error instanceof FeedSourceRequestError && error.retryable;
      if (!retryable || attempt === maximumRequestAttempts - 1) throw error;
      await pause(1_000 * (attempt + 1));
    }
  }
  if (!response) {
    if (requestError instanceof Error) throw requestError;
    throw new FeedSourceRequestError('Feed request failed.', false);
  }
  const parsedUrl = new URL(source.baseUrl);
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
    throw new Error('Configured feed URL must use HTTPS and must not contain credentials.');
  }
  const isJson = source.sourceType === 'api';
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`Feed request returned HTTP ${response.statusCode}.`);
  }
  if (isJson && !/json/i.test(response.contentType)) {
    throw new Error('API discovery endpoint must return a JSON content type.');
  }
  if (!isJson && !/(xml|rss|atom)/i.test(response.contentType)) {
    throw new Error('RSS discovery endpoint must return an XML content type.');
  }
  const items = isJson ? parseApiItems(response.body) : parseRssItems(response.body);
  const warnings: string[] = [];
  const candidates = items.flatMap((item) => {
    const candidate = normalizeCandidate(item, source);
    if (!candidate) {
      warnings.push('FEED_ITEM_HAS_NO_OPPORTUNITY_CONTENT');
      return [];
    }
    return [candidate];
  });
  return { candidates, warnings };
}
