import { memo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BottleImageView } from './components/BottleImageView';
import { ExpandableInfoCard } from './components/ExpandableInfoCard';
import { HeaderLogo } from './components/HeaderLogo';
import { buildBottleDisplaySections } from './bottleDisplay';

import type {
  BarArea,
  BatchItem,
  Bottle,
  BottleAsyncState,
  BottleMatchState,
  BottleUiState,
  GroupedStat,
  InventoryMetrics,
  OcrState,
  SpreadsheetImportEnrichmentMode,
  SpreadsheetImportOptions,
  ThemeMode,
  BottleFormState,
} from './types';

type SharedVisualProps = {
  styles: any;
  theme: any;
};

type InventoryAmountFilter = 'all' | '0' | '1' | '2-5' | '6+';

type InventoryScreenProps = SharedVisualProps & {
  navigation: any;
  bottles: Bottle[];
  totalBottleCount: number;
  barAreas: BarArea[];
  regionOptions: string[];
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  selectedRegion: string;
  setSelectedRegion: (value: string) => void;
  selectedAreaId: string;
  setSelectedAreaId: (value: string) => void;
  stockFilter: 'all' | 'in' | 'out' | 'low';
  setStockFilter: (value: 'all' | 'in' | 'out' | 'low') => void;
  amountFilter: InventoryAmountFilter;
  setAmountFilter: (value: InventoryAmountFilter) => void;
  onViewBottle: (assignmentId: number) => void;
  onEditBottle: (bottleId: number) => void;
  onAdjustBottleStock: (assignmentId: number, delta: -1 | 1) => Promise<void>;
  onRefresh: () => void;
  isRefreshing: boolean;
  stockUpdatingAssignmentId: number | null;
  processingSummary?: string;
};

type BottleDetailScreenProps = SharedVisualProps & {
  navigation: any;
  bottle: Bottle | null;
  bottleSources: (bottle: Bottle) => string[];
  onEditBottle: (bottleId: number) => void;
  formatCurrency: (value: number | null) => string;
  onOpenSource: (url: string) => void;
};

type AddBottleScreenProps = SharedVisualProps & {
  navigation: any;
  formState: BottleFormState;
  barAreas: BarArea[];
  ocrState: OcrState;
  matchState: BottleMatchState;
  uiState: BottleUiState;
  asyncState: BottleAsyncState;
  lookupApiKey: string;
  onChangeName: (value: string) => void;
  onChangeDistilleryName: (value: string) => void;
  onChangeCountry: (value: string) => void;
  onChangeRegion: (value: string) => void;
  onChangeTillPrice: (value: string) => void;
  onChangeWholesalePrice: (value: string) => void;
  onChangeBarrelInfo: (value: string) => void;
  onChangeAbv: (value: string) => void;
  onTogglePeated: () => void;
  onToggleArea: (areaId: string) => void;
  onChangeAreaStock: (areaId: string, value: string) => void;
  onPickImage: (source: 'camera' | 'library') => Promise<void>;
  onOnlineLookup: () => Promise<void>;
  onEnrichFromFields: () => Promise<void>;
  onApplyOcrSuggestion: (field: 'name' | 'region') => void;
  onSaveBottle: () => Promise<boolean>;
  onDeleteBottle: () => Promise<boolean>;
  onOpenSource: (url: string) => void;
};

type ManageAreasScreenProps = SharedVisualProps & {
  navigation: any;
  barAreas: BarArea[];
  bottles: Bottle[];
  newAreaName: string;
  setNewAreaName: (value: string) => void;
  onSaveArea: () => Promise<void>;
};

type SettingsScreenProps = SharedVisualProps & {
  navigation: any;
  lookupApiKey: string;
  setLookupApiKey: (value: string) => void;
  themeMode: ThemeMode;
  setThemeMode: (value: ThemeMode) => void;
  onSaveSettings: () => Promise<void>;
  isSavingSettings: boolean;
};

type ImportExportScreenProps = SharedVisualProps & {
  navigation: any;
  onExport: (format: 'csv' | 'xlsx') => Promise<string>;
  onImport: (options: SpreadsheetImportOptions) => Promise<string>;
};

type StatsScreenProps = SharedVisualProps & {
  navigation: any;
  metrics: InventoryMetrics;
  regionStats: GroupedStat[];
  areaStats: GroupedStat[];
  formatCurrency: (value: number | null) => string;
};

type BatchCaptureScreenProps = SharedVisualProps & {
  navigation: any;
  queuedCount: number;
  processingCount: number;
  readyCount: number;
  failedCount: number;
  isCapturing: boolean;
  onCapture: () => Promise<void>;
};

type BatchReviewScreenProps = SharedVisualProps & {
  navigation: any;
  batchItems: BatchItem[];
  barAreas: BarArea[];
  lookupApiKey: string;
  onRunBatchLookup: (itemId: number) => Promise<void>;
  onUpdateBatchField: (itemId: number, field: keyof BatchItem, value: string | boolean | string[]) => void;
  onToggleBatchArea: (itemId: number, areaId: string) => void;
  onSetBatchStatus: (itemId: number, status: BatchItem['status']) => void;
  onDeleteBatchItem: (itemId: number) => Promise<void>;
  onImportReviewedBatch: () => Promise<void>;
  onOpenSource: (url: string) => void;
};

const inventoryDisplayNoiseWords = ['kentucky', 'straight', 'bourbon', 'whiskey', 'whisky', 'old', 'brand'];

function formatBottleDisplayName(name: string) {
  let cleaned = name.replace(/^[A-Za-z]+['’]s\s+(?=[A-Za-z])/u, '');
  for (const word of inventoryDisplayNoiseWords) {
    cleaned = cleaned.replace(new RegExp(`\\b${word}\\b`, 'ig'), ' ');
  }
  cleaned = cleaned.replace(/\s+-\s+.*$/u, ' ').replace(/\s*,\s*.*$/u, ' ').replace(/\s+/g, ' ').trim();
  return cleaned === '' ? name : cleaned;
}

function formatMarginPercent(tillPrice: number | null, wholesalePrice: number | null) {
  if (tillPrice === null || wholesalePrice === null || tillPrice <= 0) {
    return 'Not set';
  }
  return `${(((tillPrice - wholesalePrice) / tillPrice) * 100).toFixed(1)}%`;
}

function SecondaryHeader({
  navigation,
  styles,
  eyebrow,
  title,
}: {
  navigation: any;
  styles: any;
  eyebrow: string;
  title: string;
}) {
  return (
    <View style={styles.screenHeader}>
      <Pressable
        style={styles.backButton}
        onPress={() => {
          if (navigation.canGoBack()) {
            navigation.goBack();
          } else {
            navigation.navigate('Inventory');
          }
        }}
      >
        <Text style={styles.backButtonText}>Back</Text>
      </Pressable>
      <Text style={styles.screenEyebrow}>{eyebrow}</Text>
      <Text style={styles.screenTitle}>{title}</Text>
    </View>
  );
}

const InventoryBottleRow = memo(function InventoryBottleRow({
  item,
  styles,
  theme,
  navigation,
  stockUpdatingAssignmentId,
  onAdjustBottleStock,
  onViewBottle,
  onEditBottle,
}: {
  item: Bottle;
  styles: any;
  theme: any;
  navigation: any;
  stockUpdatingAssignmentId: number | null;
  onAdjustBottleStock: (assignmentId: number, delta: -1 | 1) => Promise<void>;
  onViewBottle: (assignmentId: number) => void;
  onEditBottle: (bottleId: number) => void;
}) {
  const stockStateStyle =
    item.stock_on_hand === 0
      ? styles.stockPillEmpty
      : item.stock_on_hand <= 1
        ? styles.stockPillLow
        : styles.stockPillHealthy;
  const stockTextStyle =
    item.stock_on_hand === 0
      ? styles.stockTextEmpty
      : item.stock_on_hand <= 1
        ? styles.stockTextLow
        : styles.stockTextHealthy;

  return (
    <View style={styles.compactBottleCard}>
      <View style={styles.compactRow}>
        <BottleImageView
          uri={item.image_uri}
          theme={theme}
          containerStyle={styles.inventoryBottleImage}
          imageStyle={styles.bottleImageFill}
          resizeMode="contain"
          placeholderLabel="No image"
        />
        <View style={styles.compactMain}>
          <Text style={styles.compactBottleName} numberOfLines={1}>
            {formatBottleDisplayName(item.name)}
          </Text>
          <View style={styles.compactMetaRow}>
            <Text style={styles.compactBottleMeta} numberOfLines={1}>
              {[item.country || 'Country not set', item.region || 'Region not set'].join(' · ')}
            </Text>
          </View>
          <View style={styles.compactMetaRow}>
            <View style={styles.areaBadge}>
              <Text style={styles.areaBadgeText} numberOfLines={1}>
                {item.bar_area_name}
              </Text>
            </View>
            {item.peated ? <Text style={styles.compactBottleMeta}>Peated</Text> : null}
            {item.review_status === 'needs_review' ? (
              <View style={styles.reviewBadge}>
                <Text style={styles.reviewBadgeText}>Needs review</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={[styles.stockBlock, stockStateStyle]}>
          <Text style={[styles.stockBlockLabel, stockTextStyle]}>Stock</Text>
          <Text style={[styles.stockBlockValue, stockTextStyle]}>{item.stock_on_hand}</Text>
          <View style={styles.stockAdjustRow}>
            <Pressable
              style={styles.stockAdjustButton}
              onPress={() => void onAdjustBottleStock(item.assignment_id, -1)}
              disabled={stockUpdatingAssignmentId === item.assignment_id || item.stock_on_hand === 0}
            >
              <Text style={styles.stockAdjustButtonText}>-1</Text>
            </Pressable>
            <Pressable
              style={styles.stockAdjustButton}
              onPress={() => void onAdjustBottleStock(item.assignment_id, 1)}
              disabled={stockUpdatingAssignmentId === item.assignment_id}
            >
              <Text style={styles.stockAdjustButtonText}>+1</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <View style={styles.compactActions}>
        <Pressable style={styles.inlineButton} onPress={() => onViewBottle(item.assignment_id)}>
          <Text style={styles.inlineButtonText}>View details</Text>
        </Pressable>
        <Pressable
          style={styles.inlineButton}
          onPress={() => {
            onEditBottle(item.id);
            navigation.navigate('AddBottle');
          }}
        >
          <Text style={styles.inlineButtonText}>Edit</Text>
        </Pressable>
      </View>
    </View>
  );
});

export function InventoryScreen({
  navigation,
  styles,
  theme,
  bottles,
  totalBottleCount,
  barAreas,
  regionOptions,
  searchQuery,
  setSearchQuery,
  selectedRegion,
  setSelectedRegion,
  selectedAreaId,
  setSelectedAreaId,
  stockFilter,
  setStockFilter,
  amountFilter,
  setAmountFilter,
  onViewBottle,
  onEditBottle,
  onAdjustBottleStock,
  onRefresh,
  isRefreshing,
  stockUpdatingAssignmentId,
  processingSummary,
}: InventoryScreenProps) {
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const hasFilters =
    searchQuery.trim() !== '' ||
    selectedRegion !== 'All' ||
    selectedAreaId !== 'All' ||
    stockFilter !== 'all' ||
    amountFilter !== 'all';
  const advancedFilterSummary = [
    selectedAreaId !== 'All'
      ? barAreas.find((area) => String(area.id) === selectedAreaId)?.name ?? 'Area'
      : '',
    selectedRegion !== 'All' ? selectedRegion : '',
    amountFilter !== 'all' ? `Qty ${amountFilter}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <View style={styles.screenContainer}>
        <HeaderLogo styles={styles} subtitle="Bottle inventory" />
        <View style={styles.inventoryTopBar}>
          <Pressable style={styles.hamburgerButton} onPress={() => navigation.openDrawer()}>
            <Text style={styles.hamburgerButtonText}>≡</Text>
          </Pressable>
          <TextInput
            placeholder="Search by name, country, region, or bar area"
            placeholderTextColor={theme.placeholder}
            style={styles.inventorySearchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>

        <View style={styles.filterPanel}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {(['all', 'in', 'low', 'out'] as const).map((option) => (
              <Pressable
                key={option}
                style={[styles.filterChip, stockFilter === option ? styles.filterChipActive : undefined]}
                onPress={() => setStockFilter(option)}
              >
                <Text
                  style={[styles.filterChipText, stockFilter === option ? styles.filterChipTextActive : undefined]}
                >
                  {option === 'all' ? 'All' : option === 'in' ? 'In Stock' : option === 'low' ? 'Low' : 'Out'}
                </Text>
              </Pressable>
            ))}
            <Pressable
              style={[
                styles.filterChip,
                showAdvancedFilters || selectedRegion !== 'All' || selectedAreaId !== 'All' || amountFilter !== 'all'
                  ? styles.filterChipActive
                  : undefined,
              ]}
              onPress={() => setShowAdvancedFilters((current) => !current)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  showAdvancedFilters || selectedRegion !== 'All' || selectedAreaId !== 'All' || amountFilter !== 'all'
                    ? styles.filterChipTextActive
                    : undefined,
                ]}
              >
                Area
              </Text>
            </Pressable>
          </ScrollView>

          {showAdvancedFilters ? (
            <View style={styles.compactFilterPanel}>
              <View style={styles.compactFilterHeader}>
                <Text style={styles.compactFilterTitle}>More filters</Text>
                <Text style={styles.compactFilterSummary}>
                  {advancedFilterSummary || 'Area, amount, and region filters are available here.'}
                </Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                {(['all', '0', '1', '2-5', '6+'] as InventoryAmountFilter[]).map((option) => (
                  <Pressable
                    key={option}
                    style={[styles.filterChip, amountFilter === option ? styles.filterChipActive : undefined]}
                    onPress={() => setAmountFilter(option)}
                  >
                    <Text
                      style={[styles.filterChipText, amountFilter === option ? styles.filterChipTextActive : undefined]}
                    >
                      {option === 'all' ? 'Any Qty' : option}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                {regionOptions.map((option) => (
                  <Pressable
                    key={option}
                    style={[styles.filterChip, selectedRegion === option ? styles.filterChipActive : undefined]}
                    onPress={() => setSelectedRegion(option)}
                  >
                    <Text
                      style={[styles.filterChipText, selectedRegion === option ? styles.filterChipTextActive : undefined]}
                    >
                      {option}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                <Pressable
                  style={[styles.filterChip, selectedAreaId === 'All' ? styles.filterChipActive : undefined]}
                  onPress={() => setSelectedAreaId('All')}
                >
                  <Text
                    style={[styles.filterChipText, selectedAreaId === 'All' ? styles.filterChipTextActive : undefined]}
                  >
                    All Areas
                  </Text>
                </Pressable>
                {barAreas.map((area) => (
                  <Pressable
                    key={area.id}
                    style={[styles.filterChip, selectedAreaId === String(area.id) ? styles.filterChipActive : undefined]}
                    onPress={() => setSelectedAreaId(String(area.id))}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        selectedAreaId === String(area.id) ? styles.filterChipTextActive : undefined,
                      ]}
                    >
                      {area.name}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          <Pressable style={styles.refreshLink} onPress={onRefresh}>
            <Text style={styles.refreshLinkText}>{isRefreshing ? 'Refreshing...' : 'Refresh inventory'}</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>
          {bottles.length} assignment{bottles.length === 1 ? '' : 's'} matched
        </Text>
        {processingSummary ? <Text style={styles.helperText}>{processingSummary}</Text> : null}

        <FlatList
          data={bottles}
          keyExtractor={(item) => String(item.assignment_id)}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews
          renderItem={({ item }) => (
            <InventoryBottleRow
              item={item}
              styles={styles}
              theme={theme}
              navigation={navigation}
              stockUpdatingAssignmentId={stockUpdatingAssignmentId}
              onAdjustBottleStock={onAdjustBottleStock}
              onViewBottle={onViewBottle}
              onEditBottle={onEditBottle}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>{totalBottleCount === 0 ? 'No bottles yet' : 'No bottles found'}</Text>
              <Text style={styles.emptySubtitle}>
                {totalBottleCount === 0
                  ? 'Add your first bottle to start tracking stock.'
                  : hasFilters
                    ? 'Try a different search or filter.'
                    : 'Nothing is ready to display yet.'}
              </Text>
            </View>
          }
        />
      </View>
    </SafeAreaView>
  );
}

export function BottleDetailScreen({
  navigation,
  styles,
  theme,
  bottle,
  bottleSources,
  onEditBottle,
  formatCurrency,
  onOpenSource,
}: BottleDetailScreenProps) {
  if (!bottle) {
    return (
      <SafeAreaView style={styles.screenSafeArea}>
        <ScrollView contentContainerStyle={styles.screenContent}>
          <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Bottle details" title="Unavailable" />
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>Bottle not available</Text>
            <Text style={styles.emptySubtitle}>This bottle could not be loaded. Return to Inventory and try again.</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const sources = bottleSources(bottle);
  const detailSections = buildBottleDisplaySections(bottle, formatCurrency).filter((section) => section.title !== 'Summary');

  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Bottle details" title={bottle.name} />

        <BottleImageView
          uri={bottle.image_uri}
          theme={theme}
          containerStyle={styles.expandedBottleImage}
          imageStyle={styles.bottleImageFill}
          resizeMode="contain"
          placeholderLabel="No bottle image yet"
        />

        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Location and stock</Text>
          <Text style={styles.helperText}>
            {bottle.bar_area_name} · {bottle.stock_on_hand} in stock
          </Text>
          <Text style={styles.helperText}>
            {bottle.country || 'Country not set'} · {bottle.region || 'Region not set'}
          </Text>
          {bottle.review_status === 'needs_review' ? (
            <View style={styles.feedbackWarnCard}>
              <Text style={styles.feedbackWarnText}>
                This bottle needs review. Some imported or matched details may still be incomplete.
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Summary</Text>
          {bottle.distillery_name ? <Text style={styles.helperText}>Distillery: {bottle.distillery_name}</Text> : null}
          <Text style={styles.helperText}>ABV: {bottle.abv === null ? 'Not set' : `${bottle.abv}%`}</Text>
          <Text style={styles.helperText}>Peated: {bottle.peated ? 'Yes' : 'No'}</Text>
          <Text style={styles.helperText}>Barrel: {bottle.barrel_info || 'Not set'}</Text>
        </View>

        {detailSections.map((section) => (
          <ExpandableInfoCard
            key={section.title}
            title={section.title}
            body={section.expandedSections.map((item) => item.body).join(' ')}
            theme={theme}
            compactBullets={section.compactBullets}
            expandedSections={section.expandedSections}
          />
        ))}
        {sources.length > 0 ? (
          <View style={styles.detailSectionCard}>
            <Text style={styles.detailSectionTitle}>Sources</Text>
            <View style={styles.lookupSources}>
              {sources.map((url) => (
                <Pressable key={url} onPress={() => onOpenSource(url)}>
                  <Text style={styles.lookupSourceLink}>{url}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <Pressable
          style={styles.primaryButtonWide}
          onPress={() => {
            onEditBottle(bottle.id);
            navigation.navigate('AddBottle');
          }}
        >
          <Text style={styles.primaryButtonText}>Edit bottle</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

export function AddBottleScreen({
  navigation,
  styles,
  theme,
  formState,
  barAreas,
  ocrState,
  matchState,
  uiState,
  asyncState,
  lookupApiKey,
  onChangeName,
  onChangeDistilleryName,
  onChangeCountry,
  onChangeRegion,
  onChangeTillPrice,
  onChangeWholesalePrice,
  onChangeBarrelInfo,
  onChangeAbv,
  onTogglePeated,
  onToggleArea,
  onChangeAreaStock,
  onPickImage,
  onOnlineLookup,
  onEnrichFromFields,
  onApplyOcrSuggestion,
  onSaveBottle,
  onDeleteBottle,
  onOpenSource,
}: AddBottleScreenProps) {
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader
          navigation={navigation}
          styles={styles}
          eyebrow={formState.id === null ? 'New bottle' : 'Edit bottle'}
          title={formState.id === null ? 'Add whisky to inventory' : formState.name}
        />

        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Bottle image</Text>
          <BottleImageView
            uri={formState.imageUri}
            theme={theme}
            containerStyle={styles.formImagePreview}
            imageStyle={styles.bottleImageFill}
            resizeMode="contain"
            placeholderLabel="No bottle image yet"
          />

          <View style={styles.imageActionRow}>
            <Pressable style={styles.primaryButton} onPress={() => onPickImage('camera')} disabled={asyncState.isPickingImage}>
              <Text style={styles.primaryButtonText}>Take photo</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => onPickImage('library')} disabled={asyncState.isPickingImage}>
              <Text style={styles.secondaryButtonText}>Choose photo</Text>
            </Pressable>
            <Pressable
              style={styles.secondaryButton}
              onPress={() => {
                if (lookupApiKey.trim() === '') {
                  navigation.navigate('Settings');
                  return;
                }
                void onOnlineLookup();
              }}
              disabled={asyncState.isLookupLoading}
            >
              <Text style={styles.secondaryButtonText}>
                {asyncState.isLookupLoading ? 'Checking online...' : 'Online match'}
              </Text>
            </Pressable>
          </View>
          <Pressable
            style={styles.secondaryButtonWide}
            onPress={() => {
              void onEnrichFromFields();
            }}
            disabled={asyncState.isLookupLoading}
          >
            <Text style={styles.secondaryButtonText}>
              {asyncState.isLookupLoading ? 'Enriching...' : 'Enrich from fields'}
            </Text>
          </Pressable>

          {asyncState.isOcrLoading ? (
            <View style={styles.ocrBanner}>
              <ActivityIndicator size="small" color={theme.accentContrast} />
              <Text style={styles.ocrBannerText}>Reading label text from the bottle image...</Text>
            </View>
          ) : null}
          {uiState.errorMessage ? (
            <View style={styles.feedbackErrorCard}>
              <Text style={styles.feedbackErrorText}>{uiState.errorMessage}</Text>
            </View>
          ) : null}
          {uiState.successMessage ? (
            <View style={styles.feedbackSuccessCard}>
              <Text style={styles.feedbackSuccessText}>{uiState.successMessage}</Text>
            </View>
          ) : null}
          {!asyncState.isOcrLoading && (ocrState.suggestedName || ocrState.suggestedRegion) ? (
            <View style={styles.ocrResults}>
              <Text style={styles.ocrResultsTitle}>OCR suggestions</Text>
              <View style={styles.suggestionRow}>
                {ocrState.suggestedName ? (
                  <Pressable style={styles.suggestionChip} onPress={() => onApplyOcrSuggestion('name')}>
                    <Text style={styles.suggestionLabel}>Name</Text>
                    <Text style={styles.suggestionValue}>{ocrState.suggestedName}</Text>
                  </Pressable>
                ) : null}
                {ocrState.suggestedRegion ? (
                  <Pressable style={styles.suggestionChip} onPress={() => onApplyOcrSuggestion('region')}>
                    <Text style={styles.suggestionLabel}>Region</Text>
                    <Text style={styles.suggestionValue}>{ocrState.suggestedRegion}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}
          {matchState.result ? (
            <View style={styles.lookupPanel}>
              <Text style={styles.ocrResultsTitle}>Online bottle lookup</Text>
              <Text style={styles.lookupHeadline}>{matchState.result.bottleName || 'No bottle name found'}</Text>
              <Text style={styles.ocrResultsText}>
                {[matchState.result.country, matchState.result.region, matchState.result.distillery].filter(Boolean).join(' · ')}
              </Text>
              {matchState.result.sourceUrls.length > 0 ? (
                <View style={styles.lookupSources}>
                  {matchState.result.sourceUrls.map((url) => (
                    <Pressable key={url} onPress={() => onOpenSource(url)}>
                      <Text style={styles.lookupSourceLink}>{url}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        <Text style={styles.fieldLabel}>Bottle name</Text>
        <TextInput style={styles.textInput} value={formState.name} onChangeText={onChangeName} placeholder="Lagavulin 16" placeholderTextColor={theme.placeholder} />

        <Text style={styles.fieldLabel}>Distillery</Text>
        <TextInput
          style={styles.textInput}
          value={formState.distilleryName}
          onChangeText={onChangeDistilleryName}
          placeholder="Lagavulin"
          placeholderTextColor={theme.placeholder}
        />

        <View style={styles.priceRow}>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>Country</Text>
            <TextInput style={styles.textInput} value={formState.country} onChangeText={onChangeCountry} placeholder="Scotland" placeholderTextColor={theme.placeholder} />
          </View>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>Region</Text>
            <TextInput style={styles.textInput} value={formState.region} onChangeText={onChangeRegion} placeholder="Islay" placeholderTextColor={theme.placeholder} />
          </View>
        </View>

        <View style={styles.priceRow}>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>ABV</Text>
            <TextInput style={styles.textInput} value={formState.abv} onChangeText={onChangeAbv} keyboardType="decimal-pad" placeholder="46.0" placeholderTextColor={theme.placeholder} />
          </View>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>Barrel info</Text>
            <TextInput style={styles.textInput} value={formState.barrelInfo} onChangeText={onChangeBarrelInfo} placeholder="Sherry cask" placeholderTextColor={theme.placeholder} />
          </View>
        </View>

        <Pressable style={styles.secondaryButton} onPress={onTogglePeated}>
          <Text style={styles.secondaryButtonText}>{formState.peated ? 'Peated' : 'Not peated'}</Text>
        </Pressable>

        <Text style={styles.sectionTitle}>Bar areas and stock</Text>
        {barAreas.map((area) => {
          const assignment = formState.areaStocks.find((item) => item.areaId === String(area.id));
          const isSelected = Boolean(assignment);
          return (
            <View key={area.id} style={styles.areaAssignmentCard}>
              <Pressable
                style={[styles.filterChip, isSelected ? styles.filterChipActive : undefined]}
                onPress={() => onToggleArea(String(area.id))}
              >
                <Text style={[styles.filterChipText, isSelected ? styles.filterChipTextActive : undefined]}>{area.name}</Text>
              </Pressable>
              {isSelected ? (
                <TextInput
                  style={styles.areaStockInput}
                  value={assignment?.stockOnHand ?? ''}
                  onChangeText={(value) => onChangeAreaStock(String(area.id), value)}
                  keyboardType="number-pad"
                  placeholder="Stock"
                  placeholderTextColor={theme.placeholder}
                />
              ) : null}
            </View>
          );
        })}

        <View style={styles.priceRow}>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>Price in till</Text>
            <TextInput style={styles.textInput} value={formState.tillPrice} onChangeText={onChangeTillPrice} keyboardType="decimal-pad" placeholder="18.00" placeholderTextColor={theme.placeholder} />
          </View>
          <View style={styles.priceColumn}>
            <Text style={styles.fieldLabel}>Wholesale price</Text>
            <TextInput style={styles.textInput} value={formState.wholesalePrice} onChangeText={onChangeWholesalePrice} keyboardType="decimal-pad" placeholder="9.50" placeholderTextColor={theme.placeholder} />
          </View>
        </View>

        <View style={styles.modalActions}>
          {formState.id !== null ? (
            <Pressable
              style={styles.destructiveButton}
              onPress={async () => {
                const deleted = await onDeleteBottle();
                if (deleted) {
                  navigation.navigate('Inventory');
                }
              }}
            >
              <Text style={styles.destructiveButtonText}>Delete</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={styles.primaryButtonWide}
            onPress={async () => {
              const saved = await onSaveBottle();
              if (saved) {
                navigation.navigate('Inventory');
              }
            }}
            disabled={asyncState.isSaving}
          >
            <Text style={styles.primaryButtonText}>{asyncState.isSaving ? 'Saving...' : 'Save bottle'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function ManageAreasScreen({ navigation, styles, theme, barAreas, bottles, newAreaName, setNewAreaName, onSaveArea }: ManageAreasScreenProps) {
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Bar setup" title="Manage bar areas" />
        <Text style={styles.fieldLabel}>New area</Text>
        <TextInput style={styles.textInput} value={newAreaName} onChangeText={setNewAreaName} placeholder="Top Shelf" placeholderTextColor={theme.placeholder} />
        <Pressable style={styles.primaryButtonWide} onPress={() => void onSaveArea()}>
          <Text style={styles.primaryButtonText}>Add bar area</Text>
        </Pressable>
        <Text style={styles.sectionTitle}>Current areas</Text>
        {barAreas.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No bar areas yet</Text>
            <Text style={styles.emptySubtitle}>Add your first reusable shelf or storage location.</Text>
          </View>
        ) : (
          barAreas.map((area) => (
            <View key={area.id} style={styles.areaCard}>
              <Text style={styles.areaName}>{area.name}</Text>
              <Text style={styles.areaMeta}>
                {bottles.filter((bottle) => bottle.bar_area_id === area.id).length} assignment rows
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

export function SettingsScreen({ navigation, styles, theme, lookupApiKey, setLookupApiKey, themeMode, setThemeMode, onSaveSettings, isSavingSettings }: SettingsScreenProps) {
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Preferences" title="Settings" />
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Theme mode</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {(['system', 'light', 'dark'] as ThemeMode[]).map((option) => (
              <Pressable key={option} style={[styles.filterChip, themeMode === option ? styles.filterChipActive : undefined]} onPress={() => setThemeMode(option)}>
                <Text style={[styles.filterChipText, themeMode === option ? styles.filterChipTextActive : undefined]}>{option}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>OpenAI API key</Text>
          <Text style={styles.helperText}>This key powers the online bottle lookup using image understanding plus web verification.</Text>
          <TextInput style={styles.textInput} value={lookupApiKey} onChangeText={setLookupApiKey} autoCapitalize="none" autoCorrect={false} placeholder="sk-..." placeholderTextColor={theme.placeholder} secureTextEntry />
          <Pressable style={styles.primaryButtonWide} onPress={() => void onSaveSettings()} disabled={isSavingSettings}>
            <Text style={styles.primaryButtonText}>{isSavingSettings ? 'Saving...' : 'Save settings'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function ImportExportScreen({ navigation, styles, onExport, onImport }: ImportExportScreenProps) {
  const [status, setStatus] = useState('');
  const [importMode, setImportMode] = useState<SpreadsheetImportEnrichmentMode>('import_only');
  const importOptions: SpreadsheetImportOptions = {
    enrichmentMode: importMode,
    preserveSpreadsheetName: true,
    replaceExistingImage: false,
  };
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Spreadsheet tools" title="Import / Export spreadsheet" />
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Export inventory</Text>
          <View style={styles.stackedActions}>
            <Pressable style={styles.primaryButtonWide} onPress={async () => { setStatus('Exporting CSV...'); setStatus(await onExport('csv')); }}>
              <Text style={styles.primaryButtonText}>Export CSV</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={async () => { setStatus('Exporting XLSX...'); setStatus(await onExport('xlsx')); }}>
              <Text style={styles.secondaryButtonText}>Export XLSX</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Import inventory</Text>
          <Text style={styles.helperText}>Import rows from CSV or XLSX. Existing bottles are updated when the name and bar area match.</Text>
          <Text style={styles.helperText}>Enrichment mode</Text>
          <View style={[styles.filterRow, { flexWrap: 'wrap' }]}>
            {([
              ['import_only', 'Import only'],
              ['enrich_missing', 'Enrich missing'],
              ['enrich_all', 'Enrich all'],
              ['images_only', 'Fetch images only'],
            ] as [SpreadsheetImportEnrichmentMode, string][]).map(([value, label]) => (
              <Pressable
                key={value}
                style={[styles.filterChip, importMode === value ? styles.filterChipActive : undefined]}
                onPress={() => setImportMode(value)}
              >
                <Text style={[styles.filterChipText, importMode === value ? styles.filterChipTextActive : undefined]}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.primaryButtonWide} onPress={async () => { setStatus('Importing spreadsheet...'); setStatus(await onImport(importOptions)); }}>
            <Text style={styles.primaryButtonText}>Import spreadsheet</Text>
          </Pressable>
        </View>
        {status ? (
          <View style={styles.panelCard}>
            <Text style={styles.fieldLabel}>Status</Text>
            <Text style={styles.helperText}>{status}</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export function StatsScreen({ navigation, styles, metrics, regionStats, areaStats, formatCurrency }: StatsScreenProps) {
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Overview" title="Stats" />
        <View style={styles.metricsRow}>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Labels</Text>
            <Text style={styles.metricValue}>{metrics.labels}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Stock units</Text>
            <Text style={styles.metricValue}>{metrics.stockUnits}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Till value</Text>
            <Text style={styles.metricValue}>{formatCurrency(metrics.retailValue)}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Wholesale</Text>
            <Text style={styles.metricValue}>{formatCurrency(metrics.wholesaleValue)}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Low stock</Text>
            <Text style={styles.metricValue}>{metrics.lowStockCount}</Text>
          </View>
        </View>
        <Text style={styles.sectionTitle}>By region</Text>
        {regionStats.map((item) => (
          <View key={item.label} style={styles.statRow}>
            <Text style={styles.statLabel}>{item.label}</Text>
            <Text style={styles.statValue}>{item.labels} labels · {item.stockUnits} stock</Text>
          </View>
        ))}
        <Text style={styles.sectionTitle}>By bar area</Text>
        {areaStats.map((item) => (
          <View key={item.label} style={styles.statRow}>
            <Text style={styles.statLabel}>{item.label}</Text>
            <Text style={styles.statValue}>{item.labels} labels · {item.stockUnits} stock</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

export function BatchCaptureScreen({
  navigation,
  styles,
  queuedCount,
  processingCount,
  readyCount,
  failedCount,
  isCapturing,
  onCapture,
}: BatchCaptureScreenProps) {
  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Batch tools" title="Batch Capture" />
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Queued photos</Text>
          <Text style={styles.metricValue}>{queuedCount}</Text>
          <Text style={styles.helperText}>Capture bottle photos now and let matching run in the background.</Text>
          <View style={styles.detailSummaryRow}>
            <View style={styles.detailSummaryBadge}>
              <Text style={styles.detailSummaryBadgeText}>{processingCount} processing</Text>
            </View>
            <View style={styles.detailSummaryBadge}>
              <Text style={styles.detailSummaryBadgeText}>{readyCount} ready</Text>
            </View>
            <View style={styles.detailSummaryBadge}>
              <Text style={styles.detailSummaryBadgeText}>{failedCount} failed</Text>
            </View>
          </View>
        </View>
        <View style={styles.stackedActions}>
          <Pressable style={styles.primaryButtonWide} onPress={() => void onCapture()} disabled={isCapturing}>
            <Text style={styles.primaryButtonText}>{isCapturing ? 'Capturing...' : 'Take photo'}</Text>
          </Pressable>
          <Pressable style={styles.secondaryButton} onPress={() => navigation.navigate('BatchReview')}>
            <Text style={styles.secondaryButtonText}>Finish batch and review</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function BatchReviewScreen({
  navigation,
  styles,
  theme,
  batchItems,
  barAreas,
  lookupApiKey,
  onRunBatchLookup,
  onUpdateBatchField,
  onToggleBatchArea,
  onSetBatchStatus,
  onDeleteBatchItem,
  onImportReviewedBatch,
  onOpenSource,
}: BatchReviewScreenProps) {
  const [expandedItems, setExpandedItems] = useState<Record<number, boolean>>({});

  return (
    <SafeAreaView style={styles.screenSafeArea}>
      <ScrollView contentContainerStyle={styles.screenContent}>
        <SecondaryHeader navigation={navigation} styles={styles} eyebrow="Batch tools" title="Batch Review" />
        <View style={styles.panelCard}>
          <Text style={styles.fieldLabel}>Ready to import</Text>
          <Text style={styles.helperText}>
            {batchItems.filter((item) => item.status === 'reviewed').length} approved of {batchItems.length} queued.
          </Text>
          <Pressable style={styles.primaryButtonWide} onPress={() => void onImportReviewedBatch()}>
            <Text style={styles.primaryButtonText}>Import approved items</Text>
          </Pressable>
        </View>

        {batchItems.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No batch items</Text>
            <Text style={styles.emptySubtitle}>Capture bottle photos first, then review them here.</Text>
          </View>
        ) : (
          batchItems.map((item) => (
            <View key={item.id} style={styles.panelCard}>
              <BottleImageView
                uri={item.imageUri}
                theme={theme}
                containerStyle={styles.formImagePreview}
                imageStyle={styles.bottleImageFill}
                resizeMode="contain"
                placeholderLabel="No bottle image"
              />
              <Text style={styles.fieldLabel}>{item.name || 'Untitled batch item'}</Text>
              <Text style={styles.helperText}>
                {new Date(item.createdAt).toLocaleString()} · {item.status}
              </Text>
              {item.processingError ? (
                <View style={styles.feedbackWarnCard}>
                  <Text style={styles.feedbackWarnText}>{item.processingError}</Text>
                </View>
              ) : null}
              <View style={styles.detailSummaryRow}>
                {item.region ? (
                  <View style={styles.detailSummaryBadge}>
                    <Text style={styles.detailSummaryBadgeText}>{item.region}</Text>
                  </View>
                ) : null}
                {item.distilleryName ? (
                  <View style={styles.detailSummaryBadge}>
                    <Text style={styles.detailSummaryBadgeText}>{item.distilleryName}</Text>
                  </View>
                ) : null}
                {item.lookupConfidence ? (
                  <View style={styles.detailSummaryBadge}>
                    <Text style={styles.detailSummaryBadgeText}>{item.lookupConfidence} confidence</Text>
                  </View>
                ) : null}
              </View>
              {item.historySummary || item.tastingNotes || item.productionNotes || item.interestingFacts ? (
                <Text style={styles.helperText}>
                  Auto-filled background details are ready and will carry into the bottle record.
                </Text>
              ) : null}
              <View style={styles.priceRow}>
                <View style={styles.priceColumn}>
                  <Text style={styles.fieldLabel}>Quantity</Text>
                  <TextInput
                    style={styles.textInput}
                    value={item.quantity}
                    onChangeText={(value) => onUpdateBatchField(item.id, 'quantity', value)}
                    keyboardType="number-pad"
                    placeholder="1"
                    placeholderTextColor={theme.placeholder}
                  />
                </View>
                <View style={styles.priceColumn}>
                  <Text style={styles.fieldLabel}>Till price</Text>
                  <TextInput
                    style={styles.textInput}
                    value={item.tillPrice}
                    onChangeText={(value) => onUpdateBatchField(item.id, 'tillPrice', value)}
                    keyboardType="decimal-pad"
                    placeholder="18.00"
                    placeholderTextColor={theme.placeholder}
                  />
                </View>
              </View>
              <View style={styles.priceRow}>
                <View style={styles.priceColumn}>
                  <Text style={styles.fieldLabel}>Wholesale</Text>
                  <TextInput
                    style={styles.textInput}
                    value={item.wholesalePrice}
                    onChangeText={(value) => onUpdateBatchField(item.id, 'wholesalePrice', value)}
                    keyboardType="decimal-pad"
                    placeholder="9.50"
                    placeholderTextColor={theme.placeholder}
                  />
                </View>
                <View style={styles.priceColumn}>
                  <Text style={styles.fieldLabel}>Peated</Text>
                  <Pressable style={styles.secondaryButton} onPress={() => onUpdateBatchField(item.id, 'peated', !item.peated)}>
                    <Text style={styles.secondaryButtonText}>{item.peated ? 'Peated' : 'Not peated'}</Text>
                  </Pressable>
                </View>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                {barAreas.map((area) => {
                  const isSelected = item.selectedAreaIds.includes(String(area.id));
                  return (
                    <Pressable
                      key={area.id}
                      style={[styles.filterChip, isSelected ? styles.filterChipActive : undefined]}
                      onPress={() => onToggleBatchArea(item.id, String(area.id))}
                    >
                      <Text style={[styles.filterChipText, isSelected ? styles.filterChipTextActive : undefined]}>{area.name}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Pressable
                style={styles.secondaryButton}
                onPress={() => {
                  setExpandedItems((current) => ({ ...current, [item.id]: !current[item.id] }));
                }}
              >
                <Text style={styles.secondaryButtonText}>
                  {expandedItems[item.id] ? 'Hide detected details' : 'Edit detected details'}
                </Text>
              </Pressable>

              {expandedItems[item.id] ? (
                <View>
                  <TextInput style={styles.textInput} value={item.name} onChangeText={(value) => onUpdateBatchField(item.id, 'name', value)} placeholder="Bottle name" placeholderTextColor={theme.placeholder} />
                  <View style={styles.priceRow}>
                    <View style={styles.priceColumn}>
                      <TextInput style={styles.textInput} value={item.country} onChangeText={(value) => onUpdateBatchField(item.id, 'country', value)} placeholder="Country" placeholderTextColor={theme.placeholder} />
                    </View>
                    <View style={styles.priceColumn}>
                      <TextInput style={styles.textInput} value={item.region} onChangeText={(value) => onUpdateBatchField(item.id, 'region', value)} placeholder="Region" placeholderTextColor={theme.placeholder} />
                    </View>
                  </View>
                  <View style={styles.priceRow}>
                    <View style={styles.priceColumn}>
                      <TextInput style={styles.textInput} value={item.abv} onChangeText={(value) => onUpdateBatchField(item.id, 'abv', value)} placeholder="ABV" placeholderTextColor={theme.placeholder} />
                    </View>
                    <View style={styles.priceColumn}>
                      <TextInput style={styles.textInput} value={item.barrelInfo} onChangeText={(value) => onUpdateBatchField(item.id, 'barrelInfo', value)} placeholder="Barrel info" placeholderTextColor={theme.placeholder} />
                    </View>
                  </View>
                </View>
              ) : null}

              <View style={styles.stackedActions}>
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => {
                    if (lookupApiKey.trim() !== '' || item.name.trim() !== '' || item.region.trim() !== '') {
                      void onRunBatchLookup(item.id);
                    }
                  }}
                >
                  <Text style={styles.secondaryButtonText}>Refresh match</Text>
                </Pressable>
              </View>

              {item.sourceUrls.length > 0 ? (
                <View style={styles.lookupSources}>
                  {item.sourceUrls.map((url) => (
                    <Pressable key={url} onPress={() => onOpenSource(url)}>
                      <Text style={styles.lookupSourceLink}>{url}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              <View style={styles.modalActions}>
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => onSetBatchStatus(item.id, 'reviewed')}
                  disabled={item.status === 'processing'}
                >
                  <Text style={styles.secondaryButtonText}>Approve</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => onSetBatchStatus(item.id, 'pending')}>
                  <Text style={styles.secondaryButtonText}>Skip</Text>
                </Pressable>
                <Pressable style={styles.destructiveButton} onPress={() => void onDeleteBatchItem(item.id)}>
                  <Text style={styles.destructiveButtonText}>Delete</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
