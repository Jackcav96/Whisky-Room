import type {
  BottleEnrichmentMatch,
  BottleEnrichmentMode,
  BottleEnrichmentResult,
  BottleImageCandidate,
  EnrichmentConfidence,
  LookupResult,
  SpreadsheetImportCounters,
  SpreadsheetImportIssue,
  SpreadsheetImportOptions,
  SpreadsheetRow,
} from './types';
import {
  buildBottleSearchCandidates,
  buildBottleSearchSummary,
  formatCanonicalBottleTitle,
  isPlaceholderBottleName,
  normalizeLooseText,
  shouldPreferIncomingGenericText,
  shouldPreferIncomingValue,
} from './bottleIdentity';
import { classifyOnlineMatchError } from './onlineMatch';

type CachedEnrichment = {
  match: BottleEnrichmentMatch;
  enriched: boolean;
};

type LocalEnrichmentMatch = {
  match: BottleEnrichmentMatch;
  confidence: EnrichmentConfidence;
  strong: boolean;
};

type BottleEnrichmentInput = {
  mode: BottleEnrichmentMode;
  imageUri?: string;
  imageUrl?: string;
  queryText?: string;
  queryCandidates?: string[];
  row?: SpreadsheetRow;
  includeNarratives: boolean;
  preferImage: boolean;
  existingImageUri?: string | null;
};

type BottleEnrichmentRunnerOptions = {
  apiKey: string;
  allowImageReplacement: boolean;
};

type BottleEnrichmentDependencies = {
  fetchCachedLookup: (cacheKey: string) => Promise<CachedEnrichment | null>;
  saveLookupCache: (cacheKey: string, match: BottleEnrichmentMatch, enriched: boolean) => Promise<void>;
  findLocalMatch: (queryText: string, row?: SpreadsheetRow) => Promise<LocalEnrichmentMatch | null> | LocalEnrichmentMatch | null;
  lookupOnline: (input: BottleEnrichmentInput, apiKey: string) => Promise<BottleEnrichmentMatch | null>;
  enrichNarratives?: (match: BottleEnrichmentMatch, apiKey: string) => Promise<BottleEnrichmentMatch>;
  persistRemoteImage?: (url: string) => Promise<string | null>;
};

type SpreadsheetImportEnrichmentRunOptions = {
  options: SpreadsheetImportOptions;
  selectedSheetName: string;
  apiKey: string;
  enrichBottle: (input: BottleEnrichmentInput, options: BottleEnrichmentRunnerOptions) => Promise<BottleEnrichmentResult>;
  concurrency?: number;
};

export function sanitizeLookupResult(result: LookupResult): LookupResult {
  return {
    bottleName: result.bottleName.trim(),
    country: result.country.trim(),
    region: result.region.trim(),
    distillery: result.distillery.trim(),
    barrelInfo: result.barrelInfo.trim(),
    abv: result.abv.trim(),
    peated: result.peated,
    confidence: result.confidence.trim(),
    historySummary: result.historySummary.trim(),
    tastingNotes: result.tastingNotes.trim(),
    productionNotes: result.productionNotes.trim(),
    interestingFacts: result.interestingFacts.trim(),
    sourceUrls: Array.from(new Set(result.sourceUrls.filter((url) => url.trim() !== ''))),
  };
}

export function createEnrichmentMatch(
  match: Partial<LookupResult> & {
    canonicalName?: string;
    lookupUrl?: string;
    imageCandidates?: BottleImageCandidate[];
  }
): BottleEnrichmentMatch {
  const sanitized = sanitizeLookupResult({
    bottleName: match.bottleName ?? '',
    country: match.country ?? '',
    region: match.region ?? '',
    distillery: match.distillery ?? '',
    barrelInfo: match.barrelInfo ?? '',
    abv: match.abv ?? '',
    peated: match.peated ?? false,
    confidence: match.confidence ?? 'low',
    historySummary: match.historySummary ?? '',
    tastingNotes: match.tastingNotes ?? '',
    productionNotes: match.productionNotes ?? '',
    interestingFacts: match.interestingFacts ?? '',
    sourceUrls: match.sourceUrls ?? [],
  });

  return {
    ...sanitized,
    canonicalName: (match.canonicalName ?? sanitized.bottleName).trim(),
    lookupUrl: (match.lookupUrl ?? '').trim(),
    imageCandidates: (match.imageCandidates ?? []).filter((candidate) => candidate.url.trim() !== ''),
  };
}

export function mergeEnrichmentMatches(
  base: BottleEnrichmentMatch | null,
  next: Partial<BottleEnrichmentMatch>
): BottleEnrichmentMatch {
  const source = base ?? createEnrichmentMatch({});
  const merged = createEnrichmentMatch({
    bottleName: next.bottleName ?? source.bottleName,
    canonicalName: next.canonicalName ?? source.canonicalName,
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
    sourceUrls: [...source.sourceUrls, ...(next.sourceUrls ?? [])],
    lookupUrl: next.lookupUrl ?? source.lookupUrl,
    imageCandidates: [...source.imageCandidates, ...(next.imageCandidates ?? [])],
  });

  if (merged.lookupUrl !== '' && !merged.sourceUrls.includes(merged.lookupUrl)) {
    merged.sourceUrls = [...merged.sourceUrls, merged.lookupUrl];
  }

  return merged;
}

export function hasNarrativeContent(result: LookupResult | BottleEnrichmentMatch | null) {
  if (!result) {
    return false;
  }
  return [result.historySummary, result.tastingNotes, result.productionNotes, result.interestingFacts].some(
    (value) => value.trim() !== ''
  );
}

export function normalizeEnrichmentConfidence(value: string): EnrichmentConfidence {
  const normalized = value.trim().toLowerCase();
  return normalized === 'high' || normalized === 'medium' ? normalized : 'low';
}

export function buildTextEnrichmentQueries(row: SpreadsheetRow) {
  return buildBottleSearchCandidates({
    name: row.name,
    distilleryName: row.distillery_name,
    country: row.country,
    region: row.region,
    barrelInfo: row.barrel_info,
    abv: row.abv,
    notes: [row.history_summary, row.tasting_notes, row.production_notes, row.interesting_facts],
  });
}

export function buildTextEnrichmentQuery(row: SpreadsheetRow) {
  return buildTextEnrichmentQueries(row)[0] ?? '';
}

export function buildEnrichmentCacheKey(input: BottleEnrichmentInput) {
  const querySeed =
    input.queryCandidates && input.queryCandidates.length > 0
      ? input.queryCandidates.join(' | ')
      : input.queryText ?? (input.row ? buildBottleSearchSummary({
          name: input.row.name,
          distilleryName: input.row.distillery_name,
          country: input.row.country,
          region: input.row.region,
          barrelInfo: input.row.barrel_info,
          abv: input.row.abv,
          notes: [input.row.history_summary, input.row.tasting_notes, input.row.production_notes, input.row.interesting_facts],
        }) : '');
  const seed =
    input.mode === 'image'
      ? input.imageUri ?? ''
      : input.mode === 'url'
        ? input.imageUrl ?? querySeed
        : querySeed;

  return seed
    .toLowerCase()
    .replace(/[^\w\s:/.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

export function selectBestImageCandidate(candidates: BottleImageCandidate[]) {
  let bestCandidate: BottleImageCandidate | null = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    const corpus = `${candidate.url} ${candidate.description ?? ''} ${candidate.sourcePageUrl ?? ''}`.toLowerCase();
    let score = 0;

    if (corpus.includes('packshot') || corpus.includes('product')) {
      score += 4;
    }
    if (corpus.includes('official') || corpus.includes('retailer') || corpus.includes('shop') || corpus.includes('database')) {
      score += 2;
    }
    if (corpus.includes('front') || corpus.includes('bottle')) {
      score += 3;
    }
    if (corpus.includes('white background') || corpus.includes('clean background') || corpus.includes('plain background')) {
      score += 2;
    }
    if (corpus.includes('logo') || corpus.includes('shelf') || corpus.includes('bar photo') || corpus.includes('blurry') || corpus.includes('thumbnail')) {
      score -= 5;
    }
    if (corpus.includes('icon') || corpus.includes('placeholder') || corpus.includes('brand mark')) {
      score -= 6;
    }
    if ((candidate.width ?? 0) >= 400 && (candidate.height ?? 0) >= 400) {
      score += 2;
    }
    if ((candidate.width ?? 0) > 0 && (candidate.height ?? 0) > 0 && ((candidate.width ?? 0) < 200 || (candidate.height ?? 0) < 200)) {
      score -= 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  return bestScore >= 1 ? bestCandidate : null;
}

function rowHasProtectedData(row: SpreadsheetRow) {
  return {
    hasName: row.name.trim() !== '',
    hasGoodName: !isPlaceholderBottleName(row.name),
    hasCountry: row.country.trim() !== '',
    hasRegion: row.region.trim() !== '',
    hasDistillery: row.distillery_name.trim() !== '',
    hasAbv: String(row.abv).trim() !== '',
    hasPeated: row.peated !== '',
    hasNarrative: [row.tasting_notes, row.history_summary, row.production_notes].some((value) => value.trim() !== ''),
    hasImage: row.image_uri.trim() !== '',
  };
}

export function shouldEnrichSpreadsheetRow(row: SpreadsheetRow, mode: SpreadsheetImportOptions['enrichmentMode']) {
  if (mode === 'import_only') {
    return false;
  }
  const presence = rowHasProtectedData(row);
  if (mode === 'images_only') {
    return !presence.hasImage;
  }
  if (mode === 'enrich_all') {
    return buildTextEnrichmentQueries(row).length > 0;
  }
  return (
    buildTextEnrichmentQueries(row).length > 0 &&
    (!presence.hasImage ||
      !presence.hasCountry ||
      !presence.hasRegion ||
      !presence.hasDistillery ||
      !presence.hasAbv ||
      !presence.hasNarrative ||
      !presence.hasGoodName)
  );
}

export function mergeSpreadsheetRowWithEnrichment(
  row: SpreadsheetRow,
  enrichment: BottleEnrichmentResult,
  options: SpreadsheetImportOptions
) {
  if (!enrichment.match || enrichment.status === 'failed') {
    return row;
  }

  const merged: SpreadsheetRow = { ...row };
  const match = enrichment.match;
  const canApplyConservativeFields = enrichment.confidence === 'high' || enrichment.confidence === 'medium';
  const existingSources = row.lookup_sources_json.trim();
  const mergedSources = Array.from(
    new Set([
      ...(() => {
        try {
          const parsed = JSON.parse(existingSources || '[]') as unknown;
          return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
        } catch {
          return [];
        }
      })(),
      ...match.sourceUrls,
    ])
  );

  if (merged.image_uri.trim() === '' || options.replaceExistingImage) {
    if (enrichment.confidence === 'high' || enrichment.confidence === 'medium') {
      merged.image_uri = enrichment.imageUri ?? merged.image_uri;
    }
  }
  const proposedTitle = formatCanonicalBottleTitle({
    name: match.canonicalName || match.bottleName,
    distilleryName: match.distillery,
    country: match.country,
    region: match.region,
    barrelInfo: match.barrelInfo,
    abv: match.abv,
    notes: [match.historySummary, match.productionNotes, match.interestingFacts],
  });
  if (
    proposedTitle !== '' &&
    (
      merged.name.trim() === '' ||
      options.preserveSpreadsheetName === false ||
      shouldPreferIncomingValue(merged.name, proposedTitle) ||
      shouldPreferIncomingGenericText(merged.name, proposedTitle)
    )
  ) {
    merged.name = proposedTitle;
  }
  if (canApplyConservativeFields && merged.country.trim() === '' && match.country.trim() !== '') {
    merged.country = match.country;
  }
  if (canApplyConservativeFields && merged.region.trim() === '' && match.region.trim() !== '') {
    merged.region = match.region;
  }
  if (
    canApplyConservativeFields &&
    (merged.distillery_name.trim() === '' || shouldPreferIncomingGenericText(merged.distillery_name, match.distillery)) &&
    match.distillery.trim() !== ''
  ) {
    merged.distillery_name = match.distillery;
  }
  if (canApplyConservativeFields && String(merged.abv).trim() === '' && match.abv.trim() !== '') {
    merged.abv = match.abv.replace(/%/g, '').trim();
  }
  if (canApplyConservativeFields && merged.peated === '' && match.peated) {
    merged.peated = 'yes';
  }
  if (canApplyConservativeFields && merged.tasting_notes.trim() === '' && match.tastingNotes.trim() !== '') {
    merged.tasting_notes = match.tastingNotes;
  }
  if (canApplyConservativeFields && merged.history_summary.trim() === '' && match.historySummary.trim() !== '') {
    merged.history_summary = match.historySummary;
  }
  if (canApplyConservativeFields && merged.production_notes.trim() === '' && match.productionNotes.trim() !== '') {
    merged.production_notes = match.productionNotes;
  }
  if (canApplyConservativeFields && merged.interesting_facts.trim() === '' && match.interestingFacts.trim() !== '') {
    merged.interesting_facts = match.interestingFacts;
  }
  if (
    match.confidence.trim() !== '' &&
    (merged.lookup_confidence.trim() === '' ||
      (merged.lookup_confidence.trim().toLowerCase() === 'low' && enrichment.confidence !== 'low'))
  ) {
    merged.lookup_confidence = match.confidence;
  }
  if (mergedSources.length > 0) {
    merged.lookup_sources_json = JSON.stringify(mergedSources);
  }

  return merged;
}

export function createBottleEnrichmentService(dependencies: BottleEnrichmentDependencies) {
  const inMemoryCache = new Map<string, Promise<BottleEnrichmentResult>>();

  async function enrichBottle(input: BottleEnrichmentInput, options: BottleEnrichmentRunnerOptions): Promise<BottleEnrichmentResult> {
    const queryCandidates =
      input.queryCandidates && input.queryCandidates.length > 0
        ? input.queryCandidates.map((candidate) => normalizeLooseText(candidate)).filter(Boolean)
        : input.mode === 'text' && input.row
          ? buildTextEnrichmentQueries(input.row)
          : input.queryText?.trim()
            ? [normalizeLooseText(input.queryText)]
            : input.imageUrl?.trim()
              ? [normalizeLooseText(input.imageUrl)]
              : [];
    const queryText = queryCandidates[0] ?? '';
    const cacheKey = buildEnrichmentCacheKey({ ...input, queryText, queryCandidates });

    if (cacheKey !== '' && inMemoryCache.has(cacheKey)) {
      return inMemoryCache.get(cacheKey)!;
    }

    const runner: Promise<BottleEnrichmentResult> = (async () => {
      const warnings: string[] = [];
      let match: BottleEnrichmentMatch | null = null;
      let source: BottleEnrichmentResult['source'] = 'none';

      try {
        if (cacheKey !== '') {
          const cached = await dependencies.fetchCachedLookup(cacheKey);
          if (cached) {
            match = cached.match;
            source = 'cache';
          }
        }

        if (!match && queryCandidates.length > 0) {
          const localMatch = await dependencies.findLocalMatch(queryCandidates.join(' | '), input.row);
          if (localMatch) {
            match = localMatch.match;
            match.confidence = localMatch.confidence;
            source = 'local';
          }
        }

        const shouldUseOnline = options.apiKey.trim() !== '' && (source === 'none' || input.preferImage || !hasNarrativeContent(match));
        if (shouldUseOnline) {
          const onlineMatch = await dependencies.lookupOnline({ ...input, queryText, queryCandidates }, options.apiKey.trim());
          if (onlineMatch) {
            match = mergeEnrichmentMatches(match, onlineMatch);
            source = 'online';
          }
        }

        if (
          match &&
          input.preferImage &&
          options.apiKey.trim() !== '' &&
          match.imageCandidates.length === 0 &&
          queryCandidates.length > 0
        ) {
          try {
            const imageQuery = [
              match.canonicalName || match.bottleName || queryText,
              match.distillery,
              match.abv,
              'front bottle product packshot official retailer image',
            ]
              .filter(Boolean)
              .join(' ');
            const imageMatch = await dependencies.lookupOnline(
              {
                ...input,
                mode: 'text',
                queryText: imageQuery,
                queryCandidates: [imageQuery, ...queryCandidates],
                includeNarratives: false,
                preferImage: true,
              },
              options.apiKey.trim()
            );
            if (imageMatch) {
              match = mergeEnrichmentMatches(match, {
                sourceUrls: imageMatch.sourceUrls,
                lookupUrl: imageMatch.lookupUrl,
                imageCandidates: imageMatch.imageCandidates,
              });
            }
          } catch (imageError: unknown) {
            const details = classifyOnlineMatchError(imageError);
            warnings.push(`image_search_failed: ${details.userMessage}`);
          }
        }

        if (match && input.includeNarratives && !hasNarrativeContent(match) && options.apiKey.trim() !== '' && dependencies.enrichNarratives) {
          match = await dependencies.enrichNarratives(match, options.apiKey.trim());
        }

        let chosenImage: BottleImageCandidate | null = null;
        let imageUri: string | null = null;
        if (match && input.preferImage && dependencies.persistRemoteImage && (input.existingImageUri?.trim() === '' || input.existingImageUri == null || options.allowImageReplacement)) {
          const rankedCandidates = [...match.imageCandidates];
          while (rankedCandidates.length > 0 && !imageUri) {
            chosenImage = selectBestImageCandidate(rankedCandidates);
            if (!chosenImage) {
              break;
            }
            imageUri = await dependencies.persistRemoteImage(chosenImage.url);
            if (!imageUri) {
              warnings.push(`image_download_failed: ${chosenImage.url}`);
              const failedUrl = chosenImage.url;
              const failedIndex = rankedCandidates.findIndex((candidate) => candidate.url === failedUrl);
              if (failedIndex >= 0) {
                rankedCandidates.splice(failedIndex, 1);
              } else {
                break;
              }
            }
          }
          if (!imageUri) {
            warnings.push(`image_not_found: no reliable bottle image was attached for "${match.canonicalName || match.bottleName}".`);
          }
        }

        if (match && cacheKey !== '' && source !== 'cache') {
          await dependencies.saveLookupCache(cacheKey, match, hasNarrativeContent(match) || match.imageCandidates.length > 0);
        }

        const confidence = normalizeEnrichmentConfidence(match?.confidence ?? '');
        const status: BottleEnrichmentResult['status'] =
          match === null
            ? 'skipped'
            : confidence === 'high'
              ? 'enriched'
              : confidence === 'medium'
                ? 'needs_review'
                : 'skipped';

        return {
          match,
          confidence,
          status,
          source,
          imageUri,
          chosenImage,
          warnings,
          error: null,
          cacheKey,
          queryText,
        };
      } catch (error: unknown) {
        const details = classifyOnlineMatchError(error, {
          userMessage: 'Online match could not be completed right now. Please try again.',
        });
        warnings.push(details.message);
        return {
          match,
          confidence: normalizeEnrichmentConfidence(match?.confidence ?? ''),
          status: 'failed',
          source,
          imageUri: null,
          chosenImage: null,
          warnings,
          error: details,
          cacheKey,
          queryText,
        };
      } finally {
        if (cacheKey !== '') {
          inMemoryCache.delete(cacheKey);
        }
      }
    })();

    if (cacheKey !== '') {
      inMemoryCache.set(cacheKey, runner);
    }
    return runner;
  }

  return { enrichBottle };
}

export async function runSpreadsheetImportEnrichment(
  rows: SpreadsheetRow[],
  config: SpreadsheetImportEnrichmentRunOptions
) {
  const counters: Pick<SpreadsheetImportCounters, 'enriched' | 'needs_review' | 'enrichment_failed' | 'images_attached'> = {
    enriched: 0,
    needs_review: 0,
    enrichment_failed: 0,
    images_attached: 0,
  };
  const issues: SpreadsheetImportIssue[] = [];
  const output = [...rows];
  const concurrency = Math.max(1, config.concurrency ?? 3);
  let cursor = 0;

  async function processRow(index: number) {
    const row = rows[index];
    if (!shouldEnrichSpreadsheetRow(row, config.options.enrichmentMode)) {
      return;
    }
    const result = await config.enrichBottle(
      {
        mode: 'text',
        row,
        queryCandidates: buildTextEnrichmentQueries(row),
        includeNarratives: config.options.enrichmentMode !== 'images_only',
        preferImage: true,
        existingImageUri: row.image_uri,
      },
      {
        apiKey: config.apiKey,
        allowImageReplacement: Boolean(config.options.replaceExistingImage),
      }
    );

    if (result.status === 'failed') {
      counters.enrichment_failed += 1;
    } else if (result.status === 'needs_review') {
      counters.needs_review += 1;
    }

    result.warnings.forEach((message) => {
      issues.push({
        rowNumber: index + 2,
        sheetName: config.selectedSheetName,
        message,
      });
    });

    const merged = mergeSpreadsheetRowWithEnrichment(row, result, config.options);
    if (merged !== row) {
      output[index] = merged;
      if (result.status === 'enriched') {
        counters.enriched += 1;
      }
      if (row.image_uri.trim() === '' && merged.image_uri.trim() !== '') {
        counters.images_attached += 1;
      }
    }
  }

  async function worker() {
    while (cursor < rows.length) {
      const currentIndex = cursor;
      cursor += 1;
      await processRow(currentIndex);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));

  return { rows: output, counters, issues };
}
