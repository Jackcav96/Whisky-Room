import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';

import { normalizeWorkbookForImport } from './importNormalization';
import type { Bottle, SpreadsheetImportResult, SpreadsheetRow } from './types';

export type SpreadsheetFormat = 'csv' | 'xlsx';

function buildWorkbook(rows: SpreadsheetRow[]) {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory');
  return { worksheet, workbook };
}

export function mapBottlesToSpreadsheetRows(bottles: Bottle[]): SpreadsheetRow[] {
  return bottles.map((bottle) => ({
    name: bottle.name,
    country: bottle.country,
    region: bottle.region,
    distillery_name: bottle.distillery_name,
    barrel_info: bottle.barrel_info,
    abv: bottle.abv ?? '',
    peated: bottle.peated ? 'yes' : 'no',
    history_summary: bottle.history_summary,
    tasting_notes: bottle.tasting_notes,
    production_notes: bottle.production_notes,
    interesting_facts: bottle.interesting_facts,
    lookup_confidence: bottle.lookup_confidence,
    lookup_sources_json: bottle.lookup_sources_json,
    stock_on_hand: bottle.stock_on_hand,
    bar_area_name: bottle.bar_area_name,
    till_price: bottle.till_price ?? '',
    wholesale_price: bottle.wholesale_price ?? '',
    image_uri: bottle.image_uri ?? '',
  }));
}

export async function exportSpreadsheet(rows: SpreadsheetRow[], format: SpreadsheetFormat) {
  const { worksheet, workbook } = buildWorkbook(rows);
  const extension = format === 'xlsx' ? 'xlsx' : 'csv';
  const filename = `whisky-inventory-${new Date().toISOString().slice(0, 10)}.${extension}`;
  const fileUri = `${FileSystem.cacheDirectory}${filename}`;

  if (format === 'xlsx') {
    const base64 = XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' });
    await FileSystem.writeAsStringAsync(fileUri, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } else {
    const csv = XLSX.utils.sheet_to_csv(worksheet);
    await FileSystem.writeAsStringAsync(fileUri, csv);
  }

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      dialogTitle: `Share ${filename}`,
      mimeType:
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv',
      UTI:
        format === 'xlsx'
          ? 'org.openxmlformats.spreadsheetml.sheet'
          : 'public.comma-separated-values-text',
    });
  }

  return fileUri;
}

export async function importSpreadsheetRows(): Promise<SpreadsheetImportResult> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: false,
    copyToCacheDirectory: true,
    type: [
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
  });

  if (result.canceled || result.assets.length === 0) {
    return {
      rows: [],
      selectedSheetName: '',
      sourceMode: 'template',
      warnings: [],
      skippedRows: [],
      sheetCandidates: [],
    };
  }

  const asset = result.assets[0];
  const lowerName = asset.name.toLowerCase();
  const isXlsx = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');

  const workbook = isXlsx
    ? XLSX.read(
        await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        }),
        { type: 'base64' }
      )
    : XLSX.read(await FileSystem.readAsStringAsync(asset.uri), { type: 'string' });

  return normalizeWorkbookForImport(workbook);
}
