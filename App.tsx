import { StatusBar } from 'expo-status-bar';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as SQLite from 'expo-sqlite';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

type Bottle = {
  id: number;
  name: string;
  region: string;
  stock_on_hand: number;
  bar_area_id: number;
  bar_area_name: string;
  till_price: number | null;
  wholesale_price: number | null;
  image_uri: string | null;
  created_at: string;
  updated_at: string;
};

type BarArea = {
  id: number;
  name: string;
  sort_order: number;
};

type BottleFormState = {
  id: number | null;
  name: string;
  region: string;
  stockOnHand: string;
  barAreaId: string;
  tillPrice: string;
  wholesalePrice: string;
  imageUri: string | null;
};

type OcrState = {
  loading: boolean;
  lines: string[];
};

const database = SQLite.openDatabaseSync('whisky-catalog.db');
const regionHints = [
  'Speyside',
  'Highland',
  'Lowland',
  'Campbeltown',
  'Islay',
  'Islands',
  'Scotland',
  'Scotch',
  'Japan',
  'Japanese',
  'Ireland',
  'Irish',
  'Bourbon',
  'Tennessee',
  'Rye',
  'Canadian',
  'India',
  'Taiwan',
  'Blended',
  'Single Malt',
];

const defaultFormState: BottleFormState = {
  id: null,
  name: '',
  region: '',
  stockOnHand: '1',
  barAreaId: '',
  tillPrice: '',
  wholesalePrice: '',
  imageUri: null,
};

function getTimestamp() {
  return new Date().toISOString();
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

function sanitizeOcrLines(lines: string[]) {
  return lines
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line, index, array) => line.length > 1 && array.indexOf(line) === index);
}

function inferOcrSuggestions(lines: string[]) {
  const cleanLines = sanitizeOcrLines(lines);
  const region =
    cleanLines.find((line) =>
      regionHints.some((hint) => line.toLowerCase().includes(hint.toLowerCase()))
    ) ?? '';

  const name =
    cleanLines.find((line) => {
      const normalized = line.toLowerCase();
      const isRegion = region !== '' && normalized === region.toLowerCase();
      const looksNumeric = /^[\d\s.%clmlyearsoldproof]+$/i.test(normalized);
      return !isRegion && !looksNumeric;
    }) ?? '';

  return { cleanLines, name, region };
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
      region TEXT NOT NULL DEFAULT '',
      stock_on_hand INTEGER NOT NULL DEFAULT 0,
      bar_area_id INTEGER NOT NULL,
      till_price REAL,
      wholesale_price REAL,
      image_uri TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (bar_area_id) REFERENCES bar_areas (id)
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
      bottles.name,
      bottles.region,
      bottles.stock_on_hand,
      bottles.bar_area_id,
      bar_areas.name AS bar_area_name,
      bottles.till_price,
      bottles.wholesale_price,
      bottles.image_uri,
      bottles.created_at,
      bottles.updated_at
    FROM bottles
    INNER JOIN bar_areas ON bar_areas.id = bottles.bar_area_id
    ORDER BY bottles.name COLLATE NOCASE ASC
  `);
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

  await FileSystem.copyAsync({
    from: uri,
    to: destination,
  });

  return destination;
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

function App() {
  const [isReady, setIsReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [bottles, setBottles] = useState<Bottle[]>([]);
  const [barAreas, setBarAreas] = useState<BarArea[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('All');
  const [selectedAreaId, setSelectedAreaId] = useState('All');
  const [stockFilter, setStockFilter] = useState<'all' | 'in' | 'out' | 'low'>('all');
  const [isBottleModalVisible, setIsBottleModalVisible] = useState(false);
  const [isAreaModalVisible, setIsAreaModalVisible] = useState(false);
  const [selectedBottle, setSelectedBottle] = useState<Bottle | null>(null);
  const [formState, setFormState] = useState<BottleFormState>(defaultFormState);
  const [newAreaName, setNewAreaName] = useState('');
  const [ocrState, setOcrState] = useState<OcrState>({ loading: false, lines: [] });

  async function loadData(showSpinner = false) {
    if (showSpinner) {
      setIsRefreshing(true);
    }

    try {
      const [areas, bottleRows] = await Promise.all([fetchBarAreas(), fetchBottles()]);
      setBarAreas(areas);
      setBottles(bottleRows);
    } finally {
      if (showSpinner) {
        setIsRefreshing(false);
      }
    }
  }

  useEffect(() => {
    let mounted = true;

    async function bootstrap() {
      await initializeDatabase();
      if (!mounted) {
        return;
      }

      await loadData();
      if (mounted) {
        setIsReady(true);
      }
    }

    bootstrap().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Unknown startup error';
      Alert.alert('Setup failed', message);
    });

    return () => {
      mounted = false;
    };
  }, []);

  const regionOptions = useMemo(() => {
    const values = bottles
      .map((bottle) => bottle.region.trim())
      .filter((region, index, array) => region !== '' && array.indexOf(region) === index)
      .sort((left, right) => left.localeCompare(right));

    return ['All', ...values];
  }, [bottles]);

  const filteredBottles = useMemo(() => {
    return bottles.filter((bottle) => {
      const query = searchQuery.trim().toLowerCase();
      const matchesQuery =
        query === '' ||
        bottle.name.toLowerCase().includes(query) ||
        bottle.region.toLowerCase().includes(query) ||
        bottle.bar_area_name.toLowerCase().includes(query);

      const matchesRegion = selectedRegion === 'All' || bottle.region === selectedRegion;
      const matchesArea = selectedAreaId === 'All' || String(bottle.bar_area_id) === selectedAreaId;
      const matchesStock =
        stockFilter === 'all' ||
        (stockFilter === 'in' && bottle.stock_on_hand > 0) ||
        (stockFilter === 'out' && bottle.stock_on_hand === 0) ||
        (stockFilter === 'low' && bottle.stock_on_hand <= 1);

      return matchesQuery && matchesRegion && matchesArea && matchesStock;
    });
  }, [bottles, searchQuery, selectedAreaId, selectedRegion, stockFilter]);

  const inventoryMetrics = useMemo(() => {
    return bottles.reduce(
      (accumulator, bottle) => {
        accumulator.labels += 1;
        accumulator.stockUnits += bottle.stock_on_hand;
        accumulator.retailValue += (bottle.till_price ?? 0) * bottle.stock_on_hand;
        accumulator.wholesaleValue += (bottle.wholesale_price ?? 0) * bottle.stock_on_hand;
        return accumulator;
      },
      { labels: 0, stockUnits: 0, retailValue: 0, wholesaleValue: 0 }
    );
  }, [bottles]);

  function resetFormState() {
    setFormState(defaultFormState);
    setSelectedBottle(null);
    setOcrState({ loading: false, lines: [] });
  }

  function openNewBottleModal() {
    resetFormState();
    if (barAreas.length > 0) {
      setFormState((current) => ({
        ...current,
        barAreaId: String(barAreas[0].id),
      }));
    }
    setIsBottleModalVisible(true);
  }

  function openEditBottleModal(bottle: Bottle) {
    setSelectedBottle(bottle);
    setFormState({
      id: bottle.id,
      name: bottle.name,
      region: bottle.region,
      stockOnHand: String(bottle.stock_on_hand),
      barAreaId: String(bottle.bar_area_id),
      tillPrice: bottle.till_price === null ? '' : bottle.till_price.toFixed(2),
      wholesalePrice: bottle.wholesale_price === null ? '' : bottle.wholesale_price.toFixed(2),
      imageUri: bottle.image_uri,
    });
    setOcrState({ loading: false, lines: [] });
    setIsBottleModalVisible(true);
  }

  async function runOcrOnImage(uri: string) {
    setOcrState({ loading: true, lines: [] });

    try {
      const lines = await recognizeBottleText(uri);
      const suggestions = inferOcrSuggestions(lines);

      setOcrState({ loading: false, lines: suggestions.cleanLines });
      setFormState((current) => ({
        ...current,
        imageUri: uri,
        name: current.name.trim() === '' ? suggestions.name : current.name,
        region: current.region.trim() === '' ? suggestions.region : current.region,
      }));
    } catch (error: unknown) {
      setOcrState({ loading: false, lines: [] });
      const message =
        error instanceof Error ? error.message : 'Text recognition could not read this image.';
      Alert.alert('OCR unavailable', message);
    }
  }

  async function handlePickImage(source: 'camera' | 'library') {
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Camera required', 'Camera permission is needed to photograph a bottle.');
          return;
        }
      } else {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Library required', 'Photo library permission is needed to choose an image.');
          return;
        }
      }

      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.8,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.8,
            });

      if (result.canceled || result.assets.length === 0) {
        return;
      }

      const pickedUri = result.assets[0].uri;
      setFormState((current) => ({ ...current, imageUri: pickedUri }));
      await runOcrOnImage(pickedUri);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Image capture failed.';
      Alert.alert('Image error', message);
    }
  }

  async function handleSaveArea() {
    const trimmedName = newAreaName.trim();
    if (trimmedName === '') {
      Alert.alert('Bar area missing', 'Enter a reusable bar location such as Back Bar or Top Shelf.');
      return;
    }

    try {
      const now = getTimestamp();
      const nextSortOrder = barAreas.length;
      const result = await database.runAsync(
        'INSERT INTO bar_areas (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)',
        [trimmedName, nextSortOrder, now, now]
      );

      setNewAreaName('');
      await loadData();
      setFormState((current) => ({
        ...current,
        barAreaId: current.barAreaId === '' ? String(result.lastInsertRowId) : current.barAreaId,
      }));
    } catch (error: unknown) {
      const message =
        error instanceof Error && error.message.includes('UNIQUE')
          ? 'That bar area already exists.'
          : error instanceof Error
            ? error.message
            : 'The bar area could not be saved.';
      Alert.alert('Bar area error', message);
    }
  }

  async function handleSaveBottle() {
    if (barAreas.length === 0) {
      Alert.alert('Add a bar area first', 'Create at least one area before saving a bottle.');
      return;
    }

    const trimmedName = formState.name.trim();
    if (trimmedName === '') {
      Alert.alert('Bottle name missing', 'Enter the whisky name before saving.');
      return;
    }

    const stockValue = Number.parseInt(formState.stockOnHand, 10);
    if (Number.isNaN(stockValue) || stockValue < 0) {
      Alert.alert('Invalid stock', 'Stock on hand must be a whole number of bottles.');
      return;
    }

    const tillPrice =
      formState.tillPrice.trim() === '' ? null : Number.parseFloat(formState.tillPrice);
    const wholesalePrice =
      formState.wholesalePrice.trim() === '' ? null : Number.parseFloat(formState.wholesalePrice);

    if ((tillPrice !== null && Number.isNaN(tillPrice)) || (wholesalePrice !== null && Number.isNaN(wholesalePrice))) {
      Alert.alert('Invalid price', 'Till and wholesale prices must be numeric values.');
      return;
    }

    setIsSaving(true);

    try {
      const now = getTimestamp();
      let imageUri = formState.imageUri;

      if (imageUri && !imageUri.startsWith(`${FileSystem.documentDirectory}bottles/`)) {
        imageUri = await persistImage(imageUri);
      }

      if (formState.id === null) {
        await database.runAsync(
          `
            INSERT INTO bottles (
              name,
              region,
              stock_on_hand,
              bar_area_id,
              till_price,
              wholesale_price,
              image_uri,
              created_at,
              updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            trimmedName,
            formState.region.trim(),
            stockValue,
            Number(formState.barAreaId),
            tillPrice,
            wholesalePrice,
            imageUri,
            now,
            now,
          ]
        );
      } else {
        await database.runAsync(
          `
            UPDATE bottles
            SET
              name = ?,
              region = ?,
              stock_on_hand = ?,
              bar_area_id = ?,
              till_price = ?,
              wholesale_price = ?,
              image_uri = ?,
              updated_at = ?
            WHERE id = ?
          `,
          [
            trimmedName,
            formState.region.trim(),
            stockValue,
            Number(formState.barAreaId),
            tillPrice,
            wholesalePrice,
            imageUri,
            now,
            formState.id,
          ]
        );
      }

      await loadData();
      setIsBottleModalVisible(false);
      resetFormState();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Bottle save failed.';
      Alert.alert('Save failed', message);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDeleteBottle() {
    if (selectedBottle === null) {
      return;
    }

    Alert.alert('Delete bottle?', `Remove ${selectedBottle.name} from the catalog?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await database.runAsync('DELETE FROM bottles WHERE id = ?', [selectedBottle.id]);
            await loadData();
            setIsBottleModalVisible(false);
            resetFormState();
          } catch (error: unknown) {
            const message = error instanceof Error ? error.message : 'Bottle delete failed.';
            Alert.alert('Delete failed', message);
          }
        },
      },
    ]);
  }

  if (!isReady) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color="#c86d35" />
        <Text style={styles.loadingText}>Preparing whisky catalog...</Text>
        <StatusBar style="dark" />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.container}>
        <FlatList
          data={filteredBottles}
          keyExtractor={(item) => String(item.id)}
          ListHeaderComponent={
            <View>
              <View style={styles.heroCard}>
                <Text style={styles.heroEyebrow}>Bar Inventory</Text>
                <Text style={styles.heroTitle}>Whisky collection catalog</Text>
                <Text style={styles.heroSubtitle}>
                  Capture bottles from the shelf, confirm OCR suggestions, and keep the catalog ready
                  for service.
                </Text>

                <View style={styles.heroActions}>
                  <Pressable style={styles.primaryButton} onPress={openNewBottleModal}>
                    <Text style={styles.primaryButtonText}>Add bottle</Text>
                  </Pressable>
                  <Pressable style={styles.secondaryButton} onPress={() => setIsAreaModalVisible(true)}>
                    <Text style={styles.secondaryButtonText}>Manage bar areas</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.metricsRow}>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Labels</Text>
                  <Text style={styles.metricValue}>{inventoryMetrics.labels}</Text>
                </View>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Stock units</Text>
                  <Text style={styles.metricValue}>{inventoryMetrics.stockUnits}</Text>
                </View>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Till value</Text>
                  <Text style={styles.metricValue}>{formatCurrency(inventoryMetrics.retailValue)}</Text>
                </View>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Wholesale</Text>
                  <Text style={styles.metricValue}>{formatCurrency(inventoryMetrics.wholesaleValue)}</Text>
                </View>
              </View>

              <View style={styles.filterPanel}>
                <TextInput
                  placeholder="Search by name, region, or bar area"
                  placeholderTextColor="#7f6b5f"
                  style={styles.searchInput}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {(['all', 'in', 'low', 'out'] as const).map((option) => (
                    <Pressable
                      key={option}
                      style={[
                        styles.filterChip,
                        stockFilter === option ? styles.filterChipActive : undefined,
                      ]}
                      onPress={() => setStockFilter(option)}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          stockFilter === option ? styles.filterChipTextActive : undefined,
                        ]}
                      >
                        {option === 'all'
                          ? 'All stock'
                          : option === 'in'
                            ? 'In stock'
                            : option === 'low'
                              ? 'Low stock'
                              : 'Out of stock'}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {regionOptions.map((option) => (
                    <Pressable
                      key={option}
                      style={[
                        styles.filterChip,
                        selectedRegion === option ? styles.filterChipActive : undefined,
                      ]}
                      onPress={() => setSelectedRegion(option)}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          selectedRegion === option ? styles.filterChipTextActive : undefined,
                        ]}
                      >
                        {option}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  <Pressable
                    style={[
                      styles.filterChip,
                      selectedAreaId === 'All' ? styles.filterChipActive : undefined,
                    ]}
                    onPress={() => setSelectedAreaId('All')}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        selectedAreaId === 'All' ? styles.filterChipTextActive : undefined,
                      ]}
                    >
                      All areas
                    </Text>
                  </Pressable>
                  {barAreas.map((area) => (
                    <Pressable
                      key={area.id}
                      style={[
                        styles.filterChip,
                        selectedAreaId === String(area.id) ? styles.filterChipActive : undefined,
                      ]}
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

                <Pressable style={styles.refreshLink} onPress={() => loadData(true)}>
                  <Text style={styles.refreshLinkText}>
                    {isRefreshing ? 'Refreshing...' : 'Refresh inventory'}
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.sectionTitle}>
                {filteredBottles.length} bottle{filteredBottles.length === 1 ? '' : 's'} matched
              </Text>
            </View>
          }
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <Pressable style={styles.bottleCard} onPress={() => openEditBottleModal(item)}>
              {item.image_uri ? (
                <Image source={{ uri: item.image_uri }} style={styles.bottleImage} />
              ) : (
                <View style={[styles.bottleImage, styles.bottleImagePlaceholder]}>
                  <Text style={styles.placeholderInitial}>{item.name.slice(0, 1).toUpperCase()}</Text>
                </View>
              )}

              <View style={styles.bottleDetails}>
                <View style={styles.bottleHeaderRow}>
                  <Text style={styles.bottleName}>{item.name}</Text>
                  <Text
                    style={[
                      styles.stockPill,
                      item.stock_on_hand === 0
                        ? styles.stockPillEmpty
                        : item.stock_on_hand <= 1
                          ? styles.stockPillLow
                          : styles.stockPillHealthy,
                    ]}
                  >
                    {item.stock_on_hand} on hand
                  </Text>
                </View>

                <Text style={styles.bottleMeta}>
                  {item.region || 'Region not set'} · {item.bar_area_name}
                </Text>
                <Text style={styles.bottleMeta}>
                  Till {formatCurrency(item.till_price)} · Wholesale {formatCurrency(item.wholesale_price)}
                </Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No bottles match these filters</Text>
              <Text style={styles.emptySubtitle}>
                Add your first bottle or widen the search to see the full catalog.
              </Text>
            </View>
          }
        />
      </View>

      <Modal visible={isBottleModalVisible} animationType="slide" onRequestClose={() => setIsBottleModalVisible(false)}>
        <SafeAreaView style={styles.modalSurface}>
          <ScrollView contentContainerStyle={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalEyebrow}>
                  {formState.id === null ? 'New bottle' : 'Edit bottle'}
                </Text>
                <Text style={styles.modalTitle}>
                  {formState.id === null ? 'Add whisky to catalog' : formState.name}
                </Text>
              </View>
              <Pressable onPress={() => setIsBottleModalVisible(false)}>
                <Text style={styles.closeLink}>Close</Text>
              </Pressable>
            </View>

            <View style={styles.capturePanel}>
              <Text style={styles.fieldLabel}>Bottle image</Text>
              {formState.imageUri ? (
                <Image source={{ uri: formState.imageUri }} style={styles.formImagePreview} />
              ) : (
                <View style={styles.formImagePlaceholder}>
                  <Text style={styles.formImagePlaceholderText}>No bottle image yet</Text>
                </View>
              )}

              <View style={styles.imageActionRow}>
                <Pressable style={styles.primaryButton} onPress={() => handlePickImage('camera')}>
                  <Text style={styles.primaryButtonText}>Take photo</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => handlePickImage('library')}>
                  <Text style={styles.secondaryButtonText}>Choose photo</Text>
                </Pressable>
              </View>

              {ocrState.loading ? (
                <View style={styles.ocrBanner}>
                  <ActivityIndicator size="small" color="#fff7ef" />
                  <Text style={styles.ocrBannerText}>Reading label text from the bottle image...</Text>
                </View>
              ) : ocrState.lines.length > 0 ? (
                <View style={styles.ocrResults}>
                  <Text style={styles.ocrResultsTitle}>OCR suggestions</Text>
                  <Text style={styles.ocrResultsText}>{ocrState.lines.slice(0, 6).join(' · ')}</Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.fieldLabel}>Bottle name</Text>
            <TextInput
              style={styles.textInput}
              value={formState.name}
              onChangeText={(value) => setFormState((current) => ({ ...current, name: value }))}
              placeholder="Lagavulin 16"
              placeholderTextColor="#8a7668"
            />

            <Text style={styles.fieldLabel}>Region</Text>
            <TextInput
              style={styles.textInput}
              value={formState.region}
              onChangeText={(value) => setFormState((current) => ({ ...current, region: value }))}
              placeholder="Islay"
              placeholderTextColor="#8a7668"
            />

            <Text style={styles.fieldLabel}>Stock on hand</Text>
            <TextInput
              style={styles.textInput}
              value={formState.stockOnHand}
              onChangeText={(value) => setFormState((current) => ({ ...current, stockOnHand: value }))}
              keyboardType="number-pad"
              placeholder="1"
              placeholderTextColor="#8a7668"
            />

            <Text style={styles.fieldLabel}>Area in bar</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {barAreas.map((area) => (
                <Pressable
                  key={area.id}
                  style={[
                    styles.filterChip,
                    formState.barAreaId === String(area.id) ? styles.filterChipActive : undefined,
                  ]}
                  onPress={() =>
                    setFormState((current) => ({
                      ...current,
                      barAreaId: String(area.id),
                    }))
                  }
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      formState.barAreaId === String(area.id) ? styles.filterChipTextActive : undefined,
                    ]}
                  >
                    {area.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.priceRow}>
              <View style={styles.priceColumn}>
                <Text style={styles.fieldLabel}>Price in till</Text>
                <TextInput
                  style={styles.textInput}
                  value={formState.tillPrice}
                  onChangeText={(value) => setFormState((current) => ({ ...current, tillPrice: value }))}
                  keyboardType="decimal-pad"
                  placeholder="18.00"
                  placeholderTextColor="#8a7668"
                />
              </View>

              <View style={styles.priceColumn}>
                <Text style={styles.fieldLabel}>Wholesale price</Text>
                <TextInput
                  style={styles.textInput}
                  value={formState.wholesalePrice}
                  onChangeText={(value) => setFormState((current) => ({ ...current, wholesalePrice: value }))}
                  keyboardType="decimal-pad"
                  placeholder="9.50"
                  placeholderTextColor="#8a7668"
                />
              </View>
            </View>

            <View style={styles.modalActions}>
              {formState.id !== null ? (
                <Pressable style={styles.destructiveButton} onPress={handleDeleteBottle}>
                  <Text style={styles.destructiveButtonText}>Delete</Text>
                </Pressable>
              ) : null}

              <Pressable style={styles.primaryButtonWide} onPress={handleSaveBottle} disabled={isSaving}>
                <Text style={styles.primaryButtonText}>{isSaving ? 'Saving...' : 'Save bottle'}</Text>
              </Pressable>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <Modal visible={isAreaModalVisible} animationType="slide" onRequestClose={() => setIsAreaModalVisible(false)}>
        <SafeAreaView style={styles.modalSurface}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalEyebrow}>Bar setup</Text>
                <Text style={styles.modalTitle}>Manage bar areas</Text>
              </View>
              <Pressable onPress={() => setIsAreaModalVisible(false)}>
                <Text style={styles.closeLink}>Close</Text>
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>New area</Text>
            <TextInput
              style={styles.textInput}
              value={newAreaName}
              onChangeText={setNewAreaName}
              placeholder="Top Shelf"
              placeholderTextColor="#8a7668"
            />
            <Pressable style={styles.primaryButtonWide} onPress={handleSaveArea}>
              <Text style={styles.primaryButtonText}>Add bar area</Text>
            </Pressable>

            <Text style={styles.sectionTitle}>Current areas</Text>
            {barAreas.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyTitle}>No bar areas yet</Text>
                <Text style={styles.emptySubtitle}>Add your first reusable shelf or storage location.</Text>
              </View>
            ) : (
              <ScrollView>
                {barAreas.map((area) => (
                  <View key={area.id} style={styles.areaCard}>
                    <Text style={styles.areaName}>{area.name}</Text>
                    <Text style={styles.areaMeta}>
                      {
                        bottles.filter((bottle) => bottle.bar_area_id === area.id).length
                      }{' '}
                      bottle assignments
                    </Text>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f4ecdf',
  },
  container: {
    flex: 1,
  },
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#f4ecdf',
  },
  loadingText: {
    color: '#69452c',
    fontSize: 16,
    fontWeight: '600',
  },
  listContent: {
    padding: 18,
    paddingBottom: 40,
    gap: 14,
  },
  heroCard: {
    backgroundColor: '#2b1d17',
    borderRadius: 28,
    padding: 22,
    marginBottom: 16,
  },
  heroEyebrow: {
    color: '#f4c58c',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  heroTitle: {
    color: '#fff8f2',
    fontSize: 31,
    fontWeight: '800',
    marginTop: 6,
  },
  heroSubtitle: {
    color: '#e9d7ca',
    fontSize: 15,
    lineHeight: 22,
    marginTop: 10,
  },
  heroActions: {
    flexDirection: Platform.select({ default: 'column', ios: 'row', android: 'row' }),
    gap: 10,
    marginTop: 18,
  },
  primaryButton: {
    backgroundColor: '#c86d35',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonWide: {
    backgroundColor: '#c86d35',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  primaryButtonText: {
    color: '#fffaf6',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryButton: {
    backgroundColor: '#efe5d6',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    color: '#5f3d29',
    fontSize: 15,
    fontWeight: '700',
  },
  destructiveButton: {
    backgroundColor: '#4a2015',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  destructiveButtonText: {
    color: '#fff0eb',
    fontSize: 15,
    fontWeight: '700',
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  metricCard: {
    flexBasis: '48%',
    backgroundColor: '#fffaf4',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2d1bf',
  },
  metricLabel: {
    color: '#8a654c',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  metricValue: {
    color: '#2b1d17',
    fontSize: 22,
    fontWeight: '800',
    marginTop: 8,
  },
  filterPanel: {
    backgroundColor: '#f8f1e7',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5d6c7',
    marginBottom: 18,
  },
  searchInput: {
    backgroundColor: '#fffdf9',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#dbcab8',
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: '#2b1d17',
  },
  filterRow: {
    gap: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  filterChip: {
    backgroundColor: '#efe0cf',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  filterChipActive: {
    backgroundColor: '#6d3e25',
  },
  filterChipText: {
    color: '#6d4d38',
    fontSize: 14,
    fontWeight: '700',
  },
  filterChipTextActive: {
    color: '#fff8f1',
  },
  refreshLink: {
    alignSelf: 'flex-start',
  },
  refreshLinkText: {
    color: '#9c5227',
    fontWeight: '700',
  },
  sectionTitle: {
    color: '#2b1d17',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 12,
  },
  bottleCard: {
    flexDirection: 'row',
    gap: 14,
    backgroundColor: '#fffaf4',
    borderRadius: 22,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#ead8c6',
  },
  bottleImage: {
    width: 82,
    height: 112,
    borderRadius: 18,
    backgroundColor: '#d8c0a8',
  },
  bottleImagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#d1b59a',
  },
  placeholderInitial: {
    color: '#fffaf4',
    fontSize: 30,
    fontWeight: '800',
  },
  bottleDetails: {
    flex: 1,
    justifyContent: 'center',
    gap: 8,
  },
  bottleHeaderRow: {
    gap: 8,
  },
  bottleName: {
    color: '#27160f',
    fontSize: 20,
    fontWeight: '800',
  },
  bottleMeta: {
    color: '#705442',
    fontSize: 14,
    lineHeight: 20,
  },
  stockPill: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    overflow: 'hidden',
    fontSize: 12,
    fontWeight: '800',
  },
  stockPillHealthy: {
    color: '#1f5630',
    backgroundColor: '#d3ebd8',
  },
  stockPillLow: {
    color: '#6c4500',
    backgroundColor: '#f0dfb8',
  },
  stockPillEmpty: {
    color: '#822f1d',
    backgroundColor: '#f4d3c7',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: '#fffaf4',
    borderWidth: 1,
    borderColor: '#ead8c6',
    padding: 26,
  },
  emptyTitle: {
    color: '#2b1d17',
    fontSize: 19,
    fontWeight: '800',
  },
  emptySubtitle: {
    color: '#7b6457',
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
  },
  modalSurface: {
    flex: 1,
    backgroundColor: '#f8efe3',
  },
  modalContent: {
    padding: 20,
    paddingBottom: 36,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  modalEyebrow: {
    color: '#9b6b46',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  modalTitle: {
    color: '#2b1d17',
    fontSize: 28,
    fontWeight: '800',
    marginTop: 6,
    maxWidth: '88%',
  },
  closeLink: {
    color: '#9c5227',
    fontSize: 16,
    fontWeight: '700',
  },
  capturePanel: {
    backgroundColor: '#fff7ee',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: '#ebdac6',
    gap: 12,
  },
  formImagePreview: {
    width: '100%',
    height: 240,
    borderRadius: 18,
    backgroundColor: '#ccb197',
  },
  formImagePlaceholder: {
    width: '100%',
    height: 180,
    borderRadius: 18,
    backgroundColor: '#e7d7c4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  formImagePlaceholderText: {
    color: '#7b6457',
    fontSize: 15,
    fontWeight: '600',
  },
  imageActionRow: {
    flexDirection: Platform.select({ default: 'column', ios: 'row', android: 'row' }),
    gap: 10,
  },
  ocrBanner: {
    backgroundColor: '#6d3e25',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  ocrBannerText: {
    color: '#fff7ef',
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
  },
  ocrResults: {
    backgroundColor: '#f4e2cd',
    borderRadius: 16,
    padding: 14,
  },
  ocrResultsTitle: {
    color: '#6c472f',
    fontSize: 13,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.9,
  },
  ocrResultsText: {
    color: '#5e4637',
    fontSize: 14,
    marginTop: 6,
    lineHeight: 20,
  },
  fieldLabel: {
    color: '#5f4331',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },
  textInput: {
    backgroundColor: '#fffdf9',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#decbb7',
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: '#2b1d17',
    marginBottom: 4,
  },
  priceRow: {
    flexDirection: 'row',
    gap: 12,
  },
  priceColumn: {
    flex: 1,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 10,
    marginBottom: 18,
  },
  areaCard: {
    backgroundColor: '#fff9f3',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#ead8c6',
    padding: 16,
    marginBottom: 10,
  },
  areaName: {
    color: '#2b1d17',
    fontSize: 18,
    fontWeight: '800',
  },
  areaMeta: {
    color: '#7b6457',
    fontSize: 14,
    marginTop: 6,
  },
});

export default App;
