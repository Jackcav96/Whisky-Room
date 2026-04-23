import 'react-native-gesture-handler';
import 'react-native-reanimated';

import { StatusBar, type StatusBarStyle } from 'expo-status-bar';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as SQLite from 'expo-sqlite';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNavigationContainerRef } from '@react-navigation/native';
import { createDrawerNavigator, DrawerContentScrollView, DrawerItem } from '@react-navigation/drawer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import {
  AddBottleScreen,
  BatchCaptureScreen,
  BatchReviewScreen,
  BottleDetailScreen,
  ImportExportScreen,
  InventoryScreen,
  ManageAreasScreen,
  SettingsScreen,
  StatsScreen,
} from './screens';
import { ToastQueue } from './components/ToastQueue';
import {
  createBottleEnrichmentService,
  createEnrichmentMatch,
  mergeEnrichmentMatches,
  runSpreadsheetImportEnrichment,
} from './bottleEnrichment';
import {
  buildBottleSearchCandidates,
  buildBottleSearchSummary,
  deriveBottleReviewStatus,
  formatCanonicalBottleTitle,
  isPlaceholderBottleName,
  normalizeImportedBottleRow,
  normalizeLooseText,
  normalizeNameForComparison,
  shouldPreferIncomingGenericText,
  shouldPreferIncomingValue,
} from './bottleIdentity';
import { exportSpreadsheet, importSpreadsheetRows, mapBottlesToSpreadsheetRows } from './spreadsheet';
import { createTaskQueue } from './taskQueue';
import {
  buildLookupApiTrace,
  classifyOnlineMatchError,
  createOnlineMatchError,
  extractLookupResponseText,
  extractLookupSources,
  logOnlineMatch,
  sanitizeOnlineMatchHeaders,
} from './onlineMatch';
import type {
  BarArea,
  BatchItem,
  BottleEnrichmentMatch,
  Bottle,
  BottleAsyncState,
  BottleFieldKey,
  BottleFormState,
  BottleMatchState,
  BottleUiState,
  GroupedStat,
  InventoryMetrics,
  LookupResult,
  OnlineMatchTrace,
  OcrState,
  ProcessingStatus,
  ProcessingToast,
  RootDrawerParamList,
  SpreadsheetImportCounters,
  SpreadsheetImportIssue,
  SpreadsheetImportOptions,
  SpreadsheetRow,
  ThemeMode,
} from './types';

const Drawer = createDrawerNavigator<RootDrawerParamList>();
const database = SQLite.openDatabaseSync('whisky-catalog.db');

const regionMatchers = [
  { region: 'Speyside', aliases: ['speyside'] },
  { region: 'Highland', aliases: ['highland', 'highlands'] },
  { region: 'Lowland', aliases: ['lowland', 'lowlands'] },
  { region: 'Campbeltown', aliases: ['campbeltown'] },
  { region: 'Islay', aliases: ['islay'] },
  { region: 'Islands', aliases: ['islands', 'island'] },
  { region: 'Ireland', aliases: ['irish', 'ireland'] },
  { region: 'Japan', aliases: ['japan', 'japanese'] },
  { region: 'Taiwan', aliases: ['taiwan'] },
  { region: 'India', aliases: ['india', 'indian'] },
  { region: 'Canadian', aliases: ['canadian', 'canada'] },
  { region: 'Bourbon', aliases: ['bourbon', 'kentucky bourbon'] },
  { region: 'Tennessee', aliases: ['tennessee'] },
  { region: 'Rye', aliases: ['rye whiskey', 'rye whisky', 'straight rye'] },
  { region: 'Blended Scotch', aliases: ['blended scotch', 'blended whisky', 'blended whiskey'] },
  { region: 'Scotch', aliases: ['single malt scotch', 'scotch whisky', 'scotch whiskey'] },
];

const defaultFormState: BottleFormState = {
  id: null,
  name: '',
  distilleryName: '',
  country: '',
  region: '',
  tillPrice: '',
  wholesalePrice: '',
  imageUri: null,
  barrelInfo: '',
  abv: '',
  peated: false,
  areaStocks: [],
};

const defaultOcrState: OcrState = {
  loading: false,
  lines: [],
  suggestedName: '',
  suggestedRegion: '',
  lookupQuery: '',
};

const defaultMatchState: BottleMatchState = {
  result: null,
  userEditedFields: {
    name: false,
    distilleryName: false,
    country: false,
    region: false,
    barrelInfo: false,
    abv: false,
  },
};

const defaultUiState: BottleUiState = {
  errorMessage: '',
  successMessage: '',
};

const defaultAsyncState: BottleAsyncState = {
  isOcrLoading: false,
  isLookupLoading: false,
  isSaving: false,
  isPickingImage: false,
};

const defaultBatchDraft = {
  name: '',
  country: '',
  region: '',
  quantity: '1',
  tillPrice: '',
  wholesalePrice: '',
  barrelInfo: '',
  abv: '',
  peated: false,
  distilleryName: '',
  historySummary: '',
  tastingNotes: '',
  productionNotes: '',
  interestingFacts: '',
  lookupConfidence: '',
  sourceUrls: [] as string[],
  selectedAreaIds: [] as string[],
  processingError: '',
};

const identifyLookupSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    bottleName: { type: 'string' },
    country: { type: 'string' },
    region: { type: 'string' },
    distillery: { type: 'string' },
    barrelInfo: { type: 'string' },
    abv: { type: 'string' },
    peated: { type: 'boolean' },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
  },
  required: ['bottleName', 'country', 'region', 'distillery', 'barrelInfo', 'abv', 'peated', 'confidence'],
};

const enrichLookupSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    historySummary: { type: 'string' },
    tastingNotes: { type: 'string' },
    productionNotes: { type: 'string' },
    interestingFacts: { type: 'string' },
  },
  required: ['historySummary', 'tastingNotes', 'productionNotes', 'interestingFacts'],
};

const fullLookupSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    bottleName: { type: 'string' },
    country: { type: 'string' },
    region: { type: 'string' },
    distillery: { type: 'string' },
    barrelInfo: { type: 'string' },
    abv: { type: 'string' },
    peated: { type: 'boolean' },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    historySummary: { type: 'string' },
    tastingNotes: { type: 'string' },
    productionNotes: { type: 'string' },
    interestingFacts: { type: 'string' },
  },
  required: [
    'bottleName',
    'country',
    'region',
    'distillery',
    'barrelInfo',
    'abv',
    'peated',
    'confidence',
    'historySummary',
    'tastingNotes',
    'productionNotes',
    'interestingFacts',
  ],
};

const textLookupSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    bottleName: { type: 'string' },
    canonicalName: { type: 'string' },
    country: { type: 'string' },
    region: { type: 'string' },
    distillery: { type: 'string' },
    barrelInfo: { type: 'string' },
    abv: { type: 'string' },
    peated: { type: 'boolean' },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    historySummary: { type: 'string' },
    tastingNotes: { type: 'string' },
    productionNotes: { type: 'string' },
    interestingFacts: { type: 'string' },
    lookupUrl: { type: 'string' },
    imageCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string' },
          width: { type: ['number', 'null'] },
          height: { type: ['number', 'null'] },
          description: { type: 'string' },
          sourcePageUrl: { type: 'string' },
        },
        required: ['url', 'width', 'height', 'description', 'sourcePageUrl'],
      },
    },
  },
  required: [
    'bottleName',
    'canonicalName',
    'country',
    'region',
    'distillery',
    'barrelInfo',
    'abv',
    'peated',
    'confidence',
    'historySummary',
    'tastingNotes',
    'productionNotes',
    'interestingFacts',
    'lookupUrl',
    'imageCandidates',
  ],
};

type StageCacheKind = 'ocr' | 'details' | 'image_search';

type OcrCachePayload = {
  lines: string[];
  cleanLines: string[];
  name: string;
  region: string;
  lookupQuery: string;
  cacheKey: string;
};

type QueueMetricSnapshot = {
  import: { active: number; pending: number };
  lookup: { active: number; pending: number };
  image: { active: number; pending: number };
};

function getTimestamp() {
  return new Date().toISOString();
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | null) {
  if (!value) {
    return null;
  }
  const seconds = Number.parseFloat(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const dateMs = Date.parse(value);
  return Number.isNaN(dateMs) ? null : Math.max(0, dateMs - Date.now());
}

function formatCurrency(value: number | null) {
  if (value === null || Number.isNaN(value)) {
    return 'Not set';
  }

  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    maximumFractionDigits: 2,
  }).format(value);
}

function normalizeText(value: string) {
  return value.normalize('NFKD').replace(/[^\w\s.%'-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeBottleNameForComparison(value: string) {
  return normalizeNameForComparison(value);
}

function normalizeCacheKey(value: string) {
  return normalizeBottleNameForComparison(value).slice(0, 280);
}

function sanitizeOcrLines(lines: string[]) {
  return lines.map(normalizeText).filter((line, index, array) => line.length > 1 && array.indexOf(line) === index);
}

function inferRegionFromText(input: string) {
  const normalized = input.toLowerCase();
  for (const matcher of regionMatchers) {
    if (matcher.aliases.some((alias) => normalized.includes(alias))) {
      return matcher.region;
    }
  }
  return '';
}

function inferOcrSuggestions(lines: string[]) {
  const cleanLines = sanitizeOcrLines(lines);
  const region = cleanLines.map(inferRegionFromText).find(Boolean) ?? inferRegionFromText(cleanLines.join(' '));
  const name = cleanLines.find((line) => /[A-Za-z]/.test(line)) ?? '';
  const lookupQuery = [name, region].filter(Boolean).join(' ');
  const cacheKey = normalizeCacheKey([lookupQuery, cleanLines.join(' ')].join(' '));
  return { cleanLines, name, region, lookupQuery, cacheKey };
}

function buildOcrLookupQueryCandidates(suggestions: ReturnType<typeof inferOcrSuggestions>) {
  const ranked = [
    suggestions.lookupQuery,
    [suggestions.name, 'whisky'].filter(Boolean).join(' '),
    [suggestions.name, suggestions.region, 'whisky'].filter(Boolean).join(' '),
    ...suggestions.cleanLines.map((line) => [line, 'whisky'].filter(Boolean).join(' ')),
  ]
    .map((candidate) => normalizeLooseText(candidate))
    .filter((candidate, index, array) => candidate !== '' && array.indexOf(candidate) === index);

  return ranked.slice(0, 6);
}

function stripUrlsFromNarrative(text: string) {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bottleSourcesFromJson(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function formatUserFacingError(context: 'image' | 'lookup' | 'save', error: unknown) {
  if (context === 'image') {
    return 'Image selection failed. Please try again with a different photo.';
  }
  if (context === 'lookup') {
    const details = classifyOnlineMatchError(error);
    return details.userMessage;
  }
  return 'Bottle could not be saved. Please review the bottle details and try again.';
}

function sanitizeLookupResult(result: LookupResult): LookupResult {
  return {
    bottleName: result.bottleName.trim(),
    country: result.country.trim(),
    region: result.region.trim(),
    distillery: result.distillery.trim(),
    barrelInfo: result.barrelInfo.trim(),
    abv: result.abv.trim(),
    peated: result.peated,
    confidence: result.confidence.trim(),
    historySummary: stripUrlsFromNarrative(result.historySummary),
    tastingNotes: stripUrlsFromNarrative(result.tastingNotes),
    productionNotes: stripUrlsFromNarrative(result.productionNotes),
    interestingFacts: stripUrlsFromNarrative(result.interestingFacts),
    sourceUrls: result.sourceUrls,
  };
}

function hasNarrativeContent(result: LookupResult | null) {
  if (!result) {
    return false;
  }
  return [result.historySummary, result.tastingNotes, result.productionNotes, result.interestingFacts].some(
    (value) => value.trim() !== ''
  );
}

function mergeLookupResults(base: LookupResult | null, next: Partial<LookupResult>): LookupResult {
  const source = base ?? {
    bottleName: '',
    country: '',
    region: '',
    distillery: '',
    barrelInfo: '',
    abv: '',
    peated: false,
    confidence: 'low',
    historySummary: '',
    tastingNotes: '',
    productionNotes: '',
    interestingFacts: '',
    sourceUrls: [],
  };

  return sanitizeLookupResult({
    bottleName: next.bottleName ?? source.bottleName,
    country: next.country ?? source.country,
    region: next.region ?? source.region,
    distillery: next.distillery ?? source.distillery,
    barrelInfo: next.barrelInfo ?? source.barrelInfo,
    abv: next.abv ?? source.abv,
    peated: next.peated ?? source.peated,
    confidence: next.confidence ?? source.confidence,
    historySummary: next.historySummary ?? source.historySummary,
    tastingNotes: next.tastingNotes ?? source.tastingNotes,
    productionNotes: next.productionNotes ?? source.productionNotes,
    interestingFacts: next.interestingFacts ?? source.interestingFacts,
    sourceUrls: next.sourceUrls ?? source.sourceUrls,
  });
}

async function persistImage(uri: string) {
  const extensionMatch = uri.match(/\.(\w+)(\?.*)?$/);
  const extension = extensionMatch?.[1] ?? 'jpg';
  const directory = `${FileSystem.documentDirectory}bottles`;
  const destination = `${directory}/bottle-${Date.now()}.${extension}`;
  const directoryInfo = await FileSystem.getInfoAsync(directory);
  if (!directoryInfo.exists) {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  }
  await FileSystem.copyAsync({ from: uri, to: destination });
  return destination;
}

async function persistRemoteImageUrl(url: string) {
  const tempUri = `${FileSystem.cacheDirectory}lookup-image-${Date.now()}.jpg`;
  const download = await FileSystem.downloadAsync(url, tempUri);
  return persistImage(download.uri);
}

async function recognizeBottleText(uri: string) {
  try {
    const module = await import('expo-text-recognition');
    return await module.getTextFromFrame(uri, false);
  } catch (error: unknown) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('OCR requires a development build with the text recognition native module.');
  }
}

async function imageUriToDataUrl(uri: string) {
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  const extensionMatch = uri.match(/\.(png|webp|gif|jpeg|jpg)(\?.*)?$/i);
  const extension = extensionMatch?.[1]?.toLowerCase() ?? 'jpeg';
  const mimeType = extension === 'jpg' ? 'jpeg' : extension;
  return `data:image/${mimeType};base64,${base64}`;
}

async function callLookupModel(
  input: any[],
  apiKey: string,
  schema: any,
  schemaName: string,
  traceContext?: Partial<OnlineMatchTrace>
) {
  const endpoint = 'https://api.openai.com/v1/responses';
  if (apiKey.trim() === '') {
    throw createOnlineMatchError({
      code: 'api_key_missing',
      userMessage: 'API key missing or invalid',
      endpoint,
      message: 'Online match aborted because the API key was blank.',
    });
  }

  const requestHeaders = sanitizeOnlineMatchHeaders({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  });
  logOnlineMatch('request.start', {
    endpoint,
    schemaName,
    headers: requestHeaders,
    trace: buildLookupApiTrace(traceContext),
  });

  const body = JSON.stringify({
    model: 'gpt-5',
    reasoning: { effort: 'low' },
    tools: [
      {
        type: 'web_search',
        user_location: { type: 'approximate', country: 'AU', timezone: 'Australia/Sydney' },
      },
    ],
    include: ['web_search_call.action.sources'],
    text: {
      format: {
        type: 'json_schema',
        name: schemaName,
        strict: true,
        schema,
      },
    },
    input,
  });

  let response: Response | null = null;
  let responseBody = '';
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body,
      });
      responseBody = await response.text();
      if (response.ok || ![408, 429, 500, 502, 503, 504].includes(response.status) || attempt === maxAttempts) {
        break;
      }
      const retryDelay = parseRetryAfterMs(response.headers.get('retry-after')) ?? 800 * attempt * attempt;
      logOnlineMatch('response.retry', { endpoint, status: response.status, attempt, retryDelay });
      await delay(retryDelay);
    } catch (error: unknown) {
      if (attempt < maxAttempts) {
        const retryDelay = 800 * attempt * attempt;
        logOnlineMatch('request.retry', { endpoint, attempt, retryDelay, error: error instanceof Error ? error.message : String(error) });
        await delay(retryDelay);
        continue;
      }
      const details = classifyOnlineMatchError(error, {
        code: 'network_error',
        userMessage: 'Network error',
        endpoint,
      });
      logOnlineMatch('request.error', { endpoint, error: details.message, stack: details.stack });
      throw createOnlineMatchError(details);
    }
  }

  if (!response) {
    throw createOnlineMatchError({
      code: 'network_error',
      userMessage: 'Network error',
      endpoint,
      message: 'Lookup failed before receiving a response.',
    });
  }
  logOnlineMatch('response.received', { endpoint, status: response.status, body: responseBody });

  if (!response.ok) {
    const details = classifyOnlineMatchError(new Error(`Lookup failed: ${response.status}`), {
      status: response.status,
      endpoint,
      responseBody,
    });
    logOnlineMatch('response.error', { endpoint, status: response.status, error: details.message, body: responseBody });
    throw createOnlineMatchError(details);
  }

  let payload: any;
  try {
    payload = JSON.parse(responseBody);
  } catch (error: unknown) {
    const details = classifyOnlineMatchError(error, {
      code: 'invalid_response',
      userMessage: 'Invalid response format',
      endpoint,
      status: response.status,
      responseBody,
    });
    logOnlineMatch('response.invalid_json', { endpoint, status: response.status, error: details.message, body: responseBody });
    throw createOnlineMatchError(details);
  }

  const parsedText = extractLookupResponseText(payload);
  logOnlineMatch('response.parsed_text', { endpoint, status: response.status, parsedText });
  if (parsedText.trim() === '') {
    const details = classifyOnlineMatchError(new Error('Invalid response: empty output_text payload.'), {
      code: 'invalid_response',
      userMessage: 'Invalid response format',
      endpoint,
      status: response.status,
      responseBody,
    });
    throw createOnlineMatchError(details);
  }

  try {
    return {
      parsed: JSON.parse(parsedText),
      sources: extractLookupSources(payload),
      trace: buildLookupApiTrace({
        ...traceContext,
        endpoint,
        requestHeaders,
        responseStatus: response.status,
        responseBody,
        parsedText,
      }),
    };
  } catch (error: unknown) {
    const details = classifyOnlineMatchError(error, {
      code: 'invalid_response',
      userMessage: 'Invalid response format',
      endpoint,
      status: response.status,
      responseBody,
    });
    logOnlineMatch('response.invalid_shape', { endpoint, status: response.status, error: details.message, parsedText });
    throw createOnlineMatchError(details);
  }
}

async function lookupBottleOnline(uri: string, apiKey: string, stage: 'identify' | 'full', lookupQuery = '') {
  const imageDataUrl = await imageUriToDataUrl(uri);
  const mimeType = imageDataUrl.slice('data:'.length).split(';', 1)[0] ?? 'image/jpeg';
  logOnlineMatch('image.payload_prepared', {
    uri,
    mimeType,
    base64Length: Math.max(0, imageDataUrl.length - imageDataUrl.indexOf(',') - 1),
  });
  const prompt =
    stage === 'identify'
      ? `Identify this whisky bottle from the image. Use the OCR hint if helpful: "${lookupQuery}". Return only bottleName, country, region, distillery, barrelInfo, abv, peated, and confidence.`
      : `Identify this whisky bottle from the image. Use the OCR hint if helpful: "${lookupQuery}". Return bottleName, country, region, distillery, barrelInfo, abv, peated, confidence, historySummary, tastingNotes, productionNotes, and interestingFacts. Write substantial, hospitality-useful narrative content. History should be chronological with meaningful high-confidence dates, ownership or company lineage when relevant, and explain how the expression fits the broader brand story. Tasting notes should cover aroma, palate, texture, finish, and cautious production-to-flavour links. Production notes should cover raw materials, distillation, maturation, cask, bottling strength, filtration/colouring if known, and independent bottler details if relevant. Interesting facts should provide customer-facing selling points, category context, collector hooks, and conversation starters. Do not fabricate uncertain dates or production facts; omit or qualify uncertainty.`;
  const { parsed, sources } = await callLookupModel(
    [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: imageDataUrl, detail: 'low' },
        ],
      },
    ],
    apiKey,
    stage === 'identify' ? identifyLookupSchema : fullLookupSchema,
    stage === 'identify' ? 'whisky_bottle_identify' : 'whisky_bottle_lookup',
    {
      imagePayload: {
        uri,
        mimeType,
        base64Length: Math.max(0, imageDataUrl.length - imageDataUrl.indexOf(',') - 1),
      },
      queryText: lookupQuery,
      queryCandidates: lookupQuery ? [lookupQuery] : [],
    }
  );

  return {
    bottleName: parsed.bottleName ?? '',
    country: parsed.country ?? '',
    region: parsed.region ?? '',
    distillery: parsed.distillery ?? '',
    barrelInfo: parsed.barrelInfo ?? '',
    abv: parsed.abv ?? '',
    peated: Boolean(parsed.peated),
    confidence: parsed.confidence ?? 'low',
    historySummary: parsed.historySummary ?? '',
    tastingNotes: parsed.tastingNotes ?? '',
    productionNotes: parsed.productionNotes ?? '',
    interestingFacts: parsed.interestingFacts ?? '',
    sourceUrls: sources,
  } as LookupResult;
}

async function lookupBottleByTextOnline(queryText: string, apiKey: string, includeNarratives: boolean) {
  const prompt = includeNarratives
    ? `Identify this whisky bottle from text search terms. Ranked search candidates: "${queryText}". Search hard across official product pages, retailer listings, whisky databases, and independent bottler pages. Return the most likely market-facing canonical bottle title and detailed product metadata. Never answer with age-only fragments, generic terms, spreadsheet fragments, orphan titles like "Lot No." or "Dr.", or placeholder names like "10 years", "12 year", "Limited", or catalogue ids. Use the most specific credible title available, typically brand/distillery plus expression plus age when known. For independent bottlings, distinguish bottler from distillery in the title and production notes, and use bottler, distillery, age, vintage, cask number/type, finish, ABV, region, and country to verify the match. Return substantial narrative fields: chronological history; detailed aroma, palate, texture, finish, and cautious production-to-flavour links; production details including raw materials, distillation, maturation, cask, bottling strength, filtration/colouring if known; and customer-facing talking points. Return a primary lookupUrl and up to five bottle image candidates. Prefer clean front-of-bottle product packshots or product-page bottle images. Avoid logos, app icons, thumbnails, shelf photos, and blurry images. Do not fabricate uncertain dates or production facts; omit or qualify uncertainty.`
    : `Identify this whisky bottle from text search terms. Ranked search candidates: "${queryText}". Return the most likely market-facing canonical bottle title and product metadata. Never answer with age-only fragments, generic terms, spreadsheet fragments, or placeholder names like "10 years", "12 year", "Limited", or catalogue ids. Prefer the most specific credible title available. Return a primary lookupUrl and up to three bottle image candidates. Prefer clean front-of-bottle product packshots with plain backgrounds. Avoid logos, thumbnails, shelf photos, and blurry images.`;
  const { parsed, sources } = await callLookupModel(
    [
      {
        role: 'user',
        content: [{ type: 'input_text', text: prompt }],
      },
    ],
    apiKey,
    textLookupSchema,
    'whisky_bottle_text_lookup',
    {
      queryText,
      queryCandidates: queryText ? [queryText] : [],
    }
  );

  return createEnrichmentMatch({
    bottleName: parsed.bottleName ?? '',
    canonicalName: parsed.canonicalName ?? parsed.bottleName ?? '',
    country: parsed.country ?? '',
    region: parsed.region ?? '',
    distillery: parsed.distillery ?? '',
    barrelInfo: parsed.barrelInfo ?? '',
    abv: parsed.abv ?? '',
    peated: Boolean(parsed.peated),
    confidence: parsed.confidence ?? 'low',
    historySummary: parsed.historySummary ?? '',
    tastingNotes: parsed.tastingNotes ?? '',
    productionNotes: parsed.productionNotes ?? '',
    interestingFacts: parsed.interestingFacts ?? '',
    sourceUrls: Array.from(new Set([...(sources ?? []), parsed.lookupUrl ?? ''].filter(Boolean))),
    lookupUrl: parsed.lookupUrl ?? '',
    imageCandidates: Array.isArray(parsed.imageCandidates)
      ? parsed.imageCandidates
          .filter((candidate: any) => typeof candidate?.url === 'string' && candidate.url.trim() !== '')
          .map((candidate: any) => ({
            url: candidate.url,
            width: typeof candidate.width === 'number' ? candidate.width : null,
            height: typeof candidate.height === 'number' ? candidate.height : null,
            description: typeof candidate.description === 'string' ? candidate.description : '',
            sourcePageUrl: typeof candidate.sourcePageUrl === 'string' ? candidate.sourcePageUrl : '',
          }))
          .slice(0, 5)
      : [],
  });
}

async function enrichBottleOnline(match: LookupResult, apiKey: string) {
  const { parsed, sources } = await callLookupModel(
    [
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: `Using web sources, enrich this whisky bottle with substantial historySummary, tastingNotes, productionNotes, and interestingFacts. Bottle: ${match.bottleName}. Country: ${match.country}. Region: ${match.region}. Distillery: ${match.distillery}. Barrel: ${match.barrelInfo}. ABV: ${match.abv}. Peated: ${match.peated ? 'yes' : 'no'}. History should be chronological and include ownership/company lineage, relaunches, discontinuations, and expression context when supported. Tasting notes should cover aroma, palate, texture, finish, and cautious links to peat, still type, cask, age, grain bill, fermentation, filtration, ABV, or region where supportable. Production notes should distinguish official facts from commonly reported or inferred details, including independent bottler specifics where relevant. Interesting facts should be useful for hospitality or retail: selling points, talking points, brand hooks, collector interest, and category comparison. Do not fabricate dates or production details.`,
          },
        ],
      },
    ],
    apiKey,
    enrichLookupSchema,
    'whisky_bottle_enrichment',
    {
      queryText: [match.bottleName, match.distillery, match.region].filter(Boolean).join(' '),
      queryCandidates: [match.bottleName, match.distillery, match.region].filter(Boolean),
    }
  );

  return sanitizeLookupResult({
    ...match,
    historySummary: parsed.historySummary ?? '',
    tastingNotes: parsed.tastingNotes ?? '',
    productionNotes: parsed.productionNotes ?? '',
    interestingFacts: parsed.interestingFacts ?? '',
    sourceUrls: Array.from(new Set([...(match.sourceUrls ?? []), ...sources])),
  });
}

async function initializeDatabase() {
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS bar_areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bottles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      distillery_name TEXT NOT NULL DEFAULT '',
      barrel_info TEXT NOT NULL DEFAULT '',
      abv REAL,
      peated INTEGER NOT NULL DEFAULT 0,
      review_status TEXT NOT NULL DEFAULT 'clean',
      history_summary TEXT NOT NULL DEFAULT '',
      tasting_notes TEXT NOT NULL DEFAULT '',
      production_notes TEXT NOT NULL DEFAULT '',
      interesting_facts TEXT NOT NULL DEFAULT '',
      lookup_confidence TEXT NOT NULL DEFAULT '',
      lookup_sources_json TEXT NOT NULL DEFAULT '[]',
      stock_on_hand INTEGER NOT NULL DEFAULT 0,
      bar_area_id INTEGER,
      till_price REAL,
      wholesale_price REAL,
      image_uri TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bottle_bar_areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bottle_id INTEGER NOT NULL,
      bar_area_id INTEGER NOT NULL,
      stock_on_hand INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (bottle_id, bar_area_id)
    );
    CREATE TABLE IF NOT EXISTS batch_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      image_uri TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      quantity TEXT NOT NULL DEFAULT '1',
      processing_error TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      till_price TEXT NOT NULL DEFAULT '',
      wholesale_price TEXT NOT NULL DEFAULT '',
      barrel_info TEXT NOT NULL DEFAULT '',
      abv TEXT NOT NULL DEFAULT '',
      peated INTEGER NOT NULL DEFAULT 0,
      distillery_name TEXT NOT NULL DEFAULT '',
      history_summary TEXT NOT NULL DEFAULT '',
      tasting_notes TEXT NOT NULL DEFAULT '',
      production_notes TEXT NOT NULL DEFAULT '',
      interesting_facts TEXT NOT NULL DEFAULT '',
      lookup_confidence TEXT NOT NULL DEFAULT '',
      source_urls_json TEXT NOT NULL DEFAULT '[]',
      selected_area_ids_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS bottle_match_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cache_key TEXT NOT NULL UNIQUE,
      bottle_name TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      distillery_name TEXT NOT NULL DEFAULT '',
      barrel_info TEXT NOT NULL DEFAULT '',
      abv TEXT NOT NULL DEFAULT '',
      peated INTEGER NOT NULL DEFAULT 0,
      confidence TEXT NOT NULL DEFAULT '',
      history_summary TEXT NOT NULL DEFAULT '',
      tasting_notes TEXT NOT NULL DEFAULT '',
      production_notes TEXT NOT NULL DEFAULT '',
      interesting_facts TEXT NOT NULL DEFAULT '',
      source_urls_json TEXT NOT NULL DEFAULT '[]',
      enriched INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS enrichment_stage_cache (
      kind TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (kind, cache_key)
    );
    CREATE TABLE IF NOT EXISTS performance_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      metric TEXT NOT NULL,
      duration_ms REAL NOT NULL DEFAULT 0,
      cache_hit INTEGER NOT NULL DEFAULT 0,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  const alterStatements = [
    "ALTER TABLE bottles ADD COLUMN country TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE bottles ADD COLUMN barrel_info TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE bottles ADD COLUMN abv REAL',
    'ALTER TABLE bottles ADD COLUMN peated INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE bottles ADD COLUMN review_status TEXT NOT NULL DEFAULT 'clean'",
    "ALTER TABLE batch_items ADD COLUMN quantity TEXT NOT NULL DEFAULT '1'",
    "ALTER TABLE batch_items ADD COLUMN processing_error TEXT NOT NULL DEFAULT ''",
  ];

  for (const statement of alterStatements) {
    try {
      await database.execAsync(statement);
    } catch {
      // Column already exists.
    }
  }

  await database.execAsync(`
    INSERT INTO bottle_bar_areas (bottle_id, bar_area_id, stock_on_hand, created_at, updated_at)
    SELECT bottles.id, bottles.bar_area_id, bottles.stock_on_hand, bottles.created_at, bottles.updated_at
    FROM bottles
    WHERE bottles.bar_area_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM bottle_bar_areas WHERE bottle_bar_areas.bottle_id = bottles.id
      );
  `);
}

async function fetchBarAreas() {
  return database.getAllAsync<BarArea>(
    'SELECT id, name, sort_order FROM bar_areas ORDER BY sort_order ASC, name COLLATE NOCASE ASC'
  );
}

async function fetchBottles() {
  return database.getAllAsync<Bottle>(`
    SELECT
      bottles.id,
      bottle_bar_areas.id AS assignment_id,
      bottles.name,
      bottles.country,
      bottles.region,
      bottles.distillery_name,
      bottles.barrel_info,
      bottles.abv,
      bottles.peated,
      bottles.review_status,
      bottles.history_summary,
      bottles.tasting_notes,
      bottles.production_notes,
      bottles.interesting_facts,
      bottles.lookup_confidence,
      bottles.lookup_sources_json,
      bottle_bar_areas.stock_on_hand,
      bottle_bar_areas.bar_area_id,
      bar_areas.name AS bar_area_name,
      bottles.till_price,
      bottles.wholesale_price,
      bottles.image_uri,
      bottles.created_at,
      bottles.updated_at
    FROM bottles
    INNER JOIN bottle_bar_areas ON bottle_bar_areas.bottle_id = bottles.id
    INNER JOIN bar_areas ON bar_areas.id = bottle_bar_areas.bar_area_id
    ORDER BY bottles.name COLLATE NOCASE ASC, bar_areas.name COLLATE NOCASE ASC
  `);
}

async function fetchBatchItems() {
  const rows = await database.getAllAsync<any>(
    'SELECT * FROM batch_items WHERE status != ? ORDER BY created_at DESC',
    ['imported']
  );
  return rows.map(
    (row): BatchItem => ({
      id: row.id,
      imageUri: row.image_uri,
      createdAt: row.created_at,
      status: row.status,
      quantity: row.quantity ?? '1',
      processingError: row.processing_error ?? '',
      name: row.name,
      country: row.country,
      region: row.region,
      tillPrice: row.till_price,
      wholesalePrice: row.wholesale_price,
      barrelInfo: row.barrel_info,
      abv: row.abv,
      peated: Boolean(row.peated),
      distilleryName: row.distillery_name,
      historySummary: row.history_summary,
      tastingNotes: row.tasting_notes,
      productionNotes: row.production_notes,
      interestingFacts: row.interesting_facts,
      lookupConfidence: row.lookup_confidence,
      sourceUrls: bottleSourcesFromJson(row.source_urls_json),
      selectedAreaIds: bottleSourcesFromJson(row.selected_area_ids_json),
    })
  );
}

async function fetchSetting(key: string) {
  const row = await database.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    [key]
  );
  return row?.value ?? null;
}

async function upsertSetting(key: string, value: string) {
  await database.runAsync(
    `
      INSERT INTO app_settings (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `,
    [key, value]
  );
}

async function fetchCachedLookup(cacheKey: string) {
  if (cacheKey.trim() === '') {
    return null;
  }
  const row = await database.getFirstAsync<any>(
    'SELECT * FROM bottle_match_cache WHERE cache_key = ? LIMIT 1',
    [cacheKey]
  );
  if (!row) {
    return null;
  }
  return {
    result: sanitizeLookupResult({
      bottleName: row.bottle_name,
      country: row.country,
      region: row.region,
      distillery: row.distillery_name,
      barrelInfo: row.barrel_info,
      abv: row.abv,
      peated: Boolean(row.peated),
      confidence: row.confidence,
      historySummary: row.history_summary,
      tastingNotes: row.tasting_notes,
      productionNotes: row.production_notes,
      interestingFacts: row.interesting_facts,
      sourceUrls: bottleSourcesFromJson(row.source_urls_json),
    }),
    enriched: Boolean(row.enriched),
  };
}

async function fetchCachedEnrichment(cacheKey: string) {
  const cached = await fetchCachedLookup(cacheKey);
  if (!cached) {
    return null;
  }
  return {
    match: createEnrichmentMatch({
      ...cached.result,
      canonicalName: cached.result.bottleName,
    }),
    enriched: cached.enriched,
  };
}

async function saveLookupCache(cacheKey: string, result: LookupResult, enriched: boolean) {
  if (cacheKey.trim() === '') {
    return;
  }
  const now = getTimestamp();
  await database.runAsync(
    `
      INSERT INTO bottle_match_cache (
        cache_key, bottle_name, country, region, distillery_name, barrel_info, abv, peated,
        confidence, history_summary, tasting_notes, production_notes, interesting_facts,
        source_urls_json, enriched, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        bottle_name = excluded.bottle_name,
        country = excluded.country,
        region = excluded.region,
        distillery_name = excluded.distillery_name,
        barrel_info = excluded.barrel_info,
        abv = excluded.abv,
        peated = excluded.peated,
        confidence = excluded.confidence,
        history_summary = excluded.history_summary,
        tasting_notes = excluded.tasting_notes,
        production_notes = excluded.production_notes,
        interesting_facts = excluded.interesting_facts,
        source_urls_json = excluded.source_urls_json,
        enriched = excluded.enriched,
        updated_at = excluded.updated_at
    `,
    [
      cacheKey,
      result.bottleName,
      result.country,
      result.region,
      result.distillery,
      result.barrelInfo,
      result.abv,
      result.peated ? 1 : 0,
      result.confidence,
      result.historySummary,
      result.tastingNotes,
      result.productionNotes,
      result.interestingFacts,
      JSON.stringify(result.sourceUrls),
      enriched ? 1 : 0,
      now,
      now,
    ]
  );
}

async function saveEnrichmentCache(cacheKey: string, match: BottleEnrichmentMatch, enriched: boolean) {
  await saveLookupCache(
    cacheKey,
    {
      bottleName: match.bottleName,
      country: match.country,
      region: match.region,
      distillery: match.distillery,
      barrelInfo: match.barrelInfo,
      abv: match.abv,
      peated: match.peated,
      confidence: match.confidence,
      historySummary: match.historySummary,
      tastingNotes: match.tastingNotes,
      productionNotes: match.productionNotes,
      interestingFacts: match.interestingFacts,
      sourceUrls: match.lookupUrl ? Array.from(new Set([...match.sourceUrls, match.lookupUrl])) : match.sourceUrls,
    },
    enriched
  );
}

async function fetchStageCache<T>(kind: StageCacheKind, cacheKey: string) {
  if (cacheKey.trim() === '') {
    return null;
  }
  const row = await database.getFirstAsync<{ payload_json: string }>(
    'SELECT payload_json FROM enrichment_stage_cache WHERE kind = ? AND cache_key = ? LIMIT 1',
    [kind, cacheKey]
  );
  if (!row?.payload_json) {
    return null;
  }
  try {
    return JSON.parse(row.payload_json) as T;
  } catch {
    return null;
  }
}

async function saveStageCache(kind: StageCacheKind, cacheKey: string, payload: unknown) {
  if (cacheKey.trim() === '') {
    return;
  }
  const now = getTimestamp();
  await database.runAsync(
    `
      INSERT INTO enrichment_stage_cache (kind, cache_key, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(kind, cache_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `,
    [kind, cacheKey, JSON.stringify(payload), now, now]
  );
}

async function logPerformanceEvent(metric: string, startedAtMs: number, options?: { cacheHit?: boolean; context?: Record<string, unknown> }) {
  const durationMs = Math.max(0, Date.now() - startedAtMs);
  const context = JSON.stringify(options?.context ?? {});
  await database
    .runAsync(
      'INSERT INTO performance_events (metric, duration_ms, cache_hit, context_json, created_at) VALUES (?, ?, ?, ?, ?)',
      [metric, durationMs, options?.cacheHit ? 1 : 0, context, getTimestamp()]
    )
    .catch(() => undefined);
}

async function getImageFingerprint(uri: string) {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    const parts = [
      uri.split('/').slice(-2).join('/'),
      'size' in info ? String(info.size ?? 0) : '0',
      'modificationTime' in info ? String((info as any).modificationTime ?? 0) : '0',
    ];
    return normalizeCacheKey(parts.join('|'));
  } catch {
    return normalizeCacheKey(uri);
  }
}

function createTheme(isDark: boolean) {
  return {
    isDark,
    statusBar: (isDark ? 'light' : 'dark') as StatusBarStyle,
    bg: isDark ? '#101418' : '#f4ecdf',
    surface: isDark ? '#161d23' : '#fffaf4',
    surfaceSoft: isDark ? '#1a232a' : '#f8f1e7',
    text: isDark ? '#f2ede7' : '#2b1d17',
    textSoft: isDark ? '#b7aca3' : '#705442',
    textMuted: isDark ? '#978b82' : '#7b6457',
    border: isDark ? '#2a353f' : '#ead8c6',
    borderStrong: isDark ? '#354450' : '#dbcab8',
    accent: '#c86d35',
    accentDeep: isDark ? '#e18e54' : '#9c5227',
    accentContrast: '#fffaf6',
    chip: isDark ? '#22303a' : '#efe0cf',
    chipText: isDark ? '#d4cbc4' : '#6d4d38',
    chipActive: isDark ? '#c86d35' : '#6d3e25',
    chipActiveText: '#fff8f1',
    input: isDark ? '#11181f' : '#fffdf9',
    placeholder: isDark ? '#7f8893' : '#8a7668',
    successBg: isDark ? '#183225' : '#d3ebd8',
    successText: isDark ? '#b9f3c7' : '#1f5630',
    warnBg: isDark ? '#3b2d16' : '#f0dfb8',
    warnText: isDark ? '#f7dd9d' : '#6c4500',
    dangerBg: isDark ? '#3c1f1d' : '#f4d3c7',
    dangerText: isDark ? '#ffb9af' : '#822f1d',
  };
}

function createStyles(theme: ReturnType<typeof createTheme>) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.bg },
    loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: theme.bg },
    loadingText: { color: theme.text, fontSize: 16, fontWeight: '600' },
    screenSafeArea: { flex: 1, backgroundColor: theme.bg },
    screenContainer: { flex: 1, paddingHorizontal: 16, paddingTop: 10 },
    screenContent: { padding: 16, paddingBottom: 40 },
    headerLogoCard: { alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 14 },
    headerLogoImage: { width: 148, height: 148 },
    headerLogoSubtitle: { color: theme.textSoft, fontSize: 13, fontWeight: '700' },
    screenHeader: { marginBottom: 18, gap: 8 },
    backButton: { alignSelf: 'flex-start', backgroundColor: theme.surfaceSoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: theme.border },
    backButtonText: { color: theme.text, fontWeight: '700' },
    screenEyebrow: { color: theme.textMuted, fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
    screenTitle: { color: theme.text, fontSize: 28, fontWeight: '800', marginTop: 6 },
    inventoryTopBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
    hamburgerButton: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border },
    hamburgerButtonText: { color: theme.text, fontSize: 28, fontWeight: '800', lineHeight: 30 },
    inventorySearchInput: { flex: 1, backgroundColor: theme.input, borderRadius: 16, borderWidth: 1, borderColor: theme.borderStrong, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, color: theme.text },
    filterPanel: { backgroundColor: theme.surfaceSoft, borderRadius: 18, paddingHorizontal: 10, paddingVertical: 10, borderWidth: 1, borderColor: theme.border, marginBottom: 16, gap: 8 },
    filterRow: { gap: 8, paddingVertical: 2, alignItems: 'center' },
    filterChip: { backgroundColor: theme.chip, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
    filterChipActive: { backgroundColor: theme.chipActive },
    filterChipText: { color: theme.chipText, fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
    filterChipTextActive: { color: theme.chipActiveText },
    compactFilterPanel: { backgroundColor: theme.bg, borderRadius: 14, padding: 10, borderWidth: 1, borderColor: theme.border },
    compactFilterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
    compactFilterTitle: { color: theme.text, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8 },
    compactFilterSummary: { color: theme.textSoft, fontSize: 12, flex: 1, marginRight: 12 },
    refreshLink: { alignSelf: 'flex-start', marginTop: 2 },
    refreshLinkText: { color: theme.accentDeep, fontWeight: '700', fontSize: 12 },
    sectionTitle: { color: theme.text, fontSize: 20, fontWeight: '800', marginBottom: 12, marginTop: 14 },
    listContent: { paddingBottom: 40, gap: 8 },
    compactBottleCard: { backgroundColor: theme.surface, borderRadius: 18, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: theme.border },
    compactRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    inventoryBottleImage: { width: 88, height: 132, borderRadius: 16, alignSelf: 'stretch' },
    compactMain: { flex: 1, minWidth: 0 },
    compactBottleName: { color: theme.text, fontSize: 18, fontWeight: '800' },
    compactMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' },
    compactBottleMeta: { color: theme.textSoft, fontSize: 12, fontWeight: '600', flexShrink: 1 },
    areaBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: theme.chip },
    areaBadgeText: { color: theme.chipText, fontSize: 11, fontWeight: '700' },
    reviewBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: theme.warnBg },
    reviewBadgeText: { color: theme.warnText, fontSize: 11, fontWeight: '800' },
    stockBlock: { minWidth: 74, alignItems: 'center', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8, alignSelf: 'stretch' },
    stockBlockLabel: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8, opacity: 0.85 },
    stockBlockValue: { fontSize: 22, fontWeight: '900', lineHeight: 24, marginTop: 2 },
    stockTextHealthy: { color: theme.successText },
    stockTextLow: { color: theme.warnText },
    stockTextEmpty: { color: theme.dangerText },
    stockPillHealthy: { backgroundColor: theme.successBg },
    stockPillLow: { backgroundColor: theme.warnBg },
    stockPillEmpty: { backgroundColor: theme.dangerBg },
    stockAdjustRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
    stockAdjustButton: { backgroundColor: theme.surfaceSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 5, borderWidth: 1, borderColor: theme.border },
    stockAdjustButtonText: { color: theme.text, fontSize: 11, fontWeight: '800' },
    compactActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
    inlineButton: { paddingVertical: 6, paddingHorizontal: 2 },
    inlineButtonText: { color: theme.accentDeep, fontSize: 13, fontWeight: '800' },
    expandedBottleImage: { width: '100%', height: 220, borderRadius: 16, backgroundColor: theme.borderStrong, marginBottom: 12 },
    detailSectionCard: { gap: 8, backgroundColor: theme.surface, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: theme.border, marginBottom: 12 },
    detailSectionTitle: { color: theme.text, fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8 },
    detailSectionText: { color: theme.textSoft, fontSize: 14, lineHeight: 20 },
    lookupSources: { gap: 8 },
    lookupSourceLink: { color: theme.accentDeep, fontWeight: '700' },
    emptyState: { alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, padding: 26 },
    emptyTitle: { color: theme.text, fontSize: 18, fontWeight: '800' },
    emptySubtitle: { color: theme.textSoft, fontSize: 14, lineHeight: 20, marginTop: 8, textAlign: 'center' },
    panelCard: { backgroundColor: theme.surface, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: theme.border, marginBottom: 16, gap: 12 },
    fieldLabel: { color: theme.text, fontSize: 14, fontWeight: '800', marginBottom: 6 },
    helperText: { color: theme.textSoft, fontSize: 14, lineHeight: 20 },
    textInput: { backgroundColor: theme.input, borderRadius: 16, borderWidth: 1, borderColor: theme.borderStrong, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, color: theme.text, marginBottom: 12 },
    formImagePreview: { width: '100%', height: 220, borderRadius: 18, backgroundColor: theme.borderStrong },
    bottleImageFill: { width: '100%', height: '100%' },
    formImagePlaceholder: { width: '100%', height: 220, borderRadius: 18, backgroundColor: theme.surfaceSoft, alignItems: 'center', justifyContent: 'center' },
    formImagePlaceholderText: { color: theme.textSoft, fontWeight: '700' },
    imageActionRow: { flexDirection: Platform.select({ default: 'column', ios: 'row', android: 'row' }), gap: 10 },
    primaryButton: { backgroundColor: theme.accent, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
    primaryButtonWide: { backgroundColor: theme.accent, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    primaryButtonText: { color: theme.accentContrast, fontSize: 15, fontWeight: '700' },
    secondaryButton: { backgroundColor: theme.surfaceSoft, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border },
    secondaryButtonWide: { backgroundColor: theme.surfaceSoft, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border, marginTop: 10 },
    secondaryButtonText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    destructiveButton: { backgroundColor: theme.dangerBg, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    destructiveButtonText: { color: theme.dangerText, fontSize: 15, fontWeight: '700' },
    modalActions: { flexDirection: 'row', gap: 12, marginTop: 10, flexWrap: 'wrap' },
    priceRow: { flexDirection: 'row', gap: 12 },
    priceColumn: { flex: 1 },
    ocrBanner: { backgroundColor: theme.accent, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
    ocrBannerText: { color: theme.accentContrast, fontWeight: '700', flex: 1 },
    ocrResults: { backgroundColor: theme.surfaceSoft, borderRadius: 16, padding: 14, gap: 10 },
    lookupPanel: { backgroundColor: theme.surfaceSoft, borderRadius: 16, padding: 14, gap: 8 },
    feedbackErrorCard: { backgroundColor: theme.dangerBg, borderRadius: 16, padding: 14 },
    feedbackErrorText: { color: theme.dangerText, fontSize: 14, fontWeight: '700', lineHeight: 20 },
    feedbackSuccessCard: { backgroundColor: theme.successBg, borderRadius: 16, padding: 14 },
    feedbackSuccessText: { color: theme.successText, fontSize: 14, fontWeight: '700', lineHeight: 20 },
    feedbackWarnCard: { backgroundColor: theme.warnBg, borderRadius: 16, padding: 14 },
    feedbackWarnText: { color: theme.warnText, fontSize: 14, fontWeight: '700', lineHeight: 20 },
    ocrResultsTitle: { color: theme.text, fontWeight: '800', fontSize: 15 },
    ocrResultsText: { color: theme.textSoft, fontSize: 14, lineHeight: 20 },
    lookupHeadline: { color: theme.text, fontSize: 18, fontWeight: '800' },
    suggestionRow: { gap: 10 },
    suggestionChip: { backgroundColor: theme.surface, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: theme.border },
    suggestionLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
    suggestionValue: { color: theme.text, fontSize: 15, fontWeight: '700', marginTop: 4 },
    detailSummaryRow: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
    detailSummaryBadge: { backgroundColor: theme.surfaceSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
    detailSummaryBadgeText: { color: theme.text, fontSize: 12, fontWeight: '700' },
    metricsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
    metricCard: { flexBasis: '48%', backgroundColor: theme.surface, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: theme.border },
    metricLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
    metricValue: { color: theme.text, fontSize: 22, fontWeight: '800', marginTop: 8 },
    statRow: { backgroundColor: theme.surface, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: theme.border, marginBottom: 10 },
    statLabel: { color: theme.text, fontSize: 16, fontWeight: '800' },
    statValue: { color: theme.textSoft, fontSize: 14, marginTop: 4 },
    areaCard: { backgroundColor: theme.surface, borderRadius: 18, padding: 14, borderWidth: 1, borderColor: theme.border, marginBottom: 10 },
    areaName: { color: theme.text, fontSize: 16, fontWeight: '800' },
    areaMeta: { color: theme.textSoft, marginTop: 4 },
    stackedActions: { gap: 10 },
    drawerContent: { flex: 1, backgroundColor: theme.bg },
    drawerHeader: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 18 },
    drawerTitle: { color: theme.text, fontSize: 22, fontWeight: '800' },
    drawerSubtitle: { color: theme.textSoft, marginTop: 6 },
    areaAssignmentCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
    areaStockInput: { flex: 1, backgroundColor: theme.input, borderRadius: 14, borderWidth: 1, borderColor: theme.borderStrong, paddingHorizontal: 14, paddingVertical: 10, color: theme.text },
  });
}

function AppRoot() {
  const navigationRef = createNavigationContainerRef<RootDrawerParamList>();
  const systemScheme = useColorScheme();
  const [themeMode, setThemeMode] = useState<ThemeMode>('system');
  const isDark = themeMode === 'system' ? systemScheme === 'dark' : themeMode === 'dark';
  const theme = useMemo(() => createTheme(isDark), [isDark]);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [isReady, setIsReady] = useState(false);
  const [bottles, setBottles] = useState<Bottle[]>([]);
  const [barAreas, setBarAreas] = useState<BarArea[]>([]);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('All');
  const [selectedAreaId, setSelectedAreaId] = useState('All');
  const [stockFilter, setStockFilter] = useState<'all' | 'in' | 'out' | 'low'>('all');
  const [amountFilter, setAmountFilter] = useState<'all' | '0' | '1' | '2-5' | '6+'>('all');
  const [selectedBottleId, setSelectedBottleId] = useState<number | null>(null);
  const [formState, setFormState] = useState<BottleFormState>(defaultFormState);
  const [matchState, setMatchState] = useState<BottleMatchState>(defaultMatchState);
  const [uiState, setUiState] = useState<BottleUiState>(defaultUiState);
  const [asyncState, setAsyncState] = useState<BottleAsyncState>(defaultAsyncState);
  const [newAreaName, setNewAreaName] = useState('');
  const [ocrState, setOcrState] = useState<OcrState>(defaultOcrState);
  const [lookupApiKey, setLookupApiKey] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [stockUpdatingAssignmentId, setStockUpdatingAssignmentId] = useState<number | null>(null);
  const [processingStatuses, setProcessingStatuses] = useState<Record<string, ProcessingStatus>>({});
  const [processingToasts, setProcessingToasts] = useState<ProcessingToast[]>([]);
  const [queueMetrics, setQueueMetrics] = useState<QueueMetricSnapshot>({
    import: { active: 0, pending: 0 },
    lookup: { active: 0, pending: 0 },
    image: { active: 0, pending: 0 },
  });
  const lookupApiKeyRef = useRef('');
  const bottlesRef = useRef<Bottle[]>([]);
  const batchItemsRef = useRef<BatchItem[]>([]);
  const formStateRef = useRef<BottleFormState>(defaultFormState);
  const processingBatchIdsRef = useRef<Set<number>>(new Set());
  const activeLookupJobsRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const toastTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const importQueueRef = useRef(
    createTaskQueue({
      concurrency: 6,
      onChange: (snapshot) =>
        setQueueMetrics((current) => ({
          ...current,
          import: { active: snapshot.active, pending: snapshot.pending },
        })),
    })
  );
  const lookupQueueRef = useRef(
    createTaskQueue({
      concurrency: 3,
      onChange: (snapshot) =>
        setQueueMetrics((current) => ({
          ...current,
          lookup: { active: snapshot.active, pending: snapshot.pending },
        })),
    })
  );
  const imageQueueRef = useRef(
    createTaskQueue({
      concurrency: 2,
      onChange: (snapshot) =>
        setQueueMetrics((current) => ({
          ...current,
          image: { active: snapshot.active, pending: snapshot.pending },
        })),
    })
  );

  const selectedBottleAssignments = useMemo(
    () => bottles.filter((bottle) => bottle.id === selectedBottleId),
    [bottles, selectedBottleId]
  );
  const selectedBottle = selectedBottleAssignments[0] ?? null;
  const bottleEnrichmentService = useMemo(
    () =>
      createBottleEnrichmentService({
        fetchCachedLookup: fetchCachedEnrichment,
        saveLookupCache: saveEnrichmentCache,
        findLocalMatch: findLocalBottleTextMatch,
        lookupOnline: async (input, apiKey) => {
          if (input.mode === 'image' && input.imageUri) {
            const result = await lookupBottleOnline(input.imageUri, apiKey, input.includeNarratives ? 'full' : 'identify', input.queryText ?? '');
            return createEnrichmentMatch({
              ...result,
              canonicalName: result.bottleName,
            });
          }
          if (input.mode === 'url' && input.imageUrl) {
            return lookupBottleByTextOnline(
              input.queryCandidates && input.queryCandidates.length > 0 ? input.queryCandidates.join(' | ') : input.queryText || input.imageUrl,
              apiKey,
              input.includeNarratives
            );
          }
          return lookupBottleByTextOnline(
            input.queryCandidates && input.queryCandidates.length > 0 ? input.queryCandidates.join(' | ') : input.queryText ?? '',
            apiKey,
            input.includeNarratives
          );
        },
        enrichNarratives: async (match, apiKey) => {
          const enriched = await enrichBottleOnline(
            {
              bottleName: match.bottleName,
              country: match.country,
              region: match.region,
              distillery: match.distillery,
              barrelInfo: match.barrelInfo,
              abv: match.abv,
              peated: match.peated,
              confidence: match.confidence,
              historySummary: match.historySummary,
              tastingNotes: match.tastingNotes,
              productionNotes: match.productionNotes,
              interestingFacts: match.interestingFacts,
              sourceUrls: match.sourceUrls,
            },
            apiKey
          );
          return createEnrichmentMatch({
            ...match,
            ...enriched,
            canonicalName: match.canonicalName || enriched.bottleName,
            lookupUrl: match.lookupUrl,
            imageCandidates: match.imageCandidates,
          });
        },
        persistRemoteImage: async (url) => {
          const imageCacheKey = normalizeCacheKey(url);
          const cached = await fetchStageCache<{ uri: string }>('image_search', imageCacheKey);
          if (cached?.uri) {
            return cached.uri;
          }
          const persistedUri = await imageQueueRef.current.add(() => persistRemoteImageUrl(url));
          if (persistedUri) {
            await saveStageCache('image_search', imageCacheKey, { uri: persistedUri, url });
          }
          return persistedUri;
        },
      }),
    []
  );

  function clearBottleMessages() {
    setUiState(defaultUiState);
  }

  function resetBottleForm(successMessage = '') {
    setSelectedBottleId(null);
    setFormState(defaultFormState);
    setMatchState(defaultMatchState);
    setUiState({ errorMessage: '', successMessage: successMessage });
    setOcrState(defaultOcrState);
    setAsyncState(defaultAsyncState);
  }

  function setProcessingStatus(next: ProcessingStatus) {
    setProcessingStatuses((current) => ({ ...current, [next.key]: next }));
  }

  function clearProcessingStatus(key: string) {
    setProcessingStatuses((current) => {
      if (!current[key]) {
        return current;
      }
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function dismissToast(id: string) {
    if (toastTimeoutsRef.current[id]) {
      clearTimeout(toastTimeoutsRef.current[id]);
      delete toastTimeoutsRef.current[id];
    }
    setProcessingToasts((current) => current.filter((item) => item.id !== id));
  }

  function enqueueToast(toast: ProcessingToast) {
    setProcessingToasts((current) => {
      if (current.some((item) => item.id === toast.id)) {
        return current;
      }
      const next = [...current, toast].slice(-3);
      return next;
    });
    if (toastTimeoutsRef.current[toast.id]) {
      clearTimeout(toastTimeoutsRef.current[toast.id]);
    }
    toastTimeoutsRef.current[toast.id] = setTimeout(() => {
      dismissToast(toast.id);
    }, 4500);
  }

  function handleToastPress(toast: ProcessingToast) {
    dismissToast(toast.id);
    if (toast.bottleId && navigationRef.isReady()) {
      const assignment = bottlesRef.current.find((item) => item.id === toast.bottleId);
      if (assignment) {
        setSelectedBottleId(toast.bottleId);
        navigationRef.navigate('BottleDetail', { assignmentId: assignment.assignment_id });
        return;
      }
    }
    if (toast.batchItemId && navigationRef.isReady()) {
      navigationRef.navigate('BatchReview');
    }
  }

  async function loadData(showSpinner = false) {
    if (showSpinner) {
      setIsRefreshing(true);
    }
    try {
      const [areas, bottleRows, queuedItems] = await Promise.all([fetchBarAreas(), fetchBottles(), fetchBatchItems()]);
      setBarAreas(areas);
      setBottles(bottleRows);
      setBatchItems(queuedItems);
    } finally {
      if (showSpinner) {
        setIsRefreshing(false);
      }
    }
  }

  useEffect(() => {
    lookupApiKeyRef.current = lookupApiKey;
  }, [lookupApiKey]);

  useEffect(() => {
    bottlesRef.current = bottles;
  }, [bottles]);

  useEffect(() => {
    batchItemsRef.current = batchItems;
  }, [batchItems]);

  useEffect(() => {
    formStateRef.current = formState;
  }, [formState]);

  useEffect(() => {
    return () => {
      Object.values(toastTimeoutsRef.current).forEach((timeoutId) => clearTimeout(timeoutId));
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      await initializeDatabase();
      await loadData();
      const [savedApiKey, savedTheme] = await Promise.all([
        fetchSetting('openai_api_key'),
        fetchSetting('theme_mode'),
      ]);
      if (mounted) {
        if (savedApiKey !== null) {
          setLookupApiKey(savedApiKey);
        }
        if (savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark') {
          setThemeMode(savedTheme);
        }
        setIsReady(true);
      }
    }
    bootstrap().catch((error: unknown) => {
      Alert.alert('Setup failed', error instanceof Error ? error.message : 'Unknown startup error');
    });
    return () => {
      mounted = false;
    };
  }, []);

  const regionOptions = useMemo(() => {
    const values = bottles
      .map((bottle) => bottle.region.trim())
      .filter((value, index, array) => value !== '' && array.indexOf(value) === index)
      .sort((a, b) => a.localeCompare(b));
    return ['All', ...values];
  }, [bottles]);

  const filteredBottles = useMemo(() => {
    return bottles.filter((bottle) => {
      const query = searchQuery.trim().toLowerCase();
      const matchesQuery =
        query === '' ||
        bottle.name.toLowerCase().includes(query) ||
        bottle.country.toLowerCase().includes(query) ||
        bottle.region.toLowerCase().includes(query) ||
        bottle.bar_area_name.toLowerCase().includes(query);
      const matchesRegion = selectedRegion === 'All' || bottle.region === selectedRegion;
      const matchesArea = selectedAreaId === 'All' || String(bottle.bar_area_id) === selectedAreaId;
      const matchesStock =
        stockFilter === 'all' ||
        (stockFilter === 'in' && bottle.stock_on_hand > 0) ||
        (stockFilter === 'out' && bottle.stock_on_hand === 0) ||
        (stockFilter === 'low' && bottle.stock_on_hand <= 1);
      const matchesAmount =
        amountFilter === 'all' ||
        (amountFilter === '0' && bottle.stock_on_hand === 0) ||
        (amountFilter === '1' && bottle.stock_on_hand === 1) ||
        (amountFilter === '2-5' && bottle.stock_on_hand >= 2 && bottle.stock_on_hand <= 5) ||
        (amountFilter === '6+' && bottle.stock_on_hand >= 6);
      return matchesQuery && matchesRegion && matchesArea && matchesStock && matchesAmount;
    });
  }, [amountFilter, bottles, searchQuery, selectedAreaId, selectedRegion, stockFilter]);

  const inventoryMetrics = useMemo<InventoryMetrics>(() => {
    const uniqueBottleIds = new Set<number>();
    return bottles.reduce(
      (accumulator, bottle) => {
        uniqueBottleIds.add(bottle.id);
        accumulator.stockUnits += bottle.stock_on_hand;
        accumulator.retailValue += (bottle.till_price ?? 0) * bottle.stock_on_hand;
        accumulator.wholesaleValue += (bottle.wholesale_price ?? 0) * bottle.stock_on_hand;
        if (bottle.stock_on_hand <= 1) {
          accumulator.lowStockCount += 1;
        }
        accumulator.labels = uniqueBottleIds.size;
        return accumulator;
      },
      { labels: 0, stockUnits: 0, retailValue: 0, wholesaleValue: 0, lowStockCount: 0 }
    );
  }, [bottles]);

  const regionStats = useMemo<GroupedStat[]>(() => {
    const groups = new Map<string, GroupedStat>();
    const seen = new Set<string>();
    for (const bottle of bottlesRef.current) {
      const key = bottle.region || 'Unknown';
      const current = groups.get(key) ?? { label: key, labels: 0, stockUnits: 0 };
      const uniqueKey = `${key}:${bottle.id}`;
      if (!seen.has(uniqueKey)) {
        current.labels += 1;
        seen.add(uniqueKey);
      }
      current.stockUnits += bottle.stock_on_hand;
      groups.set(key, current);
    }
    return Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [bottles]);

  const areaStats = useMemo<GroupedStat[]>(() => {
    const groups = new Map<string, GroupedStat>();
    for (const bottle of bottlesRef.current) {
      const key = bottle.bar_area_name || 'Unknown';
      const current = groups.get(key) ?? { label: key, labels: 0, stockUnits: 0 };
      current.labels += 1;
      current.stockUnits += bottle.stock_on_hand;
      groups.set(key, current);
    }
    return Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [bottles]);

  const processingSummary = useMemo(() => {
    const activeStatuses = Object.values(processingStatuses);
    const totalActive =
      queueMetrics.import.active +
      queueMetrics.import.pending +
      queueMetrics.lookup.active +
      queueMetrics.lookup.pending +
      queueMetrics.image.active +
      queueMetrics.image.pending;
    if (totalActive === 0 && activeStatuses.length === 0) {
      return '';
    }
    return [
      queueMetrics.import.active + queueMetrics.import.pending > 0
        ? `Import ${queueMetrics.import.active} active / ${queueMetrics.import.pending} queued`
        : '',
      queueMetrics.lookup.active + queueMetrics.lookup.pending > 0
        ? `Lookup ${queueMetrics.lookup.active} active / ${queueMetrics.lookup.pending} queued`
        : '',
      queueMetrics.image.active + queueMetrics.image.pending > 0
        ? `Images ${queueMetrics.image.active} active / ${queueMetrics.image.pending} queued`
        : '',
      activeStatuses.length > 0 ? `${activeStatuses.length} bottle task${activeStatuses.length === 1 ? '' : 's'} running` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }, [processingStatuses, queueMetrics]);

  function bottleSources(bottle: Bottle) {
    return bottleSourcesFromJson(bottle.lookup_sources_json);
  }

  function buildLookupResultFromBottle(bottle: Bottle): LookupResult {
    return sanitizeLookupResult({
      bottleName: bottle.name,
      country: bottle.country,
      region: bottle.region,
      distillery: bottle.distillery_name,
      barrelInfo: bottle.barrel_info,
      abv: bottle.abv === null ? '' : String(bottle.abv),
      peated: bottle.peated,
      confidence: bottle.lookup_confidence || 'medium',
      historySummary: bottle.history_summary,
      tastingNotes: bottle.tasting_notes,
      productionNotes: bottle.production_notes,
      interestingFacts: bottle.interesting_facts,
      sourceUrls: bottleSources(bottle),
    });
  }

  function findLocalBottleMatch(ocrLines: string[], suggestedName: string, suggestedRegion: string) {
    const corpus = normalizeBottleNameForComparison([suggestedName, suggestedRegion, ...ocrLines].join(' '));
    if (corpus === '') {
      return null;
    }

    let bestMatch: Bottle | null = null;
    let bestScore = 0;

    for (const bottle of bottles) {
      const normalizedName = normalizeBottleNameForComparison(bottle.name);
      if (normalizedName === '') {
        continue;
      }
      let score = 0;
      if (corpus.includes(normalizedName)) {
        score += 5;
      }
      const nameTokens = normalizedName.split(' ').filter((token) => token.length >= 3);
      for (const token of nameTokens) {
        if (corpus.includes(token)) {
          score += 1;
        }
      }
      if (suggestedRegion !== '' && bottle.region !== '' && bottle.region.toLowerCase() === suggestedRegion.toLowerCase()) {
        score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMatch = bottle;
      }
    }

    if (!bestMatch || bestScore < 3) {
      return null;
    }

    return {
      result: mergeLookupResults(buildLookupResultFromBottle(bestMatch), {
        confidence: bestScore >= 6 ? 'high' : 'medium',
      }),
      strong: bestScore >= 6,
    };
  }

  async function findLocalBottleTextMatch(queryText: string, row?: SpreadsheetRow) {
    const rowQueries = row
      ? buildBottleSearchCandidates({
          name: row.name,
          distilleryName: row.distillery_name,
          country: row.country,
          region: row.region,
          barrelInfo: row.barrel_info,
          abv: row.abv,
          notes: [row.history_summary, row.tasting_notes, row.production_notes, row.interesting_facts],
        })
      : [];
    const corpus = normalizeBottleNameForComparison([queryText, ...rowQueries, row?.region ?? '', row?.distillery_name ?? ''].join(' '));
    if (corpus === '') {
      return null;
    }

    let bestMatch: Bottle | null = null;
    let bestScore = 0;

    for (const bottle of bottles) {
      const normalizedName = normalizeBottleNameForComparison(bottle.name);
      if (normalizedName === '') {
        continue;
      }
      let score = 0;
      if (corpus.includes(normalizedName)) {
        score += 5;
      }
      if (row?.distillery_name && bottle.distillery_name && bottle.distillery_name.toLowerCase() === row.distillery_name.toLowerCase()) {
        score += 4;
      }
      if (row?.region && bottle.region && bottle.region.toLowerCase() === row.region.toLowerCase()) {
        score += 3;
      }
      if (
        row?.country &&
        bottle.country &&
        bottle.country.toLowerCase() === row.country.toLowerCase()
      ) {
        score += 2;
      }
      if (
        row?.name &&
        !isPlaceholderBottleName(row.name) &&
        normalizeBottleNameForComparison(row.name) === normalizedName
      ) {
        score += 5;
      }
      for (const token of normalizedName.split(' ').filter((token) => token.length >= 3)) {
        if (corpus.includes(token)) {
          score += 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestMatch = bottle;
      }
    }

    if (!bestMatch || bestScore < 5) {
      return null;
    }

    const confidence: 'high' | 'medium' = bestScore >= 6 ? 'high' : 'medium';
    return {
      match: createEnrichmentMatch({
        ...buildLookupResultFromBottle(bestMatch),
        canonicalName: bestMatch.name,
      }),
      confidence,
      strong: bestScore >= 6,
    };
  }

  function hasUsableMatch(result: LookupResult | BottleEnrichmentMatch | null) {
    if (!result) {
      return false;
    }
    return (
      result.bottleName.trim() !== '' ||
      result.distillery.trim() !== '' ||
      result.region.trim() !== '' ||
      result.country.trim() !== ''
    );
  }

  async function runBottleLookupPipeline(
    imageUri: string,
    options: { includeNarratives: boolean; forceOnline?: boolean }
  ) {
    const startedAt = Date.now();
    const fingerprint = await getImageFingerprint(imageUri);
    const cachedOcr = await fetchStageCache<OcrCachePayload>('ocr', fingerprint);
    const suggestions =
      cachedOcr ??
      inferOcrSuggestions(await recognizeBottleText(imageUri).catch(() => [] as string[]));
    if (!cachedOcr) {
      await saveStageCache('ocr', fingerprint, {
        lines: suggestions.cleanLines,
        cleanLines: suggestions.cleanLines,
        name: suggestions.name,
        region: suggestions.region,
        lookupQuery: suggestions.lookupQuery,
        cacheKey: suggestions.cacheKey,
      } satisfies OcrCachePayload);
    }
    let result: LookupResult | null = null;
    const cacheKey = suggestions.cacheKey;

    const cached = await fetchCachedLookup(cacheKey);
    if (cached) {
      result = cached.result;
      if (options.includeNarratives && !cached.enriched && lookupApiKeyRef.current.trim() !== '' && result.bottleName) {
        const detailCacheKey = normalizeCacheKey(
          [result.bottleName, result.distillery, result.country, result.region, result.abv, result.barrelInfo].join(' | ')
        );
        const cachedDetails = await fetchStageCache<LookupResult>('details', detailCacheKey);
        result = cachedDetails ?? (await enrichBottleOnline(result, lookupApiKeyRef.current.trim()));
        if (!cachedDetails) {
          await saveStageCache('details', detailCacheKey, result);
        }
        await saveLookupCache(cacheKey, result, true);
      }
      logOnlineMatch('pipeline.cache_hit', { imageUri, cacheKey, bottleName: result.bottleName });
      await logPerformanceEvent('reverse_image_pipeline', startedAt, { cacheHit: true, context: { source: 'lookup_cache' } });
      return { lines: suggestions.cleanLines, suggestions, result, imageUri: null, source: 'cache' as const };
    }

    const localMatch = findLocalBottleMatch(suggestions.cleanLines, suggestions.name, suggestions.region);
    if (localMatch) {
      result = localMatch.result;
      await saveLookupCache(cacheKey, result, hasNarrativeContent(result));
      if (localMatch.strong && !options.forceOnline) {
        logOnlineMatch('pipeline.local_match', {
          imageUri,
          cacheKey,
          bottleName: result.bottleName,
          confidence: result.confidence,
        });
        return { lines: suggestions.cleanLines, suggestions, result, imageUri: null, source: 'local' as const };
      }
    }

    const apiKey = lookupApiKeyRef.current.trim();
    if (apiKey === '') {
      await logPerformanceEvent('reverse_image_pipeline', startedAt, { cacheHit: false, context: { source: result ? 'local' : 'none' } });
      return {
        lines: suggestions.cleanLines,
        suggestions,
        result,
        imageUri: null,
        source: result ? ('local' as const) : ('none' as const),
      };
    }

    const queryCandidates = buildOcrLookupQueryCandidates(suggestions);
    logOnlineMatch('pipeline.start', {
      imageUri,
      cacheKey,
      ocrLines: suggestions.cleanLines,
      queryCandidates,
    });

    let selectedMatch: BottleEnrichmentMatch | null = result
      ? createEnrichmentMatch({
          ...result,
          canonicalName: result.bottleName,
        })
      : null;
    let selectedImageUri: string | null = null;
    let source: 'online' | 'local' | 'none' = result ? 'local' : 'none';

    const textLookup = await bottleEnrichmentService.enrichBottle(
      {
        mode: 'text',
        imageUri,
        queryCandidates,
        queryText: queryCandidates[0] ?? suggestions.lookupQuery,
        includeNarratives: options.includeNarratives,
        preferImage: true,
        existingImageUri: '',
      },
      {
        apiKey,
        allowImageReplacement: true,
      }
    );
    if (textLookup.status === 'failed' && textLookup.error) {
      throw createOnlineMatchError(textLookup.error);
    }
    logOnlineMatch('pipeline.text_lookup_result', {
      status: textLookup.status,
      confidence: textLookup.confidence,
      queryText: textLookup.queryText,
      warnings: textLookup.warnings,
      match: textLookup.match
        ? {
            bottleName: textLookup.match.bottleName,
            distillery: textLookup.match.distillery,
            region: textLookup.match.region,
          }
        : null,
    });
    if (textLookup.match) {
      selectedMatch = selectedMatch ? mergeEnrichmentMatches(selectedMatch, textLookup.match) : textLookup.match;
      selectedImageUri = textLookup.imageUri ?? selectedImageUri;
      source = 'online';
    }

    const shouldUseReverseImageFallback =
      options.forceOnline === true ||
      !selectedMatch ||
      textLookup.confidence === 'low' ||
      !hasUsableMatch(selectedMatch);

    if (shouldUseReverseImageFallback) {
      const imageLookup = await bottleEnrichmentService.enrichBottle(
        {
          mode: 'image',
          imageUri,
          queryCandidates,
          queryText: queryCandidates[0] ?? suggestions.lookupQuery,
          includeNarratives: options.includeNarratives,
          preferImage: true,
          existingImageUri: '',
        },
        {
          apiKey,
          allowImageReplacement: true,
        }
      );
      if (imageLookup.status === 'failed' && imageLookup.error) {
        throw createOnlineMatchError(imageLookup.error);
      }
      logOnlineMatch('pipeline.reverse_image_fallback_result', {
        status: imageLookup.status,
        confidence: imageLookup.confidence,
        queryText: imageLookup.queryText,
        warnings: imageLookup.warnings,
        match: imageLookup.match
          ? {
              bottleName: imageLookup.match.bottleName,
              distillery: imageLookup.match.distillery,
              region: imageLookup.match.region,
            }
          : null,
      });
      if (imageLookup.match) {
        selectedMatch = selectedMatch ? mergeEnrichmentMatches(selectedMatch, imageLookup.match) : imageLookup.match;
        selectedImageUri = imageLookup.imageUri ?? selectedImageUri;
        source = 'online';
      }
    }

    result = selectedMatch
      ? sanitizeLookupResult({
          bottleName: selectedMatch.bottleName,
          country: selectedMatch.country,
          region: selectedMatch.region,
          distillery: selectedMatch.distillery,
          barrelInfo: selectedMatch.barrelInfo,
          abv: selectedMatch.abv,
          peated: selectedMatch.peated,
          confidence: selectedMatch.confidence,
          historySummary: selectedMatch.historySummary,
          tastingNotes: selectedMatch.tastingNotes,
          productionNotes: selectedMatch.productionNotes,
          interestingFacts: selectedMatch.interestingFacts,
          sourceUrls: selectedMatch.lookupUrl
            ? Array.from(new Set([...selectedMatch.sourceUrls, selectedMatch.lookupUrl]))
            : selectedMatch.sourceUrls,
        })
      : result;

    if (!hasUsableMatch(result)) {
      logOnlineMatch('pipeline.no_match', { imageUri, cacheKey, queryCandidates });
      await logPerformanceEvent('reverse_image_pipeline', startedAt, {
        cacheHit: false,
        context: { source: source === 'local' ? 'local' : 'none', queryText: queryCandidates[0] ?? '' },
      });
      return { lines: suggestions.cleanLines, suggestions, result: null, imageUri: selectedImageUri, source };
    }

    if (result === null) {
      return { lines: suggestions.cleanLines, suggestions, result: null, imageUri: selectedImageUri, source };
    }
    const finalResult: LookupResult = result;
    await saveLookupCache(cacheKey, finalResult, hasNarrativeContent(finalResult));
    logOnlineMatch('pipeline.final_result', {
      imageUri,
      cacheKey,
      mappedFields: {
        bottleName: finalResult.bottleName,
        distillery: finalResult.distillery,
        region: finalResult.region,
        imageUri: selectedImageUri,
      },
    });
    await logPerformanceEvent('reverse_image_pipeline', startedAt, {
      cacheHit: false,
      context: { source: 'online', queryText: queryCandidates[0] ?? '' },
    });
    return { lines: suggestions.cleanLines, suggestions, result: finalResult, imageUri: selectedImageUri, source };
  }

  function updateEditableBottleField(field: BottleFieldKey, value: string) {
    clearBottleMessages();
    setFormState((current) => ({
      ...current,
      [field]:
        field === 'barrelInfo'
          ? value
          : field === 'distilleryName'
            ? value
          : field === 'country'
            ? value
            : field === 'region'
              ? value
              : field === 'abv'
                ? value
                : value,
    }));
    setMatchState((current) => ({
      ...current,
      userEditedFields: { ...current.userEditedFields, [field]: true },
    }));
  }

  function setFormValue<K extends keyof BottleFormState>(field: K, value: BottleFormState[K]) {
    clearBottleMessages();
    setFormState((current) => ({ ...current, [field]: value }));
  }

  function toggleArea(areaId: string) {
    clearBottleMessages();
    setFormState((current) => {
      const exists = current.areaStocks.some((item) => item.areaId === areaId);
      return {
        ...current,
        areaStocks: exists
          ? current.areaStocks.filter((item) => item.areaId !== areaId)
          : [...current.areaStocks, { areaId, stockOnHand: '1' }],
      };
    });
  }

  function updateAreaStock(areaId: string, value: string) {
    clearBottleMessages();
    setFormState((current) => ({
      ...current,
      areaStocks: current.areaStocks.map((item) => (item.areaId === areaId ? { ...item, stockOnHand: value } : item)),
    }));
  }

  function prepareNewBottle() {
    resetBottleForm();
  }

  function startEditingBottle(id: number) {
    const assignments = bottles.filter((item) => item.id === id);
    if (assignments.length === 0) {
      return;
    }
    const bottle = assignments[0];
    setSelectedBottleId(id);
    setFormState({
      id,
      name: bottle.name,
      distilleryName: bottle.distillery_name,
      country: bottle.country,
      region: bottle.region,
      tillPrice: bottle.till_price === null ? '' : String(bottle.till_price),
      wholesalePrice: bottle.wholesale_price === null ? '' : String(bottle.wholesale_price),
      imageUri: bottle.image_uri,
      barrelInfo: bottle.barrel_info,
      abv: bottle.abv === null ? '' : String(bottle.abv),
      peated: bottle.peated,
      areaStocks: assignments.map((item) => ({ areaId: String(item.bar_area_id), stockOnHand: String(item.stock_on_hand) })),
    });
    setMatchState({
      result: {
        bottleName: bottle.name,
        country: bottle.country,
        region: bottle.region,
        distillery: bottle.distillery_name,
        barrelInfo: bottle.barrel_info,
        abv: bottle.abv === null ? '' : String(bottle.abv),
        peated: bottle.peated,
        confidence: bottle.lookup_confidence,
        historySummary: bottle.history_summary,
        tastingNotes: bottle.tasting_notes,
        productionNotes: bottle.production_notes,
        interestingFacts: bottle.interesting_facts,
        sourceUrls: bottleSources(bottle),
      },
      userEditedFields: defaultMatchState.userEditedFields,
    });
    setUiState(defaultUiState);
    setAsyncState(defaultAsyncState);
  }

  async function handlePickImage(source: 'camera' | 'library') {
    clearBottleMessages();
    setAsyncState((current) => ({ ...current, isPickingImage: true }));
    try {
      if (source === 'library') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          setUiState({ errorMessage: 'Photo library permission is needed before choosing an image.', successMessage: '' });
          return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
        const pickedUri = result.canceled ? null : result.assets?.[0]?.uri ?? null;
        if (!pickedUri) {
          return;
        }
        setFormValue('imageUri', pickedUri);
        await runOcrOnImage(pickedUri);
        return;
      }
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setUiState({ errorMessage: 'Camera permission is needed before taking a bottle photo.', successMessage: '' });
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.9, allowsEditing: true });
      const pickedUri = result.canceled ? null : result.assets?.[0]?.uri ?? null;
      if (!pickedUri) {
        return;
      }
      setFormValue('imageUri', pickedUri);
      await runOcrOnImage(pickedUri);
    } catch (error: unknown) {
      setUiState({ errorMessage: formatUserFacingError('image', error), successMessage: '' });
    } finally {
      setAsyncState((current) => ({ ...current, isPickingImage: false }));
    }
  }

  async function runOcrOnImage(uri: string) {
    setAsyncState((current) => ({ ...current, isOcrLoading: true }));
    const startedAt = Date.now();
    try {
      const fingerprint = await getImageFingerprint(uri);
      const cached = await fetchStageCache<OcrCachePayload>('ocr', fingerprint);
      const suggestions = cached
        ? {
            cleanLines: cached.cleanLines,
            name: cached.name,
            region: cached.region,
            lookupQuery: cached.lookupQuery,
            cacheKey: cached.cacheKey,
          }
        : inferOcrSuggestions(await recognizeBottleText(uri));
      if (!cached) {
        await saveStageCache('ocr', fingerprint, {
          lines: suggestions.cleanLines,
          cleanLines: suggestions.cleanLines,
          name: suggestions.name,
          region: suggestions.region,
          lookupQuery: suggestions.lookupQuery,
          cacheKey: suggestions.cacheKey,
        } satisfies OcrCachePayload);
      }
      setOcrState({
        loading: false,
        lines: suggestions.cleanLines,
        suggestedName: suggestions.name,
        suggestedRegion: suggestions.region,
        lookupQuery: suggestions.lookupQuery,
      });
      setFormState((current) => ({
        ...current,
        imageUri: uri,
        name: current.name.trim() === '' ? suggestions.name : current.name,
        region: current.region.trim() === '' ? suggestions.region : current.region,
      }));
      await logPerformanceEvent('ocr_lookup', startedAt, { cacheHit: Boolean(cached), context: { hasName: suggestions.name !== '' } });
    } catch {
      setUiState({ errorMessage: 'Could not read text from that image.', successMessage: '' });
    } finally {
      setAsyncState((current) => ({ ...current, isOcrLoading: false }));
    }
  }

  function applyOcrSuggestion(field: 'name' | 'region') {
    clearBottleMessages();
    setFormState((current) => ({
      ...current,
      name: field === 'name' ? ocrState.suggestedName : current.name,
      region: field === 'region' ? ocrState.suggestedRegion : current.region,
    }));
  }

  async function runDedupedLookupTask<T>(taskKey: string, task: () => Promise<T>) {
    const existing = activeLookupJobsRef.current.get(taskKey) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
    const queued = lookupQueueRef.current.add(task).finally(() => {
      activeLookupJobsRef.current.delete(taskKey);
    });
    activeLookupJobsRef.current.set(taskKey, queued);
    return queued;
  }

  async function handleOnlineLookup() {
    if (!formState.imageUri) {
      setUiState({ errorMessage: 'Add a bottle photo before running online match.', successMessage: '' });
      return;
    }
    if (lookupApiKey.trim() === '') {
      setUiState({ errorMessage: 'Save your API key in Settings before using online match.', successMessage: '' });
      return;
    }
    clearBottleMessages();
    const imageUri = formState.imageUri;
    const statusKey = `reverse:${imageUri}`;
    const currentBottleId = formState.id;
    setProcessingStatus({
      key: statusKey,
      label: formState.name.trim() || 'Bottle photo',
      stage: 'queued',
      source: 'reverse_image',
      startedAt: getTimestamp(),
      updatedAt: getTimestamp(),
      bottleId: currentBottleId,
    });
    setUiState({
      errorMessage: '',
      successMessage: 'Online match started in the background. You can keep editing while enrichment finishes.',
    });
    setAsyncState((current) => ({ ...current, isLookupLoading: false }));
    void runDedupedLookupTask(statusKey, async () => {
      try {
        setProcessingStatus({
          key: statusKey,
          label: formState.name.trim() || 'Bottle photo',
          stage: 'processing',
          source: 'reverse_image',
          startedAt: getTimestamp(),
          updatedAt: getTimestamp(),
          bottleId: currentBottleId,
        });
        const pipeline = await runBottleLookupPipeline(imageUri, { includeNarratives: true, forceOnline: false });
        const result = pipeline.result;
        if (!result) {
          logOnlineMatch('ui.no_match', {
            imageUri,
            queryText: pipeline.suggestions.lookupQuery,
            lines: pipeline.lines,
          });
          setUiState({ errorMessage: 'No match found', successMessage: '' });
          clearProcessingStatus(statusKey);
          return;
        }
        setOcrState({
          loading: false,
          lines: pipeline.lines,
          suggestedName: pipeline.suggestions.name,
          suggestedRegion: pipeline.suggestions.region,
          lookupQuery: pipeline.suggestions.lookupQuery,
        });
        if (formStateRef.current.imageUri === imageUri || formStateRef.current.id === currentBottleId) {
          applyEnrichmentResultToForm(
            createEnrichmentMatch({
              ...result,
              canonicalName: result.bottleName,
            }),
            pipeline.source === 'cache'
              ? 'Saved match data was reused for this bottle.'
              : pipeline.source === 'local'
                ? 'A strong local match filled the bottle details.'
                : 'Online match updated the bottle details.'
          );
          if (pipeline.imageUri) {
            setFormState((current) => ({ ...current, imageUri: pipeline.imageUri }));
          }
        }
        logOnlineMatch('ui.apply_result', {
          imageUri,
          mappedFields: {
            bottleName: result.bottleName,
            distillery: result.distillery,
            region: result.region,
            imageUri: pipeline.imageUri,
          },
        });
        enqueueToast({
          id: statusKey,
          bottleId: currentBottleId,
          title: `Processed: ${result.bottleName || pipeline.suggestions.name || 'Bottle'}`,
          message: [result.distillery || 'Distillery not set', 'online match completed'].join(' — '),
          variant: result.confidence === 'high' ? 'success' : 'partial',
        });
        clearProcessingStatus(statusKey);
      } catch (error: unknown) {
        const details = classifyOnlineMatchError(error);
        logOnlineMatch('ui.error', { message: details.message, stack: details.stack, code: details.code });
        setUiState({ errorMessage: formatUserFacingError('lookup', error), successMessage: '' });
        clearProcessingStatus(statusKey);
      } finally {
        setAsyncState((current) => ({ ...current, isLookupLoading: false }));
      }
    });
  }

  async function handleEnrichFromFields() {
    const row = buildSpreadsheetRowFromFormState();
    const queryCandidates = buildBottleSearchCandidates({
      name: row.name,
      distilleryName: row.distillery_name,
      country: row.country,
      region: row.region,
      barrelInfo: row.barrel_info,
      abv: row.abv,
      notes: [row.history_summary, row.tasting_notes, row.production_notes, row.interesting_facts],
    });

    if (queryCandidates.length === 0) {
      setUiState({
        errorMessage: 'Add a bottle name, distillery, region, barrel, or ABV before enriching from fields.',
        successMessage: '',
      });
      return;
    }

    clearBottleMessages();
    const statusKey = `fields:${normalizeCacheKey(queryCandidates.join('|'))}`;
    const currentBottleId = formState.id;
    setProcessingStatus({
      key: statusKey,
      label: formState.name.trim() || queryCandidates[0],
      stage: 'queued',
      source: 'field_enrichment',
      startedAt: getTimestamp(),
      updatedAt: getTimestamp(),
      bottleId: currentBottleId,
    });
    setUiState({
      errorMessage: '',
      successMessage: 'Field enrichment started in the background. Known fields will fill progressively as results arrive.',
    });
    setAsyncState((current) => ({ ...current, isLookupLoading: false }));
    void runDedupedLookupTask(statusKey, async () => {
      try {
        const enrichment = await bottleEnrichmentService.enrichBottle(
          {
            mode: 'text',
            row,
            queryCandidates,
            includeNarratives: true,
            preferImage: true,
            existingImageUri: formState.imageUri,
          },
          {
            apiKey: lookupApiKey.trim(),
            allowImageReplacement: false,
          }
        );

        if (!enrichment.match) {
          setUiState({
            errorMessage: 'Field-based enrichment could not find a reliable bottle match.',
            successMessage: '',
          });
          clearProcessingStatus(statusKey);
          return;
        }

        applyEnrichmentResultToForm(
          enrichment.match,
          enrichment.confidence === 'high'
            ? 'Enrichment from fields filled the bottle details.'
            : 'A partial field-based match was applied conservatively and flagged for review.'
        );
        if (enrichment.imageUri && (!formStateRef.current.imageUri || formStateRef.current.imageUri.trim() === '')) {
          setFormState((current) => ({ ...current, imageUri: enrichment.imageUri }));
        }
        enqueueToast({
          id: statusKey,
          bottleId: currentBottleId,
          title: `Processed: ${enrichment.match.bottleName || formState.name || 'Bottle'}`,
          message: [enrichment.match.distillery || 'Distillery not set', 'field enrichment completed'].join(' — '),
          variant: enrichment.confidence === 'high' ? 'success' : 'partial',
        });
        clearProcessingStatus(statusKey);
      } catch (error: unknown) {
        setUiState({ errorMessage: formatUserFacingError('lookup', error), successMessage: '' });
        clearProcessingStatus(statusKey);
      } finally {
        setAsyncState((current) => ({ ...current, isLookupLoading: false }));
      }
    });
  }

  async function handleSaveArea() {
    const trimmedName = newAreaName.trim();
    if (trimmedName === '') {
      Alert.alert('Bar area missing', 'Enter a reusable bar location such as Back Bar or Top Shelf.');
      return;
    }
    try {
      const now = getTimestamp();
      await database.runAsync(
        'INSERT INTO bar_areas (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)',
        [trimmedName, barAreas.length, now, now]
      );
      setNewAreaName('');
      await loadData();
    } catch (error: unknown) {
      Alert.alert('Bar area error', error instanceof Error ? error.message : 'The bar area could not be saved.');
    }
  }

  async function handleSaveSettings() {
    setIsSavingSettings(true);
    try {
      await Promise.all([
        upsertSetting('openai_api_key', lookupApiKey.trim()),
        upsertSetting('theme_mode', themeMode),
      ]);
      Alert.alert('Settings saved', 'Your lookup key and theme preference have been updated.');
    } catch (error: unknown) {
      Alert.alert('Settings error', error instanceof Error ? error.message : 'Settings could not be saved.');
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function syncBottleLegacyFields(bottleId: number) {
    const assignments = await database.getAllAsync<{ bar_area_id: number; stock_on_hand: number }>(
      'SELECT bar_area_id, stock_on_hand FROM bottle_bar_areas WHERE bottle_id = ? ORDER BY id ASC',
      [bottleId]
    );
    const totalStock = assignments.reduce((sum, item) => sum + item.stock_on_hand, 0);
    const primaryAreaId = assignments[0]?.bar_area_id ?? null;
    await database.runAsync('UPDATE bottles SET stock_on_hand = ?, bar_area_id = ?, updated_at = ? WHERE id = ?', [
      totalStock,
      primaryAreaId,
      getTimestamp(),
      bottleId,
    ]);
  }

  function findDuplicateBottleCandidate(name: string, currentBottleId: number | null = null) {
    const rawName = name.trim().toLowerCase();
    const normalizedName = normalizeBottleNameForComparison(name);
    return bottles.find((bottle) => {
      if (currentBottleId !== null && bottle.id === currentBottleId) {
        return false;
      }
      const bottleRawName = bottle.name.trim().toLowerCase();
      const bottleNormalizedName = normalizeBottleNameForComparison(bottle.name);
      return (
        bottleRawName === rawName ||
        (normalizedName.length >= 5 &&
          bottleNormalizedName.length >= 5 &&
          (bottleNormalizedName === normalizedName ||
            bottleNormalizedName.includes(normalizedName) ||
            normalizedName.includes(bottleNormalizedName)))
      );
    });
  }

  async function confirmDuplicateSave(duplicateBottle: Bottle) {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      Alert.alert(
        'Possible duplicate',
        `A bottle named "${duplicateBottle.name}" already exists. Save this one anyway?`,
        [
          { text: 'Cancel and edit', style: 'cancel', onPress: () => finish(false) },
          { text: 'Save anyway', onPress: () => finish(true) },
        ],
        { cancelable: true, onDismiss: () => finish(false) }
      );
    });
  }

  async function saveBottleAssignments(bottleId: number, now: string) {
    await database.runAsync('DELETE FROM bottle_bar_areas WHERE bottle_id = ?', [bottleId]);
    for (const assignment of formState.areaStocks) {
      const stockValue = Number.parseInt(assignment.stockOnHand, 10);
      if (Number.isNaN(stockValue) || stockValue < 0) {
        throw new Error('Stock on hand must be a whole number of bottles.');
      }
      await database.runAsync(
        'INSERT INTO bottle_bar_areas (bottle_id, bar_area_id, stock_on_hand, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [bottleId, Number(assignment.areaId), stockValue, now, now]
      );
    }
    await syncBottleLegacyFields(bottleId);
  }

  async function handleSaveBottle() {
    if (formState.areaStocks.length === 0) {
      Alert.alert('Bar area missing', 'Select at least one bar area before saving.');
      return false;
    }
    const trimmedName = formatCanonicalBottleTitle({
      name: formState.name.trim(),
      distilleryName: formState.distilleryName.trim(),
      country: formState.country.trim(),
      region: formState.region.trim(),
      barrelInfo: formState.barrelInfo.trim(),
      abv: formState.abv.trim(),
      notes: [matchState.result?.historySummary ?? '', matchState.result?.productionNotes ?? '', matchState.result?.interestingFacts ?? ''],
    }).trim();
    if (trimmedName === '') {
      Alert.alert('Bottle name missing', 'Enter the whisky name before saving.');
      return false;
    }
    if (formState.id === null) {
      const duplicateBottle = findDuplicateBottleCandidate(trimmedName);
      if (duplicateBottle && !(await confirmDuplicateSave(duplicateBottle))) {
        return false;
      }
    }
    const tillPrice = formState.tillPrice.trim() === '' ? null : Number.parseFloat(formState.tillPrice);
    const wholesalePrice = formState.wholesalePrice.trim() === '' ? null : Number.parseFloat(formState.wholesalePrice);
    const abv = formState.abv.trim() === '' ? null : Number.parseFloat(formState.abv);
    if ((tillPrice !== null && Number.isNaN(tillPrice)) || (wholesalePrice !== null && Number.isNaN(wholesalePrice)) || (abv !== null && Number.isNaN(abv))) {
      Alert.alert('Invalid values', 'Till price, wholesale price, and ABV must be numeric values.');
      return false;
    }
    clearBottleMessages();
    setAsyncState((current) => ({ ...current, isSaving: true }));
    try {
      const now = getTimestamp();
      let imageUri = formState.imageUri;
      if (imageUri && !imageUri.startsWith(`${FileSystem.documentDirectory}bottles/`)) {
        imageUri = await persistImage(imageUri);
      }
      const canonicalTitle = formatCanonicalBottleTitle({
        name: trimmedName,
        distilleryName: formState.distilleryName,
        country: formState.country,
        region: formState.region,
        barrelInfo: formState.barrelInfo,
        abv: formState.abv,
        notes: [
          matchState.result?.historySummary ?? selectedBottle?.history_summary ?? '',
          matchState.result?.productionNotes ?? selectedBottle?.production_notes ?? '',
          matchState.result?.interestingFacts ?? selectedBottle?.interesting_facts ?? '',
        ],
        confidence: matchState.result?.confidence ?? selectedBottle?.lookup_confidence ?? '',
        hasNarrative: Boolean(
          (matchState.result?.historySummary ?? selectedBottle?.history_summary ?? '').trim() ||
            (matchState.result?.tastingNotes ?? selectedBottle?.tasting_notes ?? '').trim() ||
            (matchState.result?.productionNotes ?? selectedBottle?.production_notes ?? '').trim() ||
            (matchState.result?.interestingFacts ?? selectedBottle?.interesting_facts ?? '').trim()
        ),
      });
      const reviewStatus = deriveBottleReviewStatus({
        name: canonicalTitle,
        distilleryName: formState.distilleryName,
        country: formState.country,
        region: formState.region,
        barrelInfo: formState.barrelInfo,
        abv: formState.abv,
        confidence: matchState.result?.confidence ?? selectedBottle?.lookup_confidence ?? '',
        hasNarrative: Boolean(
          (matchState.result?.historySummary ?? selectedBottle?.history_summary ?? '').trim() ||
            (matchState.result?.tastingNotes ?? selectedBottle?.tasting_notes ?? '').trim() ||
            (matchState.result?.productionNotes ?? selectedBottle?.production_notes ?? '').trim() ||
            (matchState.result?.interestingFacts ?? selectedBottle?.interesting_facts ?? '').trim()
        ),
      });
      const sourcesJson = JSON.stringify(matchState.result?.sourceUrls ?? (selectedBottle ? bottleSources(selectedBottle) : []));
      const bottleValues = [
        canonicalTitle,
        formState.country.trim(),
        formState.region.trim(),
        formState.distilleryName.trim() || matchState.result?.distillery || selectedBottle?.distillery_name || '',
        formState.barrelInfo.trim(),
        abv,
        formState.peated ? 1 : 0,
        reviewStatus,
        matchState.result?.historySummary ?? selectedBottle?.history_summary ?? '',
        matchState.result?.tastingNotes ?? selectedBottle?.tasting_notes ?? '',
        matchState.result?.productionNotes ?? selectedBottle?.production_notes ?? '',
        matchState.result?.interestingFacts ?? selectedBottle?.interesting_facts ?? '',
        matchState.result?.confidence ?? selectedBottle?.lookup_confidence ?? '',
        sourcesJson,
        0,
        formState.areaStocks[0] ? Number(formState.areaStocks[0].areaId) : null,
        tillPrice,
        wholesalePrice,
        imageUri,
        now,
        now,
      ];

      let bottleId = formState.id;
      if (bottleId === null) {
        const result = await database.runAsync(
          `
            INSERT INTO bottles (
              name, country, region, distillery_name, barrel_info, abv, peated, review_status,
              history_summary, tasting_notes, production_notes, interesting_facts,
              lookup_confidence, lookup_sources_json, stock_on_hand, bar_area_id,
              till_price, wholesale_price, image_uri, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          bottleValues
        );
        bottleId = Number(result.lastInsertRowId);
      } else {
        await database.runAsync(
          `
            UPDATE bottles
            SET
              name = ?, country = ?, region = ?, distillery_name = ?, barrel_info = ?, abv = ?, peated = ?, review_status = ?,
              history_summary = ?, tasting_notes = ?, production_notes = ?, interesting_facts = ?,
              lookup_confidence = ?, lookup_sources_json = ?, stock_on_hand = ?, bar_area_id = ?,
              till_price = ?, wholesale_price = ?, image_uri = ?, updated_at = ?
            WHERE id = ?
          `,
          [...bottleValues.slice(0, 19), now, bottleId]
        );
      }
      await saveBottleAssignments(Number(bottleId), now);
      await loadData();
      Alert.alert('Bottle saved', formState.id === null ? 'Bottle saved successfully.' : 'Bottle changes saved successfully.');
      resetBottleForm(formState.id === null ? 'Bottle saved successfully.' : 'Bottle changes saved successfully.');
      return true;
    } catch (error: unknown) {
      setUiState({ errorMessage: formatUserFacingError('save', error), successMessage: '' });
      return false;
    } finally {
      setAsyncState((current) => ({ ...current, isSaving: false }));
    }
  }

  async function handleDeleteBottle() {
    if (!selectedBottle) {
      return false;
    }
    try {
      await database.runAsync('DELETE FROM bottle_bar_areas WHERE bottle_id = ?', [selectedBottle.id]);
      await database.runAsync('DELETE FROM bottles WHERE id = ?', [selectedBottle.id]);
      await loadData();
      resetBottleForm();
      return true;
    } catch (error: unknown) {
      Alert.alert('Delete failed', error instanceof Error ? error.message : 'Bottle delete failed.');
      return false;
    }
  }

  async function handleAdjustBottleStock(assignmentId: number, delta: -1 | 1) {
    const bottle = bottles.find((item) => item.assignment_id === assignmentId);
    if (!bottle) {
      Alert.alert('Bottle unavailable', 'This bottle could not be loaded. Refresh Inventory and try again.');
      return;
    }
    const nextStock = Math.max(0, bottle.stock_on_hand + delta);
    if (nextStock === bottle.stock_on_hand) {
      return;
    }
    setStockUpdatingAssignmentId(assignmentId);
    try {
      await database.runAsync('UPDATE bottle_bar_areas SET stock_on_hand = ?, updated_at = ? WHERE id = ?', [
        nextStock,
        getTimestamp(),
        assignmentId,
      ]);
      await syncBottleLegacyFields(bottle.id);
      setBottles((current) =>
        current.map((item) =>
          item.assignment_id === assignmentId ? { ...item, stock_on_hand: nextStock, updated_at: getTimestamp() } : item
        )
      );
    } catch {
      Alert.alert('Stock update failed', 'Stock could not be updated right now. Please try again.');
    } finally {
      setStockUpdatingAssignmentId(null);
    }
  }

  async function ensureBarAreaId(areaName: string) {
    const trimmed = areaName.trim();
    if (trimmed === '') {
      return barAreas[0]?.id ?? null;
    }
    const existing =
      barAreas.find((area) => area.name.toLowerCase() === trimmed.toLowerCase()) ??
      (await database.getFirstAsync<{ id: number }>(
        'SELECT id FROM bar_areas WHERE lower(name) = lower(?) LIMIT 1',
        [trimmed]
      ));
    if (existing) {
      return existing.id;
    }
    const now = getTimestamp();
    const result = await database.runAsync(
      'INSERT INTO bar_areas (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)',
      [trimmed, barAreas.length, now, now]
    );
    return Number(result.lastInsertRowId);
  }

  function parseNullableNumber(value: number | string | '') {
    if (value === '' || value === null || value === undefined) {
      return null;
    }
    const parsed = Number.parseFloat(String(value));
    return Number.isNaN(parsed) ? null : parsed;
  }

  function normalizeImportedText(value: unknown) {
    return normalizeLooseText(typeof value === 'string' ? value : String(value ?? ''));
  }

  function buildSpreadsheetRowFromFormState() {
    return normalizeImportedBottleRow({
      name: formState.name,
      country: formState.country,
      region: formState.region,
      distillery_name: formState.distilleryName,
      barrel_info: formState.barrelInfo,
      abv: formState.abv,
      peated: formState.peated ? 'yes' : 'no',
      history_summary: matchState.result?.historySummary ?? selectedBottle?.history_summary ?? '',
      tasting_notes: matchState.result?.tastingNotes ?? selectedBottle?.tasting_notes ?? '',
      production_notes: matchState.result?.productionNotes ?? selectedBottle?.production_notes ?? '',
      interesting_facts: matchState.result?.interestingFacts ?? selectedBottle?.interesting_facts ?? '',
      lookup_confidence: matchState.result?.confidence ?? selectedBottle?.lookup_confidence ?? '',
      lookup_sources_json: JSON.stringify(matchState.result?.sourceUrls ?? (selectedBottle ? bottleSources(selectedBottle) : [])),
      stock_on_hand: formState.areaStocks[0]?.stockOnHand ?? '',
      bar_area_name: '',
      till_price: formState.tillPrice,
      wholesale_price: formState.wholesalePrice,
      image_uri: formState.imageUri ?? '',
    });
  }

  function applyEnrichmentResultToForm(result: BottleEnrichmentMatch, successMessage: string) {
    const editedFields = matchState.userEditedFields;
    const canonicalTitle = formatCanonicalBottleTitle({
      name: result.canonicalName || result.bottleName,
      distilleryName: result.distillery,
      country: result.country,
      region: result.region,
      barrelInfo: result.barrelInfo,
      abv: result.abv,
      notes: [result.historySummary, result.productionNotes, result.interestingFacts],
    });

    setMatchState((current) => ({
      ...current,
      result: {
        bottleName: canonicalTitle || result.bottleName,
        country: result.country,
        region: result.region,
        distillery: result.distillery,
        barrelInfo: result.barrelInfo,
        abv: result.abv,
        peated: result.peated,
        confidence: result.confidence,
        historySummary: result.historySummary,
        tastingNotes: result.tastingNotes,
        productionNotes: result.productionNotes,
        interestingFacts: result.interestingFacts,
        sourceUrls: result.sourceUrls,
      },
    }));
    setFormState((current) => ({
      ...current,
      name:
        !editedFields.name || current.name.trim() === '' || shouldPreferIncomingValue(current.name, canonicalTitle)
          ? canonicalTitle || current.name
          : current.name,
      distilleryName:
        !editedFields.distilleryName || shouldPreferIncomingGenericText(current.distilleryName, result.distillery)
          ? result.distillery || current.distilleryName
          : current.distilleryName,
      country:
        !editedFields.country || current.country.trim() === ''
          ? result.country || current.country
          : current.country,
      region:
        !editedFields.region || current.region.trim() === ''
          ? result.region || current.region
          : current.region,
      barrelInfo:
        !editedFields.barrelInfo || current.barrelInfo.trim() === '' || shouldPreferIncomingGenericText(current.barrelInfo, result.barrelInfo)
          ? result.barrelInfo || current.barrelInfo
          : current.barrelInfo,
      abv:
        !editedFields.abv || current.abv.trim() === ''
          ? result.abv.replace(/%/g, '').trim() || current.abv
          : current.abv,
      peated: result.peated || current.peated,
    }));
    setUiState({ errorMessage: '', successMessage });
  }

  function formatImportIssues(label: string, issues: SpreadsheetImportIssue[]) {
    if (issues.length === 0) {
      return '';
    }
    const lines = issues.slice(0, 5).map((issue) =>
      issue.rowNumber
        ? `Row ${issue.rowNumber} (${issue.sheetName}): ${issue.message}`
        : `${issue.sheetName}: ${issue.message}`
    );
    const suffix = issues.length > 5 ? `\n...and ${issues.length - 5} more ${label}.` : '';
    return `\n${label}: ${issues.length}\n${lines.join('\n')}${suffix}`;
  }

  async function handleImportSpreadsheet(
    options: SpreadsheetImportOptions = {
      enrichmentMode: 'import_only',
      preserveSpreadsheetName: true,
      replaceExistingImage: false,
    }
  ) {
    try {
      const startedAt = Date.now();
      const importResult = await importSpreadsheetRows();
      if (importResult.rows.length === 0) {
        return 'No rows were imported.';
      }
      const enrichmentWarnings: SpreadsheetImportIssue[] = [];
      if (options.enrichmentMode !== 'import_only' && lookupApiKeyRef.current.trim() === '') {
        enrichmentWarnings.push({
          sheetName: importResult.selectedSheetName,
          message: 'Spreadsheet enrichment was requested but no API key is saved in Settings. Base import continued without online enrichment.',
        });
      }
      const enrichmentRun = await runSpreadsheetImportEnrichment(importResult.rows, {
        options,
        selectedSheetName: importResult.selectedSheetName,
        apiKey: lookupApiKeyRef.current.trim(),
        enrichBottle: bottleEnrichmentService.enrichBottle,
        concurrency: 6,
      });
      let created = 0;
      let updated = 0;
      let skipped = importResult.skippedRows.length;
      const importCounters: SpreadsheetImportCounters = {
        created: 0,
        updated: 0,
        skipped,
        enriched: enrichmentRun.counters.enriched,
        needs_review: enrichmentRun.counters.needs_review,
        enrichment_failed: enrichmentRun.counters.enrichment_failed,
        images_attached: enrichmentRun.counters.images_attached,
      };
      const runtimeWarnings: SpreadsheetImportIssue[] = [...enrichmentWarnings, ...enrichmentRun.issues];
      const areaIdCache = new Map<string, number>();
      const knownAreas = await database.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM bar_areas');
      knownAreas.forEach((area) => areaIdCache.set(area.name.trim().toLowerCase(), area.id));
      const existingAssignments = await database.getAllAsync<{ id: number; name: string; bar_area_id: number }>(
        `
          SELECT bottles.id, bottles.name, bottle_bar_areas.bar_area_id
          FROM bottles
          INNER JOIN bottle_bar_areas ON bottle_bar_areas.bottle_id = bottles.id
        `
      );
      const existingBottleMap = new Map<string, number>();
      existingAssignments.forEach((entry) => {
        existingBottleMap.set(`${normalizeCacheKey(entry.name)}::${entry.bar_area_id}`, entry.id);
      });
      for (const [index, row] of enrichmentRun.rows.entries()) {
        const normalizedRow = normalizeImportedBottleRow(row);
        const name = normalizeImportedText(normalizedRow.name);
        const areaName = normalizeImportedText(normalizedRow.bar_area_name);
        const reviewStatus = deriveBottleReviewStatus({
          name,
          distilleryName: normalizedRow.distillery_name,
          country: normalizedRow.country,
          region: normalizedRow.region,
          barrelInfo: normalizedRow.barrel_info,
          abv: normalizedRow.abv,
          confidence: normalizedRow.lookup_confidence,
          hasNarrative: Boolean(
            normalizedRow.history_summary.trim() ||
              normalizedRow.tasting_notes.trim() ||
              normalizedRow.production_notes.trim() ||
              normalizedRow.interesting_facts.trim()
          ),
        });
        if (name === '' || areaName === '') {
          runtimeWarnings.push({
            rowNumber: index + 2,
            sheetName: importResult.selectedSheetName,
            message: `Skipped a row because ${name === '' ? 'name' : 'bar area'} was blank after normalization.`,
          });
          skipped += 1;
          importCounters.skipped += 1;
          continue;
        }
        let areaId = areaIdCache.get(areaName.toLowerCase()) ?? null;
        if (areaId === null) {
          areaId = await ensureBarAreaId(areaName);
          if (areaId !== null) {
            areaIdCache.set(areaName.toLowerCase(), areaId);
          }
        }
        if (areaId === null) {
          runtimeWarnings.push({
            rowNumber: index + 2,
            sheetName: importResult.selectedSheetName,
            message: `Skipped "${name}" because bar area "${areaName}" could not be resolved.`,
          });
          skipped += 1;
          importCounters.skipped += 1;
          continue;
        }
        const now = getTimestamp();
        let bottleId = existingBottleMap.get(`${normalizeCacheKey(name)}::${areaId}`) ?? null;
        const peated = normalizeImportedText(normalizedRow.peated).toLowerCase() === 'yes';
        if (bottleId === null) {
          const result = await database.runAsync(
            `
              INSERT INTO bottles (
                name, country, region, distillery_name, barrel_info, abv, peated, review_status,
                history_summary, tasting_notes, production_notes, interesting_facts,
                lookup_confidence, lookup_sources_json, stock_on_hand, bar_area_id,
                till_price, wholesale_price, image_uri, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `,
            [
              name,
              normalizeImportedText(normalizedRow.country),
              normalizeImportedText(normalizedRow.region),
              normalizeImportedText(normalizedRow.distillery_name),
              normalizeImportedText(normalizedRow.barrel_info),
              parseNullableNumber(normalizedRow.abv),
              peated ? 1 : 0,
              reviewStatus,
              normalizeImportedText(normalizedRow.history_summary),
              normalizeImportedText(normalizedRow.tasting_notes),
              normalizeImportedText(normalizedRow.production_notes),
              normalizeImportedText(normalizedRow.interesting_facts),
              normalizeImportedText(normalizedRow.lookup_confidence),
              normalizeImportedText(normalizedRow.lookup_sources_json || '[]'),
              Number.parseInt(String(normalizedRow.stock_on_hand || 0), 10) || 0,
              areaId,
              parseNullableNumber(normalizedRow.till_price),
              parseNullableNumber(normalizedRow.wholesale_price),
              normalizeImportedText(normalizedRow.image_uri) || null,
              now,
              now,
            ]
          );
          bottleId = Number(result.lastInsertRowId);
          existingBottleMap.set(`${normalizeCacheKey(name)}::${areaId}`, bottleId);
          created += 1;
          importCounters.created += 1;
        } else {
          await database.runAsync(
            `
              UPDATE bottles
              SET country = ?, region = ?, distillery_name = ?, barrel_info = ?, abv = ?, peated = ?, review_status = ?,
                  history_summary = ?, tasting_notes = ?, production_notes = ?, interesting_facts = ?,
                  lookup_confidence = ?, lookup_sources_json = ?, till_price = ?, wholesale_price = ?,
                  image_uri = ?, updated_at = ?
              WHERE id = ?
            `,
            [
              normalizeImportedText(normalizedRow.country),
              normalizeImportedText(normalizedRow.region),
              normalizeImportedText(normalizedRow.distillery_name),
              normalizeImportedText(normalizedRow.barrel_info),
              parseNullableNumber(normalizedRow.abv),
              peated ? 1 : 0,
              reviewStatus,
              normalizeImportedText(normalizedRow.history_summary),
              normalizeImportedText(normalizedRow.tasting_notes),
              normalizeImportedText(normalizedRow.production_notes),
              normalizeImportedText(normalizedRow.interesting_facts),
              normalizeImportedText(normalizedRow.lookup_confidence),
              normalizeImportedText(normalizedRow.lookup_sources_json || '[]'),
              parseNullableNumber(normalizedRow.till_price),
              parseNullableNumber(normalizedRow.wholesale_price),
              normalizeImportedText(normalizedRow.image_uri) || null,
              now,
              bottleId,
            ]
          );
          updated += 1;
          importCounters.updated += 1;
        }
        await database.runAsync(
          `
            INSERT INTO bottle_bar_areas (bottle_id, bar_area_id, stock_on_hand, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(bottle_id, bar_area_id) DO UPDATE SET
              stock_on_hand = excluded.stock_on_hand,
              updated_at = excluded.updated_at
          `,
          [bottleId, areaId, Number.parseInt(String(normalizedRow.stock_on_hand || 0), 10) || 0, now, now]
        );
        await syncBottleLegacyFields(Number(bottleId));
      }
      await loadData();
      await logPerformanceEvent('spreadsheet_import', startedAt, {
        cacheHit: false,
        context: {
          rows: enrichmentRun.rows.length,
          created,
          updated,
          enriched: importCounters.enriched,
          imagesAttached: importCounters.images_attached,
        },
      });
      const allWarnings = [...importResult.warnings, ...runtimeWarnings];
      return [
        `Import complete from "${importResult.selectedSheetName}" (${importResult.sourceMode === 'template' ? 'template' : 'compatible'} mode).`,
        `Created ${created}, updated ${updated}, skipped ${skipped}, enriched ${importCounters.enriched}, needs review ${importCounters.needs_review}, enrichment failed ${importCounters.enrichment_failed}, images attached ${importCounters.images_attached}.`,
        `Validation warnings ${allWarnings.length}.`,
        formatImportIssues('Warnings', allWarnings),
        formatImportIssues('Skipped rows', importResult.skippedRows),
      ]
        .filter((value) => value !== '')
        .join('\n');
    } catch (error: unknown) {
      return error instanceof Error ? error.message : 'Spreadsheet import failed.';
    }
  }

  async function handleExportSpreadsheet(format: 'csv' | 'xlsx') {
    try {
      const fileUri = await exportSpreadsheet(mapBottlesToSpreadsheetRows(bottles), format);
      return `Exported ${bottles.length} assignment rows to ${fileUri}.`;
    } catch (error: unknown) {
      return error instanceof Error ? error.message : 'Spreadsheet export failed.';
    }
  }

  async function handleCaptureBatchPhoto() {
    setAsyncState((current) => ({ ...current, isPickingImage: true }));
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Camera required', 'Camera permission is needed before taking a batch photo.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
        allowsEditing: false,
      });
      const pickedUri = result.canceled ? null : result.assets?.[0]?.uri ?? null;
      if (!pickedUri) {
        return;
      }
      const savedUri = await persistImage(pickedUri);
      const createdAt = getTimestamp();
      const insertResult = await database.runAsync(
        'INSERT INTO batch_items (image_uri, created_at, status, quantity) VALUES (?, ?, ?, ?)',
        [savedUri, createdAt, 'pending', '1']
      );
      const itemId = Number(insertResult.lastInsertRowId);
      const newItem: BatchItem = {
        ...defaultBatchDraft,
        id: itemId,
        imageUri: savedUri,
        createdAt,
        status: 'pending',
      };
      setBatchItems((current) => [newItem, ...current]);
      void processBatchItem(itemId, { includeNarratives: false });
    } finally {
      setAsyncState((current) => ({ ...current, isPickingImage: false }));
    }
  }

  async function saveBatchItem(item: BatchItem) {
    await database.runAsync(
      `
        UPDATE batch_items
        SET
          status = ?, quantity = ?, processing_error = ?, name = ?, country = ?, region = ?, till_price = ?, wholesale_price = ?,
          barrel_info = ?, abv = ?, peated = ?, distillery_name = ?, history_summary = ?,
          tasting_notes = ?, production_notes = ?, interesting_facts = ?, lookup_confidence = ?,
          source_urls_json = ?, selected_area_ids_json = ?
        WHERE id = ?
      `,
      [
        item.status,
        item.quantity,
        item.processingError,
        item.name,
        item.country,
        item.region,
        item.tillPrice,
        item.wholesalePrice,
        item.barrelInfo,
        item.abv,
        item.peated ? 1 : 0,
        item.distilleryName,
        item.historySummary,
        item.tastingNotes,
        item.productionNotes,
        item.interestingFacts,
        item.lookupConfidence,
        JSON.stringify(item.sourceUrls),
        JSON.stringify(item.selectedAreaIds),
        item.id,
      ]
    );
  }

  function updateBatchItemField(itemId: number, field: keyof BatchItem, value: string | boolean | string[]) {
    const nextItems = batchItems.map((item) => (item.id === itemId ? { ...item, [field]: value } as BatchItem : item));
    setBatchItems(nextItems);
    const updatedItem = nextItems.find((item) => item.id === itemId);
    if (updatedItem) {
      void saveBatchItem(updatedItem);
    }
  }

  function toggleBatchArea(itemId: number, areaId: string) {
    const item = batchItems.find((entry) => entry.id === itemId);
    if (!item) {
      return;
    }
    const nextAreaIds = item.selectedAreaIds.includes(areaId)
      ? item.selectedAreaIds.filter((value) => value !== areaId)
      : [...item.selectedAreaIds, areaId];
    updateBatchItemField(itemId, 'selectedAreaIds', nextAreaIds);
  }

  function setBatchItemStatus(itemId: number, status: BatchItem['status']) {
    updateBatchItemField(itemId, 'status', status);
  }

  async function deleteBatchItem(itemId: number) {
    await database.runAsync('DELETE FROM batch_items WHERE id = ?', [itemId]);
    setBatchItems((current) => current.filter((item) => item.id !== itemId));
  }

  async function processBatchItem(itemId: number, options: { includeNarratives: boolean; forceOnline?: boolean }) {
    if (processingBatchIdsRef.current.has(itemId)) {
      return;
    }
    processingBatchIdsRef.current.add(itemId);
    const statusKey = `batch:${itemId}`;
    setProcessingStatus({
      key: statusKey,
      label: `Batch item ${itemId}`,
      stage: 'queued',
      source: 'batch',
      startedAt: getTimestamp(),
      updatedAt: getTimestamp(),
      batchItemId: itemId,
    });
    void runDedupedLookupTask(statusKey, async () => {
      try {
        const item =
          batchItemsRef.current.find((entry) => entry.id === itemId) ??
          (await fetchBatchItems()).find((entry) => entry.id === itemId);
        if (!item) {
          clearProcessingStatus(statusKey);
          return;
        }
        const processingItem: BatchItem = { ...item, status: 'processing', processingError: '' };
        await saveBatchItem(processingItem);
        setBatchItems((current) => current.map((entry) => (entry.id === itemId ? processingItem : entry)));
        setProcessingStatus({
          key: statusKey,
          label: item.name || `Batch item ${itemId}`,
          stage: 'processing',
          source: 'batch',
          startedAt: getTimestamp(),
          updatedAt: getTimestamp(),
          batchItemId: itemId,
        });

        const pipeline = await runBottleLookupPipeline(item.imageUri, options);
        const result = pipeline.result;
        const nextStatus: BatchItem['status'] = result ? 'ready' : 'failed';
        const updatedItem: BatchItem = {
          ...item,
          status: nextStatus,
          processingError: result ? '' : 'No match found',
          name: result?.bottleName || pipeline.suggestions.name || item.name,
          country: result?.country || item.country,
          region: result?.region || pipeline.suggestions.region || item.region,
          barrelInfo: result?.barrelInfo || item.barrelInfo,
          abv: result?.abv || item.abv,
          peated: result?.peated ?? item.peated,
          distilleryName: result?.distillery || item.distilleryName,
          historySummary: result?.historySummary || item.historySummary,
          tastingNotes: result?.tastingNotes || item.tastingNotes,
          productionNotes: result?.productionNotes || item.productionNotes,
          interestingFacts: result?.interestingFacts || item.interestingFacts,
          lookupConfidence: result?.confidence || item.lookupConfidence,
          sourceUrls: result?.sourceUrls || item.sourceUrls,
        };
        await saveBatchItem(updatedItem);
        setBatchItems((current) => current.map((entry) => (entry.id === itemId ? updatedItem : entry)));
        if (result) {
          enqueueToast({
            id: statusKey,
            batchItemId: itemId,
            title: `Processed: ${updatedItem.name || 'Bottle'}`,
            message: [updatedItem.distilleryName || 'Distillery not set', 'ready for review'].join(' — '),
            variant: updatedItem.lookupConfidence === 'high' ? 'success' : 'partial',
          });
        }
        clearProcessingStatus(statusKey);
      } catch (error: unknown) {
        const details = classifyOnlineMatchError(error);
        logOnlineMatch('batch.error', { itemId, code: details.code, message: details.message, stack: details.stack });
        const item =
          batchItemsRef.current.find((entry) => entry.id === itemId) ??
          (await fetchBatchItems()).find((entry) => entry.id === itemId);
        if (item) {
          const failedItem: BatchItem = {
            ...item,
            status: 'failed',
            processingError: formatUserFacingError('lookup', error),
          };
          await saveBatchItem(failedItem);
          setBatchItems((current) => current.map((entry) => (entry.id === itemId ? failedItem : entry)));
        }
        clearProcessingStatus(statusKey);
      } finally {
        processingBatchIdsRef.current.delete(itemId);
      }
    });
  }

  async function handleRunBatchLookup(itemId: number) {
    const item = batchItems.find((entry) => entry.id === itemId);
    if (!item) {
      return;
    }
    if (lookupApiKeyRef.current.trim() === '' && item.name.trim() === '' && item.region.trim() === '') {
      Alert.alert('API key needed', 'Save your API key in Settings to run online batch matching.');
      return;
    }
    void processBatchItem(itemId, { includeNarratives: true, forceOnline: true });
  }

  async function handleImportReviewedBatch() {
    const reviewedItems = batchItems.filter((item) => item.status === 'reviewed');
    if (reviewedItems.length === 0) {
      Alert.alert('Nothing to import', 'Approve at least one batch item before importing.');
      return;
    }
    for (const item of reviewedItems) {
      const now = getTimestamp();
      const canonicalTitle = formatCanonicalBottleTitle({
        name: item.name,
        distilleryName: item.distilleryName,
        country: item.country,
        region: item.region,
        barrelInfo: item.barrelInfo,
        abv: item.abv,
        notes: [item.historySummary, item.tastingNotes, item.productionNotes, item.interestingFacts],
        confidence: item.lookupConfidence,
        hasNarrative: Boolean(
          item.historySummary.trim() ||
            item.tastingNotes.trim() ||
            item.productionNotes.trim() ||
            item.interestingFacts.trim()
        ),
      });
      const reviewStatus = deriveBottleReviewStatus({
        name: canonicalTitle,
        distilleryName: item.distilleryName,
        country: item.country,
        region: item.region,
        barrelInfo: item.barrelInfo,
        abv: item.abv,
        confidence: item.lookupConfidence,
        hasNarrative: Boolean(
          item.historySummary.trim() ||
            item.tastingNotes.trim() ||
            item.productionNotes.trim() ||
            item.interestingFacts.trim()
        ),
      });
      const result = await database.runAsync(
        `
          INSERT INTO bottles (
            name, country, region, distillery_name, barrel_info, abv, peated, review_status,
            history_summary, tasting_notes, production_notes, interesting_facts,
            lookup_confidence, lookup_sources_json, stock_on_hand, bar_area_id,
            till_price, wholesale_price, image_uri, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          canonicalTitle,
          item.country,
          item.region,
          item.distilleryName,
          item.barrelInfo,
          item.abv.trim() === '' ? null : Number.parseFloat(item.abv),
          item.peated ? 1 : 0,
          reviewStatus,
          item.historySummary,
          item.tastingNotes,
          item.productionNotes,
          item.interestingFacts,
          item.lookupConfidence,
          JSON.stringify(item.sourceUrls),
          0,
          item.selectedAreaIds[0] ? Number(item.selectedAreaIds[0]) : null,
          item.tillPrice.trim() === '' ? null : Number.parseFloat(item.tillPrice),
          item.wholesalePrice.trim() === '' ? null : Number.parseFloat(item.wholesalePrice),
          item.imageUri,
          now,
          now,
        ]
      );
      const bottleId = Number(result.lastInsertRowId);
      const selectedAreaIds = item.selectedAreaIds.length > 0 ? item.selectedAreaIds : (barAreas[0] ? [String(barAreas[0].id)] : []);
      const quantity = Math.max(0, Number.parseInt(item.quantity || '1', 10) || 0);
      for (const areaId of selectedAreaIds) {
        await database.runAsync(
          'INSERT INTO bottle_bar_areas (bottle_id, bar_area_id, stock_on_hand, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          [bottleId, Number(areaId), quantity, now, now]
        );
      }
      await syncBottleLegacyFields(bottleId);
      await database.runAsync('UPDATE batch_items SET status = ? WHERE id = ?', ['imported', item.id]);
    }
    await loadData();
    Alert.alert('Batch import complete', `Imported ${reviewedItems.length} approved batch item${reviewedItems.length === 1 ? '' : 's'}.`);
  }

  function DrawerMenu(props: any) {
    return (
      <DrawerContentScrollView {...props} contentContainerStyle={styles.drawerContent}>
        <View style={styles.drawerHeader}>
          <Text style={styles.drawerTitle}>Whisky Room</Text>
          <Text style={styles.drawerSubtitle}>Bar inventory navigation</Text>
        </View>
        <DrawerItem label="Inventory" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('Inventory')} />
        <DrawerItem label="Add new bottle" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => { prepareNewBottle(); props.navigation.navigate('AddBottle'); }} />
        <DrawerItem label="Batch Capture" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('BatchCapture')} />
        <DrawerItem label="Batch Review" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('BatchReview')} />
        <DrawerItem label="Manage bar areas" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('ManageAreas')} />
        <DrawerItem label="Settings" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('Settings')} />
        <DrawerItem label="Import / Export spreadsheet" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('ImportExport')} />
        <DrawerItem label="Stats" labelStyle={{ color: theme.text, fontWeight: '700' }} onPress={() => props.navigation.navigate('Stats')} />
      </DrawerContentScrollView>
    );
  }

  if (!isReady) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={theme.accent} />
        <Text style={styles.loadingText}>Preparing Whisky Room...</Text>
        <StatusBar style={theme.statusBar} />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <NavigationContainer ref={navigationRef}>
          <StatusBar style={theme.statusBar} />
          <Drawer.Navigator
            initialRouteName="Inventory"
            drawerContent={(props) => <DrawerMenu {...props} />}
            screenOptions={{
              headerShown: false,
              drawerType: 'slide',
              drawerPosition: 'left',
              sceneStyle: { backgroundColor: theme.bg },
              drawerStyle: { backgroundColor: theme.bg, width: 300 },
            }}
          >
            <Drawer.Screen name="Inventory">
              {(navProps) => (
                <InventoryScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  bottles={filteredBottles}
                  totalBottleCount={bottles.length}
                  barAreas={barAreas}
                  regionOptions={regionOptions}
                  searchQuery={searchQuery}
                  setSearchQuery={setSearchQuery}
                  selectedRegion={selectedRegion}
                  setSelectedRegion={setSelectedRegion}
                  selectedAreaId={selectedAreaId}
                  setSelectedAreaId={setSelectedAreaId}
                  stockFilter={stockFilter}
                  setStockFilter={setStockFilter}
                  amountFilter={amountFilter}
                  setAmountFilter={setAmountFilter}
                  onViewBottle={(assignmentId) => navProps.navigation.navigate('BottleDetail', { assignmentId })}
                  onEditBottle={startEditingBottle}
                  onAdjustBottleStock={handleAdjustBottleStock}
                  onRefresh={() => void loadData(true)}
                  isRefreshing={isRefreshing}
                  stockUpdatingAssignmentId={stockUpdatingAssignmentId}
                  processingSummary={processingSummary}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="AddBottle">
              {(navProps) => (
                <AddBottleScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  formState={formState}
                  barAreas={barAreas}
                  ocrState={ocrState}
                  matchState={matchState}
                  uiState={uiState}
                  asyncState={asyncState}
                  lookupApiKey={lookupApiKey}
                  onChangeName={(value) => updateEditableBottleField('name', value)}
                  onChangeDistilleryName={(value) => updateEditableBottleField('distilleryName', value)}
                  onChangeCountry={(value) => updateEditableBottleField('country', value)}
                  onChangeRegion={(value) => updateEditableBottleField('region', value)}
                  onChangeTillPrice={(value) => setFormValue('tillPrice', value)}
                  onChangeWholesalePrice={(value) => setFormValue('wholesalePrice', value)}
                  onChangeBarrelInfo={(value) => updateEditableBottleField('barrelInfo', value)}
                  onChangeAbv={(value) => updateEditableBottleField('abv', value)}
                  onTogglePeated={() => setFormValue('peated', !formState.peated)}
                  onToggleArea={toggleArea}
                  onChangeAreaStock={updateAreaStock}
                  onPickImage={handlePickImage}
                  onOnlineLookup={handleOnlineLookup}
                  onEnrichFromFields={handleEnrichFromFields}
                  onApplyOcrSuggestion={applyOcrSuggestion}
                  onSaveBottle={handleSaveBottle}
                  onDeleteBottle={handleDeleteBottle}
                  onOpenSource={async (url) => {
                    try {
                      await Linking.openURL(url);
                    } catch {
                      Alert.alert('Open link failed', url);
                    }
                  }}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="BottleDetail">
              {(navProps) => (
                <BottleDetailScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  bottle={bottles.find((item) => item.assignment_id === navProps.route.params.assignmentId) ?? null}
                  bottleSources={bottleSources}
                  onEditBottle={startEditingBottle}
                  formatCurrency={formatCurrency}
                  onOpenSource={async (url) => {
                    try {
                      await Linking.openURL(url);
                    } catch {
                      Alert.alert('Open link failed', url);
                    }
                  }}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="BatchCapture">
              {(navProps) => (
                <BatchCaptureScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  queuedCount={batchItems.length}
                  processingCount={batchItems.filter((item) => item.status === 'processing').length}
                  readyCount={batchItems.filter((item) => item.status === 'ready' || item.status === 'reviewed').length}
                  failedCount={batchItems.filter((item) => item.status === 'failed').length}
                  isCapturing={asyncState.isPickingImage}
                  onCapture={handleCaptureBatchPhoto}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="BatchReview">
              {(navProps) => (
                <BatchReviewScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  batchItems={batchItems}
                  barAreas={barAreas}
                  lookupApiKey={lookupApiKey}
                  onRunBatchLookup={handleRunBatchLookup}
                  onUpdateBatchField={updateBatchItemField}
                  onToggleBatchArea={toggleBatchArea}
                  onSetBatchStatus={setBatchItemStatus}
                  onDeleteBatchItem={deleteBatchItem}
                  onImportReviewedBatch={handleImportReviewedBatch}
                  onOpenSource={async (url) => {
                    try {
                      await Linking.openURL(url);
                    } catch {
                      Alert.alert('Open link failed', url);
                    }
                  }}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="ManageAreas">
              {(navProps) => (
                <ManageAreasScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  barAreas={barAreas}
                  bottles={bottles}
                  newAreaName={newAreaName}
                  setNewAreaName={setNewAreaName}
                  onSaveArea={handleSaveArea}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="Settings">
              {(navProps) => (
                <SettingsScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  lookupApiKey={lookupApiKey}
                  setLookupApiKey={setLookupApiKey}
                  themeMode={themeMode}
                  setThemeMode={setThemeMode}
                  onSaveSettings={handleSaveSettings}
                  isSavingSettings={isSavingSettings}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="ImportExport">
              {(navProps) => (
                <ImportExportScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  onExport={handleExportSpreadsheet}
                  onImport={handleImportSpreadsheet}
                />
              )}
            </Drawer.Screen>
            <Drawer.Screen name="Stats">
              {(navProps) => (
                <StatsScreen
                  {...navProps}
                  styles={styles}
                  theme={theme}
                  metrics={inventoryMetrics}
                  regionStats={regionStats}
                  areaStats={areaStats}
                  formatCurrency={formatCurrency}
                />
              )}
            </Drawer.Screen>
          </Drawer.Navigator>
        </NavigationContainer>
        <ToastQueue items={processingToasts} theme={theme} onPress={handleToastPress} onDismiss={dismissToast} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default AppRoot;
