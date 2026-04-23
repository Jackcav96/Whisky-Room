"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeLooseText = normalizeLooseText;
exports.normalizeBottleSize = normalizeBottleSize;
exports.extractAgeStatement = extractAgeStatement;
exports.normalizeNameForComparison = normalizeNameForComparison;
exports.isPlaceholderBottleName = isPlaceholderBottleName;
exports.scoreBottleTitle = scoreBottleTitle;
exports.formatCanonicalBottleTitle = formatCanonicalBottleTitle;
exports.buildBottleSearchCandidates = buildBottleSearchCandidates;
exports.buildBottleSearchSummary = buildBottleSearchSummary;
exports.shouldPreferIncomingValue = shouldPreferIncomingValue;
exports.shouldPreferIncomingGenericText = shouldPreferIncomingGenericText;
exports.deriveBottleReviewStatus = deriveBottleReviewStatus;
exports.normalizeImportedBottleRow = normalizeImportedBottleRow;
const genericTitleTokens = new Set([
    'bourbon',
    'canadian',
    'expression',
    'edition',
    'limited',
    'malt',
    'release',
    'rye',
    'scotch',
    'single',
    'whiskey',
    'whisky',
]);
const lowSignalPatterns = [
    /^#?\d[\d\s/-]*[a-z]*$/i,
    /^#?\d[\d\s/-]*limited$/i,
    /^\d{1,2}\s*(?:year|years|yr|yrs|yo|y\.?o\.?)$/i,
    /^(single malt|bourbon|whisky|whiskey|rye|limited)$/i,
];
const independentBottlers = [
    'Signatory',
    'Gordon & MacPhail',
    'Gordon and MacPhail',
    'Douglas Laing',
    'Adelphi',
    'Berry Bros. & Rudd',
    'Berry Bros and Rudd',
    'Cadenhead',
    'SMWS',
    'Scotch Malt Whisky Society',
];
function collapseWhitespace(value) {
    return value.replace(/\s+/g, ' ').trim();
}
function normalizeLooseText(value) {
    return collapseWhitespace(value
        .normalize('NFKC')
        .replace(/[‘’`]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[‐‑‒–—]/g, '-')
        .replace(/\s*-\s*/g, ' - ')
        .replace(/[^\S\r\n]+/g, ' '));
}
function normalizeBottleSize(value) {
    const normalized = normalizeLooseText(value).toLowerCase();
    const match = normalized.match(/\b(\d{2,4}(?:\.\d+)?)\s*(ml|cl|l)\b/i);
    if (!match) {
        return '';
    }
    const amount = Number.parseFloat(match[1]);
    if (!Number.isFinite(amount)) {
        return '';
    }
    const unit = match[2].toLowerCase();
    if (unit === 'cl') {
        return `${Math.round(amount)}cl`;
    }
    if (unit === 'l') {
        return amount % 1 === 0 ? `${amount.toFixed(0)}l` : `${amount}l`;
    }
    return `${Math.round(amount)}ml`;
}
function extractAgeStatement(value) {
    const normalized = normalizeLooseText(value).toLowerCase();
    const match = normalized.match(/\b(\d{1,2})\s*(?:year|years|yr|yrs|yo|y\.?o\.?)\b/i);
    if (!match) {
        return '';
    }
    return `${Number.parseInt(match[1], 10)} Year Old`;
}
function extractVintageOrBottlingYear(value) {
    const normalized = normalizeLooseText(value);
    const vintage = normalized.match(/\b(?:distilled|vintage)\s*[:\-]?\s*((?:19|20)\d{2})\b/i);
    const bottled = normalized.match(/\b(?:bottled|bottling)\s*[:\-]?\s*((?:19|20)\d{2})\b/i);
    return [vintage?.[1] ? `Vintage ${vintage[1]}` : '', bottled?.[1] ? `Bottled ${bottled[1]}` : ''].filter(Boolean);
}
function extractCaskDetails(value) {
    const normalized = normalizeLooseText(value);
    const details = [];
    const caskNumber = normalized.match(/\bcask\s*(?:no\.?|number|#)?\s*[:\-]?\s*([a-z0-9/-]{2,})\b/i);
    if (caskNumber?.[1]) {
        details.push(`Cask ${caskNumber[1]}`);
    }
    const caskType = normalized.match(/\b(?:sherry|oloroso|px|bourbon|rum|port|wine|marsala|madeira|mizunara|virgin oak|refill|first fill)[\w\s-]*(?:cask|barrel|butt|hogshead|finish)?\b/i);
    if (caskType?.[0]) {
        details.push(caskType[0]);
    }
    return details;
}
function findIndependentBottler(value) {
    const normalized = normalizeLooseText(value).toLowerCase();
    return independentBottlers.find((bottler) => normalized.includes(bottler.toLowerCase())) ?? '';
}
function normalizeNameForComparison(value) {
    return normalizeLooseText(value)
        .toLowerCase()
        .replace(/^[a-z]+['’]s\s+/u, '')
        .replace(/\b(kentucky|straight|bourbon|whiskey|whisky|old|brand)\b/gi, ' ')
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function isPlaceholderBottleName(value) {
    const normalized = normalizeLooseText(value);
    if (normalized === '') {
        return true;
    }
    if (lowSignalPatterns.some((pattern) => pattern.test(normalized))) {
        return true;
    }
    const comparison = normalizeNameForComparison(normalized);
    if (comparison === '') {
        return true;
    }
    const tokens = comparison.split(' ').filter(Boolean);
    if (tokens.length === 1 && genericTitleTokens.has(tokens[0])) {
        return true;
    }
    if (tokens.length <= 2 && tokens.every((token) => genericTitleTokens.has(token) || /^\d+$/.test(token))) {
        return true;
    }
    if (/^#?\d/.test(normalized) && tokens.length <= 3) {
        return true;
    }
    return false;
}
function scoreBottleTitle(value) {
    const normalized = normalizeLooseText(value);
    if (normalized === '') {
        return 0;
    }
    let score = 0;
    if (!isPlaceholderBottleName(normalized)) {
        score += 8;
    }
    if (/\d/.test(normalized) && /[a-z]/i.test(normalized)) {
        score += 2;
    }
    if (normalized.split(/\s+/).length >= 2) {
        score += 2;
    }
    if (normalized.length >= 8) {
        score += 1;
    }
    return score;
}
function dedupeTokens(value) {
    const seen = new Set();
    return collapseWhitespace(value
        .split(/\s+/)
        .filter(Boolean)
        .filter((token) => {
        const lowered = token.toLowerCase();
        if (seen.has(lowered)) {
            return false;
        }
        seen.add(lowered);
        return true;
    })
        .join(' '));
}
function formatCanonicalBottleTitle(input) {
    const rawName = normalizeLooseText(input.name ?? '');
    const distilleryName = normalizeLooseText(input.distilleryName ?? '');
    const ageStatement = extractAgeStatement(rawName) || extractAgeStatement(input.barrelInfo ?? '');
    const comparisonName = normalizeNameForComparison(rawName);
    const comparisonDistillery = normalizeNameForComparison(distilleryName);
    if (rawName === '' && distilleryName !== '') {
        return distilleryName;
    }
    if (rawName !== '' && !isPlaceholderBottleName(rawName)) {
        if (comparisonDistillery !== '' && comparisonName.includes(comparisonDistillery)) {
            return dedupeTokens(rawName);
        }
        if (distilleryName !== '') {
            return dedupeTokens(`${distilleryName} ${rawName}`);
        }
        return dedupeTokens(rawName);
    }
    if (distilleryName !== '' && ageStatement !== '') {
        return dedupeTokens(`${distilleryName} ${ageStatement}`);
    }
    if (distilleryName !== '') {
        return distilleryName;
    }
    if (ageStatement !== '') {
        return ageStatement;
    }
    return rawName;
}
function cleanQueryPart(value) {
    return normalizeLooseText(value)
        .replace(/[%$€,]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function buildBottleSearchCandidates(input) {
    const canonicalTitle = formatCanonicalBottleTitle(input);
    const rawName = normalizeLooseText(input.name ?? '');
    const notesText = (input.notes ?? []).join(' ');
    const fullText = [rawName, input.distilleryName ?? '', input.barrelInfo ?? '', notesText].join(' ');
    const bottleSize = normalizeBottleSize(`${input.barrelInfo ?? ''} ${(input.notes ?? []).join(' ')}`);
    const ageStatement = extractAgeStatement(`${input.name ?? ''} ${input.barrelInfo ?? ''} ${notesText}`);
    const bottler = findIndependentBottler(fullText);
    const vintageDetails = extractVintageOrBottlingYear(fullText);
    const caskDetails = extractCaskDetails(fullText);
    const abvValue = input.abv === null || input.abv === undefined || String(input.abv).trim() === ''
        ? ''
        : `${String(input.abv).replace(/%/g, '').trim()}%`;
    const rawCandidates = [
        [canonicalTitle, bottleSize, abvValue, input.region, input.country].filter(Boolean).join(' '),
        [canonicalTitle, bottler, ageStatement, ...vintageDetails, ...caskDetails, abvValue].filter(Boolean).join(' '),
        [bottler, input.distilleryName, rawName, ageStatement, ...caskDetails].filter(Boolean).join(' '),
        [input.distilleryName, rawName, bottler, ...vintageDetails, abvValue].filter(Boolean).join(' '),
        [canonicalTitle, bottleSize, abvValue, input.region].filter(Boolean).join(' '),
        [input.distilleryName, ageStatement, bottleSize, input.country].filter(Boolean).join(' '),
        [input.distilleryName, rawName !== canonicalTitle ? rawName : '', input.region].filter(Boolean).join(' '),
        [canonicalTitle, input.region, input.country].filter(Boolean).join(' '),
        ...(input.notes ?? []).map((note) => [input.distilleryName, note].filter(Boolean).join(' ')),
    ]
        .map(cleanQueryPart)
        .filter(Boolean);
    return Array.from(new Set(rawCandidates)).slice(0, 6);
}
function buildBottleSearchSummary(input) {
    return buildBottleSearchCandidates(input).join(' | ');
}
function shouldPreferIncomingValue(currentValue, incomingValue) {
    const current = normalizeLooseText(currentValue);
    const incoming = normalizeLooseText(incomingValue);
    if (incoming === '') {
        return false;
    }
    if (current === '') {
        return true;
    }
    return scoreBottleTitle(incoming) > scoreBottleTitle(current);
}
function shouldPreferIncomingGenericText(currentValue, incomingValue) {
    const current = normalizeLooseText(currentValue);
    const incoming = normalizeLooseText(incomingValue);
    if (incoming === '') {
        return false;
    }
    if (current === '') {
        return true;
    }
    return isPlaceholderBottleName(current) && !isPlaceholderBottleName(incoming);
}
function deriveBottleReviewStatus(input) {
    const title = formatCanonicalBottleTitle(input);
    const confidence = (input.confidence ?? '').trim().toLowerCase();
    const missingCritical = [input.country, input.region, input.barrelInfo].filter((value) => normalizeLooseText(value ?? '') === '').length;
    const abvMissing = normalizeLooseText(String(input.abv ?? '')) === '';
    if (isPlaceholderBottleName(title)) {
        return 'needs_review';
    }
    if (confidence === 'low' || confidence === '') {
        if (confidence === 'low') {
            return 'needs_review';
        }
    }
    if (confidence === 'medium') {
        return 'needs_review';
    }
    if (missingCritical >= 3 || (missingCritical >= 2 && abvMissing)) {
        return 'needs_review';
    }
    if (normalizeLooseText(input.distilleryName ?? '') === '' && missingCritical >= 2) {
        return 'needs_review';
    }
    return 'clean';
}
function normalizeImportedBottleRow(row) {
    const normalizedName = formatCanonicalBottleTitle({
        name: String(row.name ?? ''),
        distilleryName: row.distillery_name,
        country: row.country,
        region: row.region,
        barrelInfo: row.barrel_info,
        abv: row.abv,
        notes: [row.history_summary, row.production_notes, row.interesting_facts],
    });
    const bottleSize = normalizeBottleSize(row.barrel_info);
    const barrelInfo = normalizeLooseText(row.barrel_info);
    return {
        ...row,
        name: normalizedName,
        country: normalizeLooseText(row.country),
        region: normalizeLooseText(row.region),
        distillery_name: normalizeLooseText(row.distillery_name),
        barrel_info: bottleSize !== '' && barrelInfo !== '' && !barrelInfo.toLowerCase().includes(bottleSize)
            ? `${barrelInfo} | Bottle size: ${bottleSize}`
            : barrelInfo,
        history_summary: normalizeLooseText(row.history_summary),
        tasting_notes: normalizeLooseText(row.tasting_notes),
        production_notes: normalizeLooseText(row.production_notes),
        interesting_facts: normalizeLooseText(row.interesting_facts),
        bar_area_name: normalizeLooseText(row.bar_area_name),
        image_uri: normalizeLooseText(row.image_uri),
    };
}
