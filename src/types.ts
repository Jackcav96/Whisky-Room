export type Bottle = {
  id: number;
  assignment_id: number;
  name: string;
  country: string;
  region: string;
  distillery_name: string;
  barrel_info: string;
  abv: number | null;
  peated: boolean;
  review_status: BottleReviewStatus;
  history_summary: string;
  tasting_notes: string;
  production_notes: string;
  interesting_facts: string;
  lookup_confidence: string;
  lookup_sources_json: string;
  stock_on_hand: number;
  bar_area_id: number;
  bar_area_name: string;
  till_price: number | null;
  wholesale_price: number | null;
  image_uri: string | null;
  created_at: string;
  updated_at: string;
};

export type BarArea = {
  id: number;
  name: string;
  sort_order: number;
};

export type BottleAreaDraft = {
  areaId: string;
  stockOnHand: string;
};

export type BottleFormState = {
  id: number | null;
  name: string;
  distilleryName: string;
  country: string;
  region: string;
  tillPrice: string;
  wholesalePrice: string;
  imageUri: string | null;
  barrelInfo: string;
  abv: string;
  peated: boolean;
  areaStocks: BottleAreaDraft[];
};

export type BatchItemStatus = 'pending' | 'processing' | 'ready' | 'reviewed' | 'failed' | 'imported';

export type BatchItem = {
  id: number;
  imageUri: string;
  createdAt: string;
  status: BatchItemStatus;
  quantity: string;
  processingError: string;
  name: string;
  country: string;
  region: string;
  tillPrice: string;
  wholesalePrice: string;
  barrelInfo: string;
  abv: string;
  peated: boolean;
  distilleryName: string;
  historySummary: string;
  tastingNotes: string;
  productionNotes: string;
  interestingFacts: string;
  lookupConfidence: string;
  sourceUrls: string[];
  selectedAreaIds: string[];
};

export type BottleFieldKey = 'name' | 'distilleryName' | 'country' | 'region' | 'barrelInfo' | 'abv';

export type BottleMatchState = {
  result: LookupResult | null;
  userEditedFields: Record<BottleFieldKey, boolean>;
};

export type BottleUiState = {
  errorMessage: string;
  successMessage: string;
};

export type BottleAsyncState = {
  isOcrLoading: boolean;
  isLookupLoading: boolean;
  isSaving: boolean;
  isPickingImage: boolean;
};

export type ProcessingToast = {
  id: string;
  bottleId?: number | null;
  batchItemId?: number | null;
  title: string;
  message: string;
  variant: 'success' | 'partial';
};

export type ProcessingStatus = {
  key: string;
  label: string;
  stage: 'queued' | 'processing' | 'details' | 'image' | 'complete' | 'failed';
  source: 'import' | 'reverse_image' | 'field_enrichment' | 'batch';
  startedAt: string;
  updatedAt: string;
  bottleId?: number | null;
  batchItemId?: number | null;
};

export type ThemeMode = 'system' | 'light' | 'dark';

export type OcrState = {
  loading: boolean;
  lines: string[];
  suggestedName: string;
  suggestedRegion: string;
  lookupQuery: string;
};

export type LookupResult = {
  bottleName: string;
  country: string;
  region: string;
  distillery: string;
  barrelInfo: string;
  abv: string;
  peated: boolean;
  confidence: string;
  historySummary: string;
  tastingNotes: string;
  productionNotes: string;
  interestingFacts: string;
  sourceUrls: string[];
};

export type BottleEnrichmentMode = 'image' | 'text' | 'url';

export type SpreadsheetImportEnrichmentMode =
  | 'import_only'
  | 'enrich_missing'
  | 'enrich_all'
  | 'images_only';

export type EnrichmentConfidence = 'high' | 'medium' | 'low';

export type BottleReviewStatus = 'clean' | 'needs_review';

export type BottleImageCandidate = {
  url: string;
  width?: number | null;
  height?: number | null;
  description?: string;
  sourcePageUrl?: string;
};

export type BottleEnrichmentMatch = LookupResult & {
  canonicalName: string;
  lookupUrl: string;
  imageCandidates: BottleImageCandidate[];
};

export type BottleEnrichmentResult = {
  match: BottleEnrichmentMatch | null;
  confidence: EnrichmentConfidence;
  status: 'enriched' | 'needs_review' | 'skipped' | 'failed';
  source: 'cache' | 'local' | 'online' | 'none';
  imageUri: string | null;
  chosenImage: BottleImageCandidate | null;
  warnings: string[];
  error: OnlineMatchErrorDetails | null;
  cacheKey: string;
  queryText: string;
};

export type OnlineMatchErrorCode =
  | 'api_key_missing'
  | 'api_key_invalid'
  | 'network_error'
  | 'rate_limited'
  | 'server_error'
  | 'invalid_response'
  | 'no_match'
  | 'unknown_error';

export type OnlineMatchErrorDetails = {
  code: OnlineMatchErrorCode;
  userMessage: string;
  status?: number;
  endpoint?: string;
  message: string;
  stack?: string;
  responseBody?: string;
};

export type OnlineMatchTrace = {
  flow: 'ocr_text_primary';
  queryText: string;
  queryCandidates: string[];
  endpoint?: string;
  responseStatus?: number;
  requestHeaders?: Record<string, string>;
  responseBody?: string;
  parsedText?: string;
  finalMappedFields?: Record<string, string | boolean | null>;
  imagePayload?: {
    uri: string;
    mimeType: string;
    base64Length: number;
  };
};

export type SpreadsheetImportOptions = {
  enrichmentMode: SpreadsheetImportEnrichmentMode;
  preserveSpreadsheetName?: boolean;
  replaceExistingImage?: boolean;
};

export type SpreadsheetImportCounters = {
  created: number;
  updated: number;
  skipped: number;
  enriched: number;
  needs_review: number;
  enrichment_failed: number;
  images_attached: number;
};

export type InventoryMetrics = {
  labels: number;
  stockUnits: number;
  retailValue: number;
  wholesaleValue: number;
  lowStockCount: number;
};

export type GroupedStat = {
  label: string;
  labels: number;
  stockUnits: number;
};

export type RootDrawerParamList = {
  Inventory: undefined;
  AddBottle: undefined;
  BottleDetail: { assignmentId: number };
  ManageAreas: undefined;
  Settings: undefined;
  ImportExport: undefined;
  Stats: undefined;
  BatchCapture: undefined;
  BatchReview: undefined;
};

export type SpreadsheetRow = {
  name: string;
  country: string;
  region: string;
  distillery_name: string;
  barrel_info: string;
  abv: number | string | '';
  peated: 'yes' | 'no' | '';
  history_summary: string;
  tasting_notes: string;
  production_notes: string;
  interesting_facts: string;
  lookup_confidence: string;
  lookup_sources_json: string;
  stock_on_hand: number | string;
  bar_area_name: string;
  till_price: number | string | '';
  wholesale_price: number | string | '';
  image_uri: string;
};

export type SpreadsheetImportSourceMode = 'template' | 'partner_compatible';

export type SpreadsheetImportIssue = {
  rowNumber?: number;
  sheetName: string;
  message: string;
};

export type SpreadsheetImportSheetCandidate = {
  name: string;
  populatedRowCount: number;
  sourceMode: SpreadsheetImportSourceMode | 'unsupported';
  matchedHeaders: string[];
};

export type SpreadsheetImportResult = {
  rows: SpreadsheetRow[];
  selectedSheetName: string;
  sourceMode: SpreadsheetImportSourceMode;
  warnings: SpreadsheetImportIssue[];
  skippedRows: SpreadsheetImportIssue[];
  sheetCandidates: SpreadsheetImportSheetCandidate[];
};
