import type { OnlineMatchErrorCode, OnlineMatchErrorDetails, OnlineMatchTrace } from './types';

const ONLINE_MATCH_PREFIX = '[online-match]';

export class OnlineMatchError extends Error {
  details: OnlineMatchErrorDetails;

  constructor(details: OnlineMatchErrorDetails) {
    super(details.message);
    this.name = 'OnlineMatchError';
    this.details = details;
  }
}

export function sanitizeOnlineMatchHeaders(headers: Record<string, string>) {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    sanitized[key] = key.toLowerCase() === 'authorization' ? redactAuthorizationHeader(value) : value;
  }
  return sanitized;
}

export function redactAuthorizationHeader(value: string) {
  if (!value.trim()) {
    return value;
  }
  const [scheme, token] = value.split(/\s+/, 2);
  if (!token) {
    return `${scheme} [redacted]`;
  }
  const visibleSuffix = token.slice(-4);
  return `${scheme} [redacted:${visibleSuffix}]`;
}

export function extractLookupResponseText(response: any) {
  if (typeof response?.output_text === 'string' && response.output_text.trim() !== '') {
    return response.output_text;
  }

  for (const item of response?.output ?? []) {
    if (item?.type === 'message') {
      for (const contentItem of item?.content ?? []) {
        if (typeof contentItem?.text === 'string' && contentItem.text.trim() !== '') {
          return contentItem.text;
        }
        if (typeof contentItem?.output_text?.text === 'string' && contentItem.output_text.text.trim() !== '') {
          return contentItem.output_text.text;
        }
      }
    }
  }

  return '';
}

export function extractLookupSources(response: any) {
  const urls = new Set<string>();
  for (const item of response?.output ?? []) {
    if (item?.type === 'web_search_call') {
      for (const source of item?.action?.sources ?? []) {
        if (typeof source?.url === 'string' && source.url.trim() !== '') {
          urls.add(source.url);
        }
      }
    }
    if (item?.type === 'message') {
      for (const contentItem of item?.content ?? []) {
        for (const annotation of contentItem?.annotations ?? []) {
          if (annotation?.type === 'url_citation' && typeof annotation?.url === 'string' && annotation.url.trim() !== '') {
            urls.add(annotation.url);
          }
        }
      }
    }
  }
  return Array.from(urls).slice(0, 6);
}

export function classifyOnlineMatchError(error: unknown, fallback?: Partial<OnlineMatchErrorDetails>): OnlineMatchErrorDetails {
  if (error instanceof OnlineMatchError) {
    return error.details;
  }

  const message = error instanceof Error ? error.message : String(error ?? 'Unknown online match error.');
  const stack = error instanceof Error ? error.stack : undefined;
  const status = fallback?.status;
  const endpoint = fallback?.endpoint;
  const responseBody = fallback?.responseBody;
  const normalized = message.toLowerCase();

  let code: OnlineMatchErrorCode = fallback?.code ?? 'unknown_error';
  let userMessage = fallback?.userMessage ?? 'Online match could not be completed right now. Please try again.';

  if (code === 'unknown_error') {
    if (status === 401 || status === 403 || normalized.includes('api key') || normalized.includes('unauthorized') || normalized.includes('forbidden')) {
      code = 'api_key_invalid';
      userMessage = 'API key missing or invalid';
    } else if (status === 429 || normalized.includes('rate limit')) {
      code = 'rate_limited';
      userMessage = 'Rate limit exceeded';
    } else if (status != null && status >= 500) {
      code = 'server_error';
      userMessage = 'Online match service is unavailable right now';
    } else if (normalized.includes('network request failed') || normalized.includes('network error') || normalized.includes('failed to fetch')) {
      code = 'network_error';
      userMessage = 'Network error';
    } else if (normalized.includes('invalid response') || normalized.includes('unexpected response') || normalized.includes('json')) {
      code = 'invalid_response';
      userMessage = 'Invalid response format';
    } else if (normalized.includes('no match')) {
      code = 'no_match';
      userMessage = 'No match found';
    }
  }

  return {
    code,
    userMessage,
    status,
    endpoint,
    message,
    stack,
    responseBody,
  };
}

export function createOnlineMatchError(details: OnlineMatchErrorDetails) {
  return new OnlineMatchError(details);
}

export function buildLookupApiTrace(base?: Partial<OnlineMatchTrace>): OnlineMatchTrace {
  return {
    flow: 'ocr_text_primary',
    queryText: base?.queryText ?? '',
    queryCandidates: base?.queryCandidates ?? [],
    endpoint: base?.endpoint,
    responseStatus: base?.responseStatus,
    requestHeaders: base?.requestHeaders,
    responseBody: base?.responseBody,
    parsedText: base?.parsedText,
    finalMappedFields: base?.finalMappedFields,
    imagePayload: base?.imagePayload,
  };
}

export function logOnlineMatch(step: string, payload?: Record<string, unknown>) {
  if (payload) {
    console.log(ONLINE_MATCH_PREFIX, step, JSON.stringify(payload));
    return;
  }
  console.log(ONLINE_MATCH_PREFIX, step);
}
