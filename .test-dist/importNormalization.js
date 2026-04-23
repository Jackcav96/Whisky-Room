"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.templateSpreadsheetHeaders = void 0;
exports.normalizeWorkbookForImport = normalizeWorkbookForImport;
const XLSX = require("xlsx");
const bottleIdentity_1 = require("./bottleIdentity");
const defaultImportBarArea = 'Unassigned';
exports.templateSpreadsheetHeaders = [
    'name',
    'country',
    'region',
    'distillery_name',
    'barrel_info',
    'abv',
    'peated',
    'history_summary',
    'tasting_notes',
    'production_notes',
    'interesting_facts',
    'lookup_confidence',
    'lookup_sources_json',
    'stock_on_hand',
    'bar_area_name',
    'till_price',
    'wholesale_price',
    'image_uri',
];
const compatibleHeaderAliases = {
    name: 'name',
    country: 'country',
    region: 'region',
    distillery: 'distillery_name',
    distilleryname: 'distillery_name',
    distillery_name: 'distillery_name',
    expression: 'name',
    bottling: 'name',
    bottlename: 'name',
    item: 'name',
    product: 'name',
    age: 'barrel_info',
    vintage: 'barrel_info',
    distilled: 'barrel_info',
    distilledyear: 'barrel_info',
    bottlingyear: 'barrel_info',
    bottled: 'barrel_info',
    bottledyear: 'barrel_info',
    cask: 'barrel_info',
    caskno: 'barrel_info',
    casknumber: 'barrel_info',
    casktype: 'barrel_info',
    finish: 'barrel_info',
    maturation: 'barrel_info',
    barrelinfo: 'barrel_info',
    barrel_info: 'barrel_info',
    bottlesize: 'barrel_info',
    bottle_size: 'barrel_info',
    percent: 'abv',
    abv: 'abv',
    peated: 'peated',
    history: 'history_summary',
    historysummary: 'history_summary',
    history_summary: 'history_summary',
    reference: 'history_summary',
    tastingnotes: 'tasting_notes',
    tasting_notes: 'tasting_notes',
    productionnotes: 'production_notes',
    production_notes: 'production_notes',
    interestingfacts: 'interesting_facts',
    interesting_facts: 'interesting_facts',
    lookupconfidence: 'lookup_confidence',
    lookup_confidence: 'lookup_confidence',
    lookupsourcesjson: 'lookup_sources_json',
    lookup_sources_json: 'lookup_sources_json',
    total: 'stock_on_hand',
    stock: 'stock_on_hand',
    stockonhand: 'stock_on_hand',
    stock_on_hand: 'stock_on_hand',
    bararea: 'bar_area_name',
    bar_area: 'bar_area_name',
    barareaname: 'bar_area_name',
    bar_area_name: 'bar_area_name',
    saleprice: 'till_price',
    tillprice: 'till_price',
    till_price: 'till_price',
    price: 'till_price',
    cost: 'wholesale_price',
    wholesale: 'wholesale_price',
    wholesaleprice: 'wholesale_price',
    wholesale_price: 'wholesale_price',
    imageuri: 'image_uri',
    image_uri: 'image_uri',
    ibob: 'production_notes',
    ib_ob: 'production_notes',
    bottler: 'production_notes',
    independentbottler: 'production_notes',
    merchant: 'production_notes',
    onlineresaleprice0426: 'ignore',
    onlineresaleprice: 'ignore',
};
function toTrimmedString(value) {
    return (0, bottleIdentity_1.normalizeLooseText)(typeof value === 'string' ? value : String(value ?? ''));
}
function normalizeHeaderForLookup(value) {
    return value
        .trim()
        .toLowerCase()
        .replace(/[%/]+/g, ' ')
        .replace(/[^a-z0-9_]+/g, ' ')
        .replace(/\s+/g, '')
        .trim();
}
function buildEmptySpreadsheetRow() {
    return {
        name: '',
        country: '',
        region: '',
        distillery_name: '',
        barrel_info: '',
        abv: '',
        peated: '',
        history_summary: '',
        tasting_notes: '',
        production_notes: '',
        interesting_facts: '',
        lookup_confidence: '',
        lookup_sources_json: '',
        stock_on_hand: '',
        bar_area_name: '',
        till_price: '',
        wholesale_price: '',
        image_uri: '',
    };
}
function assignSpreadsheetTextField(row, field, value) {
    switch (field) {
        case 'name':
            row.name = value;
            break;
        case 'country':
            row.country = value;
            break;
        case 'region':
            row.region = value;
            break;
        case 'distillery_name':
            row.distillery_name = value;
            break;
        case 'barrel_info':
            row.barrel_info = value;
            break;
        case 'abv':
            row.abv = value;
            break;
        case 'history_summary':
            row.history_summary = value;
            break;
        case 'tasting_notes':
            row.tasting_notes = value;
            break;
        case 'production_notes':
            row.production_notes = value;
            break;
        case 'interesting_facts':
            row.interesting_facts = value;
            break;
        case 'lookup_confidence':
            row.lookup_confidence = value;
            break;
        case 'lookup_sources_json':
            row.lookup_sources_json = value;
            break;
        case 'stock_on_hand':
            row.stock_on_hand = value;
            break;
        case 'bar_area_name':
            row.bar_area_name = value;
            break;
        case 'till_price':
            row.till_price = value;
            break;
        case 'wholesale_price':
            row.wholesale_price = value;
            break;
        case 'image_uri':
            row.image_uri = value;
            break;
    }
}
function getFirstPopulatedRowIndex(matrix) {
    return matrix.findIndex((row) => row.some((cell) => toTrimmedString(cell) !== ''));
}
function isTemplateSheet(headers) {
    return exports.templateSpreadsheetHeaders.every((header) => headers.includes(header));
}
function resolveCompatibleField(header) {
    const normalized = normalizeHeaderForLookup(header);
    if (normalized === '') {
        return null;
    }
    if (normalized in compatibleHeaderAliases) {
        return compatibleHeaderAliases[normalized];
    }
    return null;
}
function analyzeSheet(sheetName, worksheet) {
    const matrix = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: false,
        defval: '',
        blankrows: false,
    });
    const headerRowIndex = getFirstPopulatedRowIndex(matrix);
    if (headerRowIndex < 0) {
        return {
            candidate: {
                name: sheetName,
                populatedRowCount: 0,
                sourceMode: 'unsupported',
                matchedHeaders: [],
            },
            sourceMode: 'unsupported',
            sheetName,
            headerRowIndex: -1,
            headers: [],
            rows: [],
            score: 0,
        };
    }
    const headers = (matrix[headerRowIndex] ?? []).map((cell) => toTrimmedString(cell));
    const rows = matrix
        .slice(headerRowIndex + 1)
        .map((row) => row.map((cell) => toTrimmedString(cell)))
        .filter((row) => row.some((value) => value !== ''));
    const matchedHeaders = headers.filter((header) => resolveCompatibleField(header) !== null || exports.templateSpreadsheetHeaders.includes(header));
    const sourceMode = isTemplateSheet(headers) ? 'template' : matchedHeaders.length > 0 ? 'partner_compatible' : 'unsupported';
    const scoreBase = sourceMode === 'template' ? 1000 : sourceMode === 'partner_compatible' ? 100 : 0;
    const score = scoreBase + matchedHeaders.length * 10 + rows.length;
    return {
        candidate: {
            name: sheetName,
            populatedRowCount: rows.length,
            sourceMode,
            matchedHeaders,
        },
        sourceMode,
        sheetName,
        headerRowIndex,
        headers,
        rows,
        score,
    };
}
function appendMetadata(existing, label, value) {
    const trimmed = value.trim();
    if (trimmed === '') {
        return existing;
    }
    const next = `${label}: ${trimmed}`;
    return existing === '' ? next : `${existing} | ${next}`;
}
function parseFirstNumericValue(rawValue, options, warnings) {
    const trimmed = rawValue.trim();
    if (trimmed === '') {
        return null;
    }
    const matches = trimmed.match(/-?\d+(?:\.\d+)?/g);
    if (!matches || matches.length === 0) {
        warnings.push(`${options.fieldLabel} "${trimmed}" is not numeric; stored as blank.`);
        return null;
    }
    if (matches.length > 1) {
        warnings.push(`${options.fieldLabel} "${trimmed}" contains multiple numbers; used ${matches[0]}.`);
    }
    const parsed = options.integer ? Number.parseInt(matches[0], 10) : Number.parseFloat(matches[0]);
    if (Number.isNaN(parsed)) {
        warnings.push(`${options.fieldLabel} "${trimmed}" is not numeric; stored as blank.`);
        return null;
    }
    return parsed;
}
function normalizeTemplateRow(rawRow) {
    const row = buildEmptySpreadsheetRow();
    for (const header of exports.templateSpreadsheetHeaders) {
        if (header === 'peated') {
            const value = toTrimmedString(rawRow[header]).toLowerCase();
            row.peated = value === 'yes' || value === 'no' ? value : '';
            continue;
        }
        assignSpreadsheetTextField(row, header, toTrimmedString(rawRow[header]));
    }
    if (row.bar_area_name === '') {
        row.bar_area_name = defaultImportBarArea;
    }
    return (0, bottleIdentity_1.normalizeImportedBottleRow)(row);
}
function normalizeCompatibleRow(rowValues, headers, rowNumber, sheetName, warnings, skippedRows) {
    const normalizedRow = buildEmptySpreadsheetRow();
    const duplicateFieldTracker = new Set();
    const rowWarnings = [];
    headers.forEach((header, index) => {
        const resolvedField = resolveCompatibleField(header);
        const rawValue = toTrimmedString(rowValues[index]);
        if (resolvedField === null || rawValue === '') {
            return;
        }
        if (resolvedField === 'ignore') {
            rowWarnings.push(`Ignored "${header}" because it is not part of the inventory schema.`);
            return;
        }
        if (duplicateFieldTracker.has(resolvedField) &&
            normalizedRow[resolvedField] !== '' &&
            resolvedField !== 'barrel_info' &&
            resolvedField !== 'production_notes') {
            rowWarnings.push(`Ignored duplicate value for "${String(resolvedField)}" from header "${header}".`);
            return;
        }
        duplicateFieldTracker.add(resolvedField);
        if (resolvedField === 'barrel_info' && normalizeHeaderForLookup(header) === 'bottlesize') {
            const normalizedSize = (0, bottleIdentity_1.normalizeBottleSize)(rawValue);
            normalizedRow.barrel_info = appendMetadata(normalizedRow.barrel_info, 'Bottle size', normalizedSize || rawValue);
            return;
        }
        if (resolvedField === 'barrel_info') {
            const headerKey = normalizeHeaderForLookup(header);
            const metadataLabels = {
                age: 'Age',
                vintage: 'Vintage',
                distilled: 'Distilled',
                distilledyear: 'Distilled',
                bottlingyear: 'Bottled',
                bottled: 'Bottled',
                bottledyear: 'Bottled',
                cask: 'Cask',
                caskno: 'Cask',
                casknumber: 'Cask',
                casktype: 'Cask type',
                finish: 'Finish',
                maturation: 'Maturation',
            };
            if (metadataLabels[headerKey]) {
                normalizedRow.barrel_info = appendMetadata(normalizedRow.barrel_info, metadataLabels[headerKey], rawValue);
                return;
            }
        }
        if (resolvedField === 'production_notes' && normalizeHeaderForLookup(header) === 'ibob') {
            normalizedRow.production_notes = appendMetadata(normalizedRow.production_notes, 'IB/OB', rawValue);
            return;
        }
        if (resolvedField === 'production_notes') {
            const headerKey = normalizeHeaderForLookup(header);
            const metadataLabels = {
                independentbottler: 'Independent bottler',
                bottler: 'Bottler',
                merchant: 'Bottler',
                ibob: 'IB/OB',
            };
            if (metadataLabels[headerKey]) {
                normalizedRow.production_notes = appendMetadata(normalizedRow.production_notes, metadataLabels[headerKey], rawValue);
                return;
            }
        }
        if (resolvedField === 'peated') {
            const value = rawValue.toLowerCase();
            normalizedRow.peated = value === 'yes' || value === 'no' ? value : '';
            if (value !== normalizedRow.peated && value !== '') {
                rowWarnings.push(`Peated value "${rawValue}" was not recognised; stored as blank.`);
            }
            return;
        }
        assignSpreadsheetTextField(normalizedRow, resolvedField, rawValue);
    });
    if (normalizedRow.name === '') {
        skippedRows.push({
            rowNumber,
            sheetName,
            message: 'Skipped row because no bottle name could be mapped from the source sheet.',
        });
        return null;
    }
    if (normalizedRow.bar_area_name === '') {
        normalizedRow.bar_area_name = defaultImportBarArea;
        rowWarnings.push(`Bar area was missing; defaulted to "${defaultImportBarArea}".`);
    }
    const numericWarnings = [];
    const abvValue = parseFirstNumericValue(normalizedRow.abv === '' ? '' : String(normalizedRow.abv), { fieldLabel: 'ABV' }, numericWarnings);
    const stockValue = parseFirstNumericValue(normalizedRow.stock_on_hand === '' ? '' : String(normalizedRow.stock_on_hand), { fieldLabel: 'Stock', integer: true }, numericWarnings);
    const tillPriceValue = parseFirstNumericValue(normalizedRow.till_price === '' ? '' : String(normalizedRow.till_price), { fieldLabel: 'Sale Price' }, numericWarnings);
    const wholesaleValue = parseFirstNumericValue(normalizedRow.wholesale_price === '' ? '' : String(normalizedRow.wholesale_price), { fieldLabel: 'Cost' }, numericWarnings);
    normalizedRow.abv = abvValue ?? '';
    normalizedRow.stock_on_hand = stockValue ?? 0;
    normalizedRow.till_price = tillPriceValue ?? '';
    normalizedRow.wholesale_price = wholesaleValue ?? '';
    const peatedValue = normalizedRow.peated.toString().trim().toLowerCase();
    const normalizedPeated = peatedValue === ''
        ? ''
        : ['yes', 'true', 'peated', 'y', '1'].includes(peatedValue)
            ? 'yes'
            : ['no', 'false', 'unpeated', 'n', '0'].includes(peatedValue)
                ? 'no'
                : '';
    normalizedRow.peated = normalizedPeated;
    if (peatedValue !== '' && normalizedRow.peated === '') {
        rowWarnings.push(`Peated value "${peatedValue}" was not recognised; stored as blank.`);
    }
    [...rowWarnings, ...numericWarnings].forEach((message) => {
        warnings.push({ rowNumber, sheetName, message });
    });
    return (0, bottleIdentity_1.normalizeImportedBottleRow)(normalizedRow);
}
function normalizeWorkbookForImport(workbook) {
    const analyses = workbook.SheetNames.map((sheetName) => analyzeSheet(sheetName, workbook.Sheets[sheetName]));
    const sheetCandidates = analyses.map((analysis) => analysis.candidate);
    const supportedAnalyses = analyses
        .filter((analysis) => analysis.sourceMode !== 'unsupported' && analysis.candidate.populatedRowCount > 0)
        .sort((left, right) => right.score - left.score);
    if (supportedAnalyses.length === 0) {
        throw new Error('No compatible populated sheet was found. Use the app template or a mapped partner spreadsheet.');
    }
    const selectedAnalysis = supportedAnalyses[0];
    if (selectedAnalysis.sourceMode === 'unsupported') {
        throw new Error('No compatible populated sheet was found. Use the app template or a mapped partner spreadsheet.');
    }
    const warnings = [];
    const skippedRows = [];
    if (supportedAnalyses.length > 1 &&
        supportedAnalyses[1].score === selectedAnalysis.score &&
        supportedAnalyses[1].sheetName !== selectedAnalysis.sheetName) {
        warnings.push({
            sheetName: selectedAnalysis.sheetName,
            message: `Multiple sheets looked equally compatible. Imported "${selectedAnalysis.sheetName}" by workbook order.`,
        });
    }
    const rows = selectedAnalysis.sourceMode === 'template'
        ? XLSX.utils
            .sheet_to_json(workbook.Sheets[selectedAnalysis.sheetName], {
            defval: '',
            raw: false,
        })
            .map((row) => normalizeTemplateRow(row))
        : selectedAnalysis.rows
            .map((rowValues, index) => normalizeCompatibleRow(rowValues, selectedAnalysis.headers, selectedAnalysis.headerRowIndex + index + 2, selectedAnalysis.sheetName, warnings, skippedRows))
            .filter((row) => row !== null);
    if (rows.length === 0 && skippedRows.length > 0) {
        throw new Error(`No valid rows were imported from "${selectedAnalysis.sheetName}".`);
    }
    return {
        rows,
        selectedSheetName: selectedAnalysis.sheetName,
        sourceMode: selectedAnalysis.sourceMode,
        warnings,
        skippedRows,
        sheetCandidates,
    };
}
