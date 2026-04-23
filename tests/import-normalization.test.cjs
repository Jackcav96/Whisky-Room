const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const {
  normalizeWorkbookForImport,
  templateSpreadsheetHeaders,
} = require('../.test-dist/importNormalization.js');

function workbookFromRows(sheetName, rows) {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  return workbook;
}

test('template import path stays intact', () => {
  const workbook = workbookFromRows('Inventory', [
    templateSpreadsheetHeaders,
    ['Lagavulin 16', 'Scotland', 'Islay', 'Lagavulin', 'Ex-bourbon', '43', 'yes', 'Classic', '', '', '', 'high', '[]', '2', 'Back Bar', '180', '120', ''],
  ]);

  const result = normalizeWorkbookForImport(workbook);

  assert.equal(result.sourceMode, 'template');
  assert.equal(result.selectedSheetName, 'Inventory');
  assert.equal(result.rows[0].name, 'Lagavulin 16');
  assert.equal(result.rows[0].bar_area_name, 'Back Bar');
  assert.equal(result.warnings.length, 0);
});

test('partner import maps alternate spreadsheet into internal schema', () => {
  const workbook = workbookFromRows('Partner Sheet', [
    ['Distillery', 'IB/OB', 'Percent', 'Bottle size', 'Expression', 'Total', 'Sale Price', 'Cost', 'Reference'],
    ['Springbank', 'OB', '46%', '700ml', '10 Year Old', '3', '$149.00', '$102.50', 'Core range'],
  ]);

  const result = normalizeWorkbookForImport(workbook);
  const row = result.rows[0];

  assert.equal(result.sourceMode, 'partner_compatible');
  assert.equal(row.name, 'Springbank 10 Year Old');
  assert.equal(row.distillery_name, 'Springbank');
  assert.equal(row.barrel_info, 'Bottle size: 700ml');
  assert.equal(row.production_notes, 'IB/OB: OB');
  assert.equal(row.abv, 46);
  assert.equal(row.stock_on_hand, 3);
  assert.equal(row.till_price, 149);
  assert.equal(row.wholesale_price, 102.5);
});

test('partner import preserves independent bottling metadata for enrichment queries', () => {
  const workbook = workbookFromRows('Independent Bottlings', [
    ['Bottler', 'Distillery', 'Expression', 'Age', 'Vintage', 'Cask No', 'Cask Type', 'Percent', 'Total'],
    ['Signatory', 'Caol Ila', 'Single Cask', '12 Year Old', '2010', '12345', 'Oloroso sherry butt', '57.1%', '1'],
  ]);

  const result = normalizeWorkbookForImport(workbook);
  const row = result.rows[0];

  assert.equal(row.name, 'Caol Ila Single Cask');
  assert.equal(row.distillery_name, 'Caol Ila');
  assert.match(row.production_notes, /Bottler: Signatory/);
  assert.match(row.barrel_info, /Age: 12 Year Old/);
  assert.match(row.barrel_info, /Vintage: 2010/);
  assert.match(row.barrel_info, /Cask: 12345/);
  assert.match(row.barrel_info, /Cask type: Oloroso sherry butt/);
  assert.equal(row.abv, 57.1);
});

test('missing bar area falls back safely', () => {
  const workbook = workbookFromRows('Partner Sheet', [
    ['Distillery', 'Expression', 'Total'],
    ['Ardbeg', 'Uigeadail', '1'],
  ]);

  const result = normalizeWorkbookForImport(workbook);

  assert.equal(result.rows[0].bar_area_name, 'Unassigned');
  assert.match(result.warnings[0].message, /defaulted to "Unassigned"/);
});

test('invalid numbers do not crash and create warnings', () => {
  const workbook = workbookFromRows('Partner Sheet', [
    ['Expression', 'Percent', 'Total', 'Sale Price', 'Cost'],
    ['Bottle A', 'forty six', 'many', '$500-$1200', 'n/a'],
  ]);

  const result = normalizeWorkbookForImport(workbook);
  const row = result.rows[0];

  assert.equal(row.abv, '');
  assert.equal(row.stock_on_hand, 0);
  assert.equal(row.till_price, 500);
  assert.equal(row.wholesale_price, '');
  assert.ok(result.warnings.some((warning) => /multiple numbers/.test(warning.message)));
  assert.ok(result.warnings.some((warning) => /not numeric/.test(warning.message)));
});

test('most relevant populated sheet is selected', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Notes'], ['todo']]), 'Notes');
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['Distillery', 'Expression', 'Total'],
      ['Bruichladdich', 'Classic Laddie', '2'],
    ]),
    'Inventory Import'
  );

  const result = normalizeWorkbookForImport(workbook);

  assert.equal(result.selectedSheetName, 'Inventory Import');
  assert.equal(result.rows.length, 1);
});

test('ambiguous sheet selection emits a warning', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['Distillery', 'Expression', 'Total'],
      ['A', 'Bottle One', '1'],
    ]),
    'Sheet A'
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['Distillery', 'Expression', 'Total'],
      ['B', 'Bottle Two', '1'],
    ]),
    'Sheet B'
  );

  const result = normalizeWorkbookForImport(workbook);

  assert.equal(result.selectedSheetName, 'Sheet A');
  assert.ok(result.warnings.some((warning) => /equally compatible/.test(warning.message)));
});
