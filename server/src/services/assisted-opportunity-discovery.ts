import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';

import { load } from 'cheerio';

import {
  extractAdvertDocumentText,
  parseAssistedAdvertText,
  type ParsedDiscoveryCandidate,
} from './html-opportunity-discovery-adapter.js';
import { isValidIsoDate } from './discovery-validation.js';

const userAgent = 'AgriOpportunityAssistedDiscovery/1.0';
const maximumHtmlBytes = 2 * 1024 * 1024;
const maximumDocumentBytes = 12 * 1024 * 1024;
const maximumRobotsBytes = 256 * 1024;
const maximumRequestTimeMs = 8_000;
const maximumTotalTimeMs = 15_000;
const maximumApplicationLookupTimeMs = 3_000;
const maximumRedirects = 3;
const require = createRequire(import.meta.url);
const robotsParser = require('robots-parser') as (
  url: string,
  contents: string,
) => {
  isAllowed(url: string, userAgent?: string): boolean | undefined;
  getCrawlDelay(userAgent?: string): number | undefined;
};

export type SafePageResponse = {
  statusCode: number;
  headers: Record<string, string | undefined>;
  body: Uint8Array;
};

type ResolvedAddress = { address: string; family: number };
type ResolvePublicAddresses = (hostname: string) => Promise<ResolvedAddress[]>;
type RequestPinnedHttps = (
  url: URL,
  address: string,
  maximumBytes: number,
  timeoutMs: number,
) => Promise<SafePageResponse>;

export type AssistedDiscoveryNetwork = {
  resolve?: ResolvePublicAddresses;
  request?: RequestPinnedHttps;
  pause?: (milliseconds: number) => Promise<void>;
};

export type AssistedOpportunityCandidate = Omit<
  ParsedDiscoveryCandidate,
  'sourceWithdrawn'
> & {
  sourceWithdrawn: boolean;
  reviewNotes: string;
};

export type AssistedOpportunityExtraction = {
  candidate: AssistedOpportunityCandidate;
  missingFields: string[];
  warnings: string[];
};

export class AssistedDiscoveryError extends Error {
  constructor(
    readonly code:
      | 'INVALID_URL'
      | 'UNSAFE_DESTINATION'
      | 'DNS_UNAVAILABLE'
      | 'REQUEST_TIMEOUT'
      | 'SOURCE_UNAVAILABLE'
      | 'ROBOTS_DENIED'
      | 'ACCESS_RESTRICTED'
      | 'PERMISSION_REQUIRED'
      | 'REDIRECT_REJECTED'
      | 'HTTP_ERROR'
      | 'RESPONSE_TOO_LARGE'
      | 'UNSUPPORTED_CONTENT_TYPE'
      | 'INVALID_PAGE',
    readonly statusCode?: number,
  ) {
    super(getSafeErrorMessage(code, statusCode));
  }
}

function getSafeErrorMessage(
  code: AssistedDiscoveryError['code'],
  statusCode?: number,
): string {
  switch (code) {
    case 'INVALID_URL':
      return 'Enter a complete HTTPS opportunity URL.';
    case 'UNSAFE_DESTINATION':
      return 'The URL does not resolve to a safe public HTTPS destination.';
    case 'DNS_UNAVAILABLE':
      return 'The destination could not be resolved safely.';
    case 'REQUEST_TIMEOUT':
      return 'The source did not respond within the allowed time.';
    case 'SOURCE_UNAVAILABLE':
      return 'The source could not be fetched safely.';
    case 'ROBOTS_DENIED':
      return 'The source robots policy disallows access to this page.';
    case 'ACCESS_RESTRICTED':
      return 'The source denied access; authenticated or restricted pages are not fetched.';
    case 'PERMISSION_REQUIRED':
      return 'Current source permission does not authorize collection of this content.';
    case 'REDIRECT_REJECTED':
      return 'The URL redirected to an unsupported or unsafe destination.';
    case 'HTTP_ERROR':
      return statusCode
        ? `The source returned HTTP ${statusCode}.`
        : 'The source returned an unsuccessful response.';
    case 'RESPONSE_TOO_LARGE':
      return 'The source response exceeds the allowed size.';
    case 'UNSUPPORTED_CONTENT_TYPE':
      return 'Only public HTML pages and PDF or DOCX advertisements can be read.';
    case 'INVALID_PAGE':
      return 'The URL does not appear to contain an opportunity advertisement.';
  }
}

function ipv4ToInteger(value: string): number | undefined {
  if (isIP(value) !== 4) return undefined;
  const octets = value.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => octet < 0 || octet > 255)) {
    return undefined;
  }
  return (
    octets[0] * 0x1000000 +
    octets[1] * 0x10000 +
    octets[2] * 0x100 +
    octets[3]
  ) >>> 0;
}

function isInIpv4Range(address: number, network: string, prefix: number): boolean {
  const networkAddress = ipv4ToInteger(network);
  if (networkAddress === undefined) return true;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (address & mask) === (networkAddress & mask);
}

export function isPublicIpv4Address(value: string): boolean {
  const address = ipv4ToInteger(value);
  if (address === undefined) return false;
  const nonPublicRanges: Array<[string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ];
  return nonPublicRanges.every(
    ([network, prefix]) => !isInIpv4Range(address, network, prefix),
  );
}

const blockedHostSuffixes = [
  '.localhost',
  '.local',
  '.internal',
  '.test',
  '.invalid',
  '.example',
  '.home.arpa',
  '.onion',
  '.arpa',
];

export function validateAssistedDiscoveryUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AssistedDiscoveryError('INVALID_URL');
  }
  const hostname = url.hostname.toLowerCase();
  const hostnameWithoutBrackets = hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username ||
    url.password ||
    isIP(hostnameWithoutBrackets) !== 0 ||
    hostname.endsWith('.') ||
    !hostname.includes('.') ||
    hostname.length > 253 ||
    hostname.split('.').some((label) => label.length === 0 || label.length > 63) ||
    blockedHostSuffixes.some((suffix) =>
      hostname === suffix.slice(1) || hostname.endsWith(suffix),
    )
  ) {
    throw new AssistedDiscoveryError('UNSAFE_DESTINATION');
  }
  url.hash = '';
  return url;
}

function requestPinnedHttps(
  url: URL,
  address: string,
  maximumBytes: number,
  timeoutMs: number,
): Promise<SafePageResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    const finish = (error?: Error, response?: SafePageResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else if (response) resolve(response);
      else reject(new AssistedDiscoveryError('SOURCE_UNAVAILABLE'));
    };
    const lookup = (
      _hostname: string,
      _options: unknown,
      callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void,
    ) => callback(null, address, 4);
    const request = httpsRequest({
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      servername: url.hostname,
      family: 4,
      lookup,
      agent: false,
      headers: {
        'user-agent': userAgent,
        accept: 'text/html,application/xhtml+xml,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'accept-encoding': 'identity',
      },
    }, (response) => {
      const headers: Record<string, string | undefined> = {
        'content-type': typeof response.headers['content-type'] === 'string'
          ? response.headers['content-type']
          : undefined,
        'content-length': typeof response.headers['content-length'] === 'string'
          ? response.headers['content-length']
          : undefined,
        location: typeof response.headers.location === 'string'
          ? response.headers.location
          : undefined,
      };
      const declaredLength = Number(headers['content-length']);
      if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
        response.resume();
        request.destroy();
        finish(new AssistedDiscoveryError('RESPONSE_TOO_LARGE'));
        return;
      }
      response.on('data', (chunk: Buffer | Uint8Array) => {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += data.byteLength;
        if (totalBytes > maximumBytes) {
          response.destroy();
          request.destroy();
          finish(new AssistedDiscoveryError('RESPONSE_TOO_LARGE'));
          return;
        }
        chunks.push(data);
      });
      response.on('end', () => finish(undefined, {
        statusCode: response.statusCode ?? 0,
        headers,
        body: Buffer.concat(chunks, totalBytes),
      }));
      response.on('aborted', () => {
        finish(new AssistedDiscoveryError('SOURCE_UNAVAILABLE'));
      });
    });
    const timeout = setTimeout(() => {
      timedOut = true;
      request.destroy();
    }, timeoutMs);
    request.on('error', () => {
      finish(new AssistedDiscoveryError(
        timedOut ? 'REQUEST_TIMEOUT' : 'SOURCE_UNAVAILABLE',
      ));
    });
    request.end();
  });
}

type SafeFetchDependencies = {
  resolve: ResolvePublicAddresses;
  request: RequestPinnedHttps;
  pause: (milliseconds: number) => Promise<void>;
};

const defaultDependencies: SafeFetchDependencies = {
  resolve: async (hostname) => dnsLookup(hostname, {
    all: true,
    family: 4,
    verbatim: true,
  }),
  request: requestPinnedHttps,
  pause: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

async function makePinnedRequest(
  url: URL,
  maximumBytes: number,
  deadline: number,
  dependencies: SafeFetchDependencies,
): Promise<SafePageResponse> {
  let addresses: ResolvedAddress[];
  let resolutionTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new AssistedDiscoveryError('REQUEST_TIMEOUT');
    addresses = await Promise.race([
      dependencies.resolve(url.hostname),
      new Promise<ResolvedAddress[]>((_resolve, reject) => {
        resolutionTimeout = setTimeout(
          () => reject(new AssistedDiscoveryError('REQUEST_TIMEOUT')),
          remainingMs,
        );
      }),
    ]);
  } catch (error) {
    if (error instanceof AssistedDiscoveryError) throw error;
    throw new AssistedDiscoveryError('DNS_UNAVAILABLE');
  } finally {
    if (resolutionTimeout) clearTimeout(resolutionTimeout);
  }
  const ipv4Addresses = addresses.filter((address) => address.family === 4);
  if (ipv4Addresses.length === 0) {
    throw new AssistedDiscoveryError('DNS_UNAVAILABLE');
  }
  if (ipv4Addresses.some((address) => !isPublicIpv4Address(address.address))) {
    throw new AssistedDiscoveryError('UNSAFE_DESTINATION');
  }
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) throw new AssistedDiscoveryError('REQUEST_TIMEOUT');
  try {
    return await dependencies.request(
      url,
      ipv4Addresses[0].address,
      maximumBytes,
      Math.min(maximumRequestTimeMs, remainingMs),
    );
  } catch (error) {
    if (error instanceof AssistedDiscoveryError) throw error;
    throw new AssistedDiscoveryError('SOURCE_UNAVAILABLE');
  }
}

export async function requestSafePublicPage(
  inputUrl: string,
  maximumBytes: number,
  timeoutMs: number,
  network: AssistedDiscoveryNetwork = {},
): Promise<SafePageResponse> {
  const url = validateAssistedDiscoveryUrl(inputUrl);
  if (!Number.isInteger(maximumBytes) || maximumBytes < 1 ||
      !Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new AssistedDiscoveryError('INVALID_URL');
  }
  const dependencies: SafeFetchDependencies = {
    resolve: network.resolve ?? defaultDependencies.resolve,
    request: network.request ?? defaultDependencies.request,
    pause: network.pause ?? defaultDependencies.pause,
  };
  return makePinnedRequest(
    url,
    maximumBytes,
    Date.now() + Math.min(timeoutMs, maximumTotalTimeMs),
    dependencies,
  );
}

function isRedirectStatus(statusCode: number): boolean {
  return [301, 302, 303, 307, 308].includes(statusCode);
}

async function fetchResource(
  initialUrl: URL,
  originHostname: string,
  maximumBytes: number,
  deadline: number,
  dependencies: SafeFetchDependencies,
  robots?: ReturnType<typeof robotsParser>,
): Promise<{ response: SafePageResponse; finalUrl: URL }> {
  let url = initialUrl;
  for (let redirectCount = 0; redirectCount <= maximumRedirects; redirectCount += 1) {
    const safeUrl = validateAssistedDiscoveryUrl(url.toString());
    if (safeUrl.hostname !== originHostname) {
      throw new AssistedDiscoveryError('REDIRECT_REJECTED');
    }
    if (robots && robots.isAllowed(safeUrl.toString(), userAgent) !== true) {
      throw new AssistedDiscoveryError('ROBOTS_DENIED');
    }
    const response = await makePinnedRequest(
      safeUrl,
      maximumBytes,
      deadline,
      dependencies,
    );
    if (!isRedirectStatus(response.statusCode)) {
      return { response, finalUrl: safeUrl };
    }
    const location = response.headers.location;
    if (!location || redirectCount === maximumRedirects) {
      throw new AssistedDiscoveryError('REDIRECT_REJECTED');
    }
    let redirectedUrl: URL;
    try {
      redirectedUrl = validateAssistedDiscoveryUrl(new URL(location, safeUrl).toString());
    } catch {
      throw new AssistedDiscoveryError('REDIRECT_REJECTED');
    }
    if (redirectedUrl.hostname !== originHostname) {
      throw new AssistedDiscoveryError('REDIRECT_REJECTED');
    }
    url = redirectedUrl;
  }
  throw new AssistedDiscoveryError('REDIRECT_REJECTED');
}

async function getRobotsPolicy(
  url: URL,
  deadline: number,
  dependencies: SafeFetchDependencies,
): Promise<ReturnType<typeof robotsParser>> {
  const robotsUrl = new URL('/robots.txt', url.origin);
  const response = await makePinnedRequest(
    robotsUrl,
    maximumRobotsBytes,
    deadline,
    dependencies,
  );
  if (response.statusCode === 404) {
    return robotsParser(robotsUrl.toString(), 'User-agent: *\nAllow: /');
  }
  if ([401, 403, 429].includes(response.statusCode)) {
    throw new AssistedDiscoveryError('ACCESS_RESTRICTED');
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new AssistedDiscoveryError('HTTP_ERROR', response.statusCode);
  }
  return robotsParser(robotsUrl.toString(), Buffer.from(response.body).toString('utf8'));
}

export async function fetchAssistedOpportunityPage(
  inputUrl: string,
  network: AssistedDiscoveryNetwork = {},
): Promise<{ originalUrl: string; finalUrl: string; bytes: Uint8Array; contentType: string }> {
  const originalUrl = validateAssistedDiscoveryUrl(inputUrl);
  const dependencies: SafeFetchDependencies = {
    resolve: network.resolve ?? defaultDependencies.resolve,
    request: network.request ?? defaultDependencies.request,
    pause: network.pause ?? defaultDependencies.pause,
  };
  const deadline = Date.now() + maximumTotalTimeMs;
  const robots = await getRobotsPolicy(originalUrl, deadline, dependencies);
  if (robots.isAllowed(originalUrl.toString(), userAgent) !== true) {
    throw new AssistedDiscoveryError('ROBOTS_DENIED');
  }
  const crawlDelaySeconds = robots.getCrawlDelay(userAgent) ?? 0;
  if (!Number.isFinite(crawlDelaySeconds) || crawlDelaySeconds < 0) {
    throw new AssistedDiscoveryError('ROBOTS_DENIED');
  }
  if (crawlDelaySeconds > 0) {
    const delayMs = Math.ceil(crawlDelaySeconds * 1_000);
    if (Date.now() + delayMs >= deadline) {
      throw new AssistedDiscoveryError('REQUEST_TIMEOUT');
    }
    await dependencies.pause(delayMs);
  }
  const { response, finalUrl } = await fetchResource(
    originalUrl,
    originalUrl.hostname,
    maximumDocumentBytes,
    deadline,
    dependencies,
    robots,
  );
  if ([401, 403, 429].includes(response.statusCode)) {
    throw new AssistedDiscoveryError('ACCESS_RESTRICTED');
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new AssistedDiscoveryError('HTTP_ERROR', response.statusCode);
  }
  const contentType = response.headers['content-type']?.toLowerCase() ?? '';
  const isHtml = contentType.includes('text/html') ||
    contentType.includes('application/xhtml+xml');
  const isPdf = contentType.includes('pdf') ||
    Buffer.from(response.body).subarray(0, 5).toString('ascii') === '%PDF-';
  const isDocx = contentType.includes('wordprocessingml');
  if (!isHtml && !isPdf && !isDocx) {
    throw new AssistedDiscoveryError('UNSUPPORTED_CONTENT_TYPE');
  }
  const maximumForType = isHtml ? maximumHtmlBytes : maximumDocumentBytes;
  if (response.body.byteLength > maximumForType) {
    throw new AssistedDiscoveryError('RESPONSE_TOO_LARGE');
  }
  return {
    originalUrl: originalUrl.toString(),
    finalUrl: finalUrl.toString(),
    bytes: response.body,
    contentType: isPdf && !contentType.includes('pdf') ? 'application/pdf' : contentType,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text || null;
}

function findJobPostings(
  value: unknown,
  postings: Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      findJobPostings(item, postings);
    }
    return postings;
  }
  const record = asRecord(value);
  if (!record) return postings;
  const typeValue = record['@type'];
  const types = Array.isArray(typeValue) ? typeValue : [typeValue];
  if (types.some((type) => typeof type === 'string' && /JobPosting/i.test(type))) {
    postings.push(record);
    return postings;
  }
  if (record['@graph']) findJobPostings(record['@graph'], postings);
  return postings;
}

function extractJobPosting($: ReturnType<typeof load>): {
  jobPosting: Record<string, unknown> | null;
  malformed: boolean;
  multiple: boolean;
} {
  let malformed = false;
  const postings: Record<string, unknown>[] = [];
  $('script[type="application/ld+json"]').each((_index, element) => {
    const source = $(element).text();
    if (!source.trim()) return;
    try {
      postings.push(...findJobPostings(JSON.parse(source) as unknown));
    } catch {
      malformed = true;
    }
  });
  return {
    jobPosting: postings.length === 1 ? postings[0] : null,
    malformed,
    multiple: postings.length > 1,
  };
}

function firstText($: ReturnType<typeof load>, selectors: string[]): string | null {
  for (const selector of selectors) {
    const value = $(selector).first().attr('content') ?? $(selector).first().text();
    const result = asText(value);
    if (result) return result;
  }
  return null;
}

function isGenericTitle(value: string | null): boolean {
  if (!value) return true;
  const title = value.trim();
  return /^(?:home|apply online)$/i.test(title) ||
    /^(?:careers?|vacancies|jobs?|opportunities)\b/i.test(title) ||
    /[-|:–]\s*(?:careers?|vacancies|jobs?|opportunities)\s*$/i.test(title);
}

function readJobLocation(value: unknown): string | null {
  const location = Array.isArray(value) ? asRecord(value[0]) : asRecord(value);
  if (!location) return asText(value);
  const address = asRecord(location.address);
  const parts = [
    asText(address?.addressLocality),
    asText(address?.addressRegion),
    asText(address?.addressCountry),
    asText(location.name),
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? [...new Set(parts)].join(', ') : null;
}

function readStructuredRequirements(posting: Record<string, unknown> | null): {
  requirements: string[];
  educationRequirements: string[];
  eligibilityRequirements: string[];
  skillsRequirements: string[];
} {
  const readList = (value: unknown) => {
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((item) => {
      const record = asRecord(item);
      const text = asText(record?.name ?? record?.description ?? item);
      return text ? text.split(/\r?\n|[•●▪]/).map((part) => part.trim()).filter(Boolean) : [];
    }).slice(0, 10).map((item) => item.slice(0, 250));
  };
  const educationRequirements = readList(posting?.educationRequirements);
  const eligibilityRequirements = readList(posting?.qualifications);
  const skillsRequirements = readList(posting?.skills);
  const requirements = [...new Set([
    ...eligibilityRequirements,
    ...readList(posting?.experienceRequirements),
    ...educationRequirements,
  ])].slice(0, 10);
  return {
    requirements,
    educationRequirements,
    eligibilityRequirements,
    skillsRequirements,
  };
}

function extractApplicationUrl($: ReturnType<typeof load>, pageUrl: string): string | null {
  let applicationUrl: string | null = null;
  $('a[href]').each((_index, element) => {
    if (applicationUrl) return;
    const anchor = $(element);
    if (!/\b(apply|application|submit application|apply online)\b/i.test(anchor.text())) {
      return;
    }
    try {
      const url = validateAssistedDiscoveryUrl(
        new URL(anchor.attr('href') ?? '', pageUrl).toString(),
      );
      applicationUrl = url.toString();
    } catch {
      return;
    }
  });
  return applicationUrl;
}

function opportunityEvidence(title: string | null, text: string, isJobPosting: boolean): boolean {
  return isJobPosting || /\b(?:bursar(?:y|ies)|scholarships?|internships?|learnerships?|graduate\s+(?:placement|programme|program)|vacanc(?:y|ies)|job\s+title|position\s+available|opportunity\s+to\s+apply)\b/i
    .test(`${title ?? ''}\n${text}`);
}

function missingFields(candidate: ParsedDiscoveryCandidate): string[] {
  const missing: string[] = [];
  if (!candidate.title) missing.push('title');
  if (!candidate.organisation) missing.push('organisation');
  if (!candidate.category) missing.push('category');
  if (!candidate.location) missing.push('location');
  if (!candidate.description) missing.push('description');
  if (candidate.requirements.length === 0) missing.push('requirements');
  if (!candidate.closingDate) missing.push('closing date');
  if (!candidate.applicationInstructions) missing.push('application instructions');
  if (!candidate.officialApplicationUrl) missing.push('official application URL');
  return missing;
}

async function resolvesOnlyToPublicIpv4(
  hostname: string,
  resolve: ResolvePublicAddresses,
): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      resolve(hostname),
      new Promise<ResolvedAddress[]>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new AssistedDiscoveryError('REQUEST_TIMEOUT')),
          maximumApplicationLookupTimeMs,
        );
      }),
    ]);
    const ipv4Addresses = addresses.filter((address) => address.family === 4);
    return ipv4Addresses.length > 0 &&
      ipv4Addresses.every((address) => isPublicIpv4Address(address.address));
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function validateExtractedApplicationUrl(
  extraction: AssistedOpportunityExtraction,
  sourceHostname: string,
  network: AssistedDiscoveryNetwork,
): Promise<AssistedOpportunityExtraction> {
  const applicationUrl = extraction.candidate.officialApplicationUrl;
  if (!applicationUrl) return extraction;
  let validatedUrl: URL | undefined;
  try {
    validatedUrl = validateAssistedDiscoveryUrl(applicationUrl);
  } catch {
    validatedUrl = undefined;
  }
  if (validatedUrl) {
    if (
      validatedUrl.hostname === sourceHostname ||
      await resolvesOnlyToPublicIpv4(
        validatedUrl.hostname,
        network.resolve ?? defaultDependencies.resolve,
      )
    ) {
      return extraction;
    }
  }
  const warning = 'The extracted application URL was invalid or did not resolve only to public addresses; it was omitted.';
  const missingFields = extraction.missingFields.includes('official application URL')
    ? extraction.missingFields
    : [...extraction.missingFields, 'official application URL'];
  return {
    candidate: {
      ...extraction.candidate,
      officialApplicationUrl: null,
      reviewNotes: `${extraction.candidate.reviewNotes} ${warning}`.slice(0, 4_000),
    },
    missingFields,
    warnings: [...extraction.warnings, warning],
  };
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const dateText = value.slice(0, 10);
  if (isValidIsoDate(dateText)) return dateText;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const iso = parsed.toISOString().slice(0, 10);
  return isValidIsoDate(iso) ? iso : null;
}

function buildAssistedExtraction(
  sourceUrl: string,
  advertUrl: string,
  documentText: string,
  html?: string,
): AssistedOpportunityExtraction {
  const warnings = ['Extraction is unverified; compare every field with the original advertisement.'];
  let titleHint: string | null = null;
  let organisation: string | null = null;
  let location: string | null = null;
  let applicationUrl: string | null = null;
  let posting: Record<string, unknown> | null = null;
  let malformedStructuredData = false;
  let context = documentText;

  if (html !== undefined) {
    const $ = load(html);
    const structured = extractJobPosting($);
    if (structured.multiple) {
      throw new AssistedDiscoveryError('INVALID_PAGE');
    }
    posting = structured.jobPosting;
    malformedStructuredData = structured.malformed;
    const jsonTitle = asText(posting?.title);
    const heading = firstText($, ['h1']);
    const metaTitle = firstText($, ['meta[property="og:title"]', 'meta[name="twitter:title"]', 'title']);
    if (!posting && [heading, metaTitle].some(
      (title) => title !== null && isGenericTitle(title),
    )) {
      throw new AssistedDiscoveryError('INVALID_PAGE');
    }
    titleHint = jsonTitle ??
      (!isGenericTitle(heading) ? heading : null) ??
      (!isGenericTitle(metaTitle) ? metaTitle : null);
    const hiringOrganization = asRecord(posting?.hiringOrganization);
    organisation = asText(hiringOrganization?.name);
    location = readJobLocation(posting?.jobLocation);
    applicationUrl = extractApplicationUrl($, advertUrl);

    $('script, style, noscript, nav, footer, header, svg').remove();
    const blocks: string[] = [];
    $('h1, h2, h3, p, li, dt, dd, td, th').each((_index, element) => {
      const text = $(element).text().replace(/\s+/g, ' ').trim();
      if (text && text.length <= 1_000) blocks.push(text);
    });
    context = blocks.join('\n').slice(0, 50_000);
    if (malformedStructuredData) {
      warnings.push('Malformed structured opportunity metadata was ignored.');
    }
    if (!posting) {
      warnings.push('No structured JobPosting record was found; extracted fields may be incomplete.');
    }
  }

  if (!opportunityEvidence(titleHint, context, posting !== null)) {
    throw new AssistedDiscoveryError('INVALID_PAGE');
  }
  const structuredFacts = [
    location ? `Location: ${location}` : null,
    dateOnly(posting?.validThrough)
      ? `Closing date: ${dateOnly(posting?.validThrough)}`
      : null,
  ].filter((value): value is string => value !== null);
  const textForParsing = [...structuredFacts, context].join('\n');
  const parsed = parseAssistedAdvertText({
    sourceUrl,
    advertUrl,
    titleHint,
    organisation,
    context: textForParsing,
    applicationUrl,
    documentText: textForParsing,
  });
  const structured = readStructuredRequirements(posting);
  const organisationTooLong = Boolean(parsed.organisation && parsed.organisation.length > 200);
  const parsedLocation = location ?? parsed.location;
  const locationTooLong = Boolean(parsedLocation && parsedLocation.length > 200);
  if (organisationTooLong) {
    warnings.push('The extracted organisation exceeded the supported field length and was omitted.');
  }
  if (locationTooLong) {
    warnings.push('The extracted location exceeded the supported field length and was omitted.');
  }
  const canonicalAdvertUrl = parsed.externalIdentifier;
  const candidate: ParsedDiscoveryCandidate = {
    ...parsed,
    externalIdentifier: canonicalAdvertUrl.length <= 500
      ? canonicalAdvertUrl
      : createHash('sha256').update(canonicalAdvertUrl).digest('hex'),
    organisation: organisationTooLong ? null : parsed.organisation,
    location: locationTooLong ? null : parsedLocation,
    openingDate: parsed.openingDate ?? dateOnly(posting?.datePosted),
    closingDate: parsed.closingDate ?? dateOnly(posting?.validThrough),
    requirements: [...new Set([...structured.requirements, ...parsed.requirements])].slice(0, 10),
    educationRequirements: [
      ...new Set([...structured.educationRequirements, ...parsed.educationRequirements]),
    ].slice(0, 10),
    eligibilityRequirements: [
      ...new Set([...structured.eligibilityRequirements, ...parsed.eligibilityRequirements]),
    ].slice(0, 10),
    skillsRequirements: [
      ...new Set([...structured.skillsRequirements, ...parsed.skillsRequirements]),
    ].slice(0, 10),
    category: parsed.category ??
      (posting ? 'Job' : null),
  };
  const missing = missingFields(candidate);
  if (missing.length > 0) {
    warnings.push(`Missing or unconfirmed: ${missing.join(', ')}.`);
  }
  const reviewNotes = [
    'Assisted URL extraction is unverified. Confirm details, the original source, and that publication of the factual metadata is appropriate before approval.',
    ...warnings,
  ].join(' ');
  return {
    candidate: { ...candidate, reviewNotes: reviewNotes.slice(0, 4_000) },
    missingFields: missing,
    warnings,
  };
}

export async function extractAssistedOpportunityFromUrl(
  inputUrl: string,
  network: AssistedDiscoveryNetwork = {},
): Promise<AssistedOpportunityExtraction> {
  const page = await fetchAssistedOpportunityPage(inputUrl, network);
  let text: string;
  let html: string | undefined;
  if (
    page.contentType.includes('text/html') ||
    page.contentType.includes('application/xhtml+xml')
  ) {
    html = Buffer.from(page.bytes).toString('utf8');
    text = html;
  } else {
    try {
      text = await extractAdvertDocumentText(page.bytes, page.contentType);
    } catch (error) {
      if (error instanceof AssistedDiscoveryError) throw error;
      throw new AssistedDiscoveryError('INVALID_PAGE');
    }
  }
  if (!text.trim()) throw new AssistedDiscoveryError('INVALID_PAGE');
  const extraction = buildAssistedExtraction(
    page.originalUrl,
    page.finalUrl,
    text,
    html,
  );
  return validateExtractedApplicationUrl(
    extraction,
    new URL(page.originalUrl).hostname,
    network,
  );
}
