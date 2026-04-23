const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildTextEnrichmentQuery,
  createEnrichmentMatch,
  mergeSpreadsheetRowWithEnrichment,
  runSpreadsheetImportEnrichment,
  selectBestImageCandidate,
} = require('../.test-dist/bottleEnrichment.js');

function makeRow(overrides = {}) {
  return {
    name: '10 Year Old',
    country: '',
    region: '',
    distillery_name: 'Springbank',
    barrel_info: 'Bottle size: 700ml',
    abv: '',
    peated: '',
    history_summary: '',
    tasting_notes: '',
    production_notes: '',
    interesting_facts: '',
    lookup_confidence: '',
    lookup_sources_json: '',
    stock_on_hand: 3,
    bar_area_name: 'Back Bar',
    till_price: 149,
    wholesale_price: 102.5,
    image_uri: '',
    ...overrides,
  };
}

test('buildTextEnrichmentQuery normalizes useful bottle fields', () => {
  const query = buildTextEnrichmentQuery(makeRow({ abv: '46', barrel_info: '700 ml presentation' }));
  assert.equal(query, 'Springbank 10 Year Old 700ml 46');
});

test('selectBestImageCandidate prefers packshot over shelf photo', () => {
  const chosen = selectBestImageCandidate([
    { url: 'https://example.com/shelf.jpg', description: 'blurry shelf photo' },
    { url: 'https://example.com/packshot.jpg', description: 'front bottle product packshot on white background', width: 1200, height: 1200 },
  ]);

  assert.equal(chosen.url, 'https://example.com/packshot.jpg');
});

test('mergeSpreadsheetRowWithEnrichment fills image and metadata without overwriting protected spreadsheet values', () => {
  const row = makeRow({
    history_summary: 'Imported note',
    image_uri: '',
  });
  const merged = mergeSpreadsheetRowWithEnrichment(
    row,
    {
      match: createEnrichmentMatch({
        bottleName: 'Springbank 10',
        canonicalName: 'Springbank 10 Year Old',
        distillery: 'Springbank',
        country: 'Scotland',
        region: 'Campbeltown',
        abv: '46%',
        peated: true,
        confidence: 'high',
        tastingNotes: 'Maritime and orchard fruit.',
        historySummary: 'Enriched history should not replace imported notes.',
        productionNotes: 'Ex-bourbon and sherry casks.',
        sourceUrls: ['https://example.com/product'],
      }),
      confidence: 'high',
      status: 'enriched',
      source: 'online',
      imageUri: '/tmp/bottle.jpg',
      chosenImage: { url: 'https://example.com/packshot.jpg' },
      warnings: [],
      cacheKey: 'springbank 10',
      queryText: 'springbank 10',
    },
    {
      enrichmentMode: 'enrich_missing',
      preserveSpreadsheetName: true,
      replaceExistingImage: false,
    }
  );

  assert.equal(merged.name, 'Springbank 10 Year Old');
  assert.equal(merged.stock_on_hand, 3);
  assert.equal(merged.till_price, 149);
  assert.equal(merged.wholesale_price, 102.5);
  assert.equal(merged.bar_area_name, 'Back Bar');
  assert.equal(merged.image_uri, '/tmp/bottle.jpg');
  assert.equal(merged.country, 'Scotland');
  assert.equal(merged.region, 'Campbeltown');
  assert.equal(merged.abv, '46');
  assert.equal(merged.peated, 'yes');
  assert.equal(merged.history_summary, 'Imported note');
  assert.equal(merged.production_notes, 'Ex-bourbon and sherry casks.');
});

test('runSpreadsheetImportEnrichment leaves rows untouched in import-only mode', async () => {
  const rows = [makeRow()];
  const result = await runSpreadsheetImportEnrichment(rows, {
    options: { enrichmentMode: 'import_only', preserveSpreadsheetName: true, replaceExistingImage: false },
    selectedSheetName: 'Inventory',
    apiKey: 'sk-test',
    enrichBottle: async () => {
      throw new Error('should not run');
    },
  });

  assert.deepEqual(result.rows, rows);
  assert.deepEqual(result.counters, {
    enriched: 0,
    needs_review: 0,
    enrichment_failed: 0,
    images_attached: 0,
  });
});

test('runSpreadsheetImportEnrichment handles enriched rows, review rows, and failures conservatively', async () => {
  const rows = [makeRow({ name: 'High Confidence' }), makeRow({ name: 'Medium Match' }), makeRow({ name: 'Broken Lookup' })];
  const result = await runSpreadsheetImportEnrichment(rows, {
    options: { enrichmentMode: 'enrich_missing', preserveSpreadsheetName: true, replaceExistingImage: false },
    selectedSheetName: 'Inventory',
    apiKey: 'sk-test',
    enrichBottle: async ({ row }) => {
      if (row.name === 'High Confidence') {
        return {
          match: createEnrichmentMatch({
            bottleName: 'High Confidence',
            canonicalName: 'High Confidence',
            country: 'Scotland',
            confidence: 'high',
            sourceUrls: ['https://example.com/high'],
          }),
          confidence: 'high',
          status: 'enriched',
          source: 'online',
          imageUri: '/tmp/high.jpg',
          chosenImage: { url: 'https://example.com/high.jpg' },
          warnings: [],
          cacheKey: 'high',
          queryText: 'high',
        };
      }
      if (row.name === 'Medium Match') {
        return {
          match: createEnrichmentMatch({
            bottleName: 'Medium Match',
            confidence: 'medium',
            sourceUrls: ['https://example.com/medium'],
          }),
          confidence: 'medium',
          status: 'needs_review',
          source: 'online',
          imageUri: '/tmp/medium.jpg',
          chosenImage: { url: 'https://example.com/medium.jpg' },
          warnings: ['Check this match.'],
          cacheKey: 'medium',
          queryText: 'medium',
        };
      }
      return {
        match: null,
        confidence: 'low',
        status: 'failed',
        source: 'none',
        imageUri: null,
        chosenImage: null,
        warnings: ['Lookup failed.'],
        cacheKey: 'broken',
        queryText: 'broken',
      };
    },
  });

  assert.equal(result.rows[0].image_uri, '/tmp/high.jpg');
  assert.equal(result.rows[1].image_uri, '/tmp/medium.jpg');
  assert.equal(result.rows[2].image_uri, '');
  assert.deepEqual(result.counters, {
    enriched: 1,
    needs_review: 1,
    enrichment_failed: 1,
    images_attached: 2,
  });
  assert.equal(result.issues.length, 2);
});

test('mergeSpreadsheetRowWithEnrichment preserves existing trusted image by default', () => {
  const row = makeRow({ image_uri: 'https://trusted.example.com/current.jpg' });
  const merged = mergeSpreadsheetRowWithEnrichment(
    row,
    {
      match: createEnrichmentMatch({
        bottleName: 'Springbank 10',
        canonicalName: 'Springbank 10',
        confidence: 'high',
        sourceUrls: [],
      }),
      confidence: 'high',
      status: 'enriched',
      source: 'online',
      imageUri: '/tmp/new.jpg',
      chosenImage: { url: 'https://example.com/new.jpg' },
      warnings: [],
      cacheKey: 'springbank',
      queryText: 'springbank',
    },
    {
      enrichmentMode: 'images_only',
      preserveSpreadsheetName: true,
      replaceExistingImage: false,
    }
  );

  assert.equal(merged.image_uri, 'https://trusted.example.com/current.jpg');
});
