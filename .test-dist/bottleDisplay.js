"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanDisplayLine = cleanDisplayLine;
exports.buildBottleDisplaySections = buildBottleDisplaySections;
const orphanPatterns = [
    /^(?:lot|lot no|lot number|dr|mr|mrs|ms|no|nos|cask|cask no|batch|batch no)\.?$/i,
    /^[([{].*[)\]}]$/,
    /^[,;:|./-]+$/,
];
const incompleteTailPatterns = [
    /\b(?:and|or|with|from|for|of|in|on|at|to|by|as|the|a|an|including|such as)$/i,
    /[,;:|-]$/,
];
function normalizeDisplayText(value) {
    return value
        .replace(/\r?\n+/g, '. ')
        .replace(/[\u2022•]/g, '. ')
        .replace(/\s+/g, ' ')
        .replace(/\(\s*\)/g, '')
        .replace(/\[\s*\]/g, '')
        .replace(/\s+([,.;:!?])/g, '$1')
        .trim();
}
function cleanDisplayLine(value) {
    let line = normalizeDisplayText(value)
        .replace(/^\s*[-*]+\s*/, '')
        .replace(/^\d+[.)]\s*/, '')
        .replace(/\.{2,}$/g, '.')
        .replace(/\.\.\./g, '')
        .trim();
    line = line.replace(/\s*\(\s*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (line.endsWith('...')) {
        line = line.replace(/\.{3,}$/g, '').trim();
    }
    if (line.length < 8) {
        return '';
    }
    if (orphanPatterns.some((pattern) => pattern.test(line))) {
        return '';
    }
    const lineWithoutTerminalPunctuation = line.replace(/[.!?]+$/g, '').trim();
    if (incompleteTailPatterns.some((pattern) => pattern.test(lineWithoutTerminalPunctuation))) {
        return '';
    }
    if (!/[a-z0-9).!?]$/i.test(line)) {
        return '';
    }
    return line;
}
function splitIntoSentences(body) {
    const normalized = normalizeDisplayText(body);
    if (normalized === '') {
        return [];
    }
    return normalized
        .split(/(?<=[.!?])\s+|(?:\s+\|\s+)/)
        .map(cleanDisplayLine)
        .filter(Boolean);
}
function dedupeLines(lines) {
    const seen = new Set();
    return lines.filter((line) => {
        const key = line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (key === '' || seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}
function capLine(line, maxLength = 150) {
    if (line.length <= maxLength) {
        return line;
    }
    const words = line.split(/\s+/);
    const kept = [];
    for (const word of words) {
        const next = [...kept, word].join(' ');
        if (next.length > maxLength) {
            break;
        }
        kept.push(word);
    }
    const capped = cleanDisplayLine(kept.join(' '));
    return capped || line;
}
function buildBullets(candidates, limit) {
    return dedupeLines(candidates.map(cleanDisplayLine).filter(Boolean).map((line) => capLine(line))).slice(0, limit);
}
function bodySections(body, headings) {
    const sentences = splitIntoSentences(body);
    if (sentences.length === 0) {
        return [];
    }
    const chunkSize = Math.max(1, Math.ceil(sentences.length / headings.length));
    return headings
        .map((heading, index) => ({
        heading,
        body: cleanDisplayLine(sentences.slice(index * chunkSize, (index + 1) * chunkSize).join(' ')),
    }))
        .filter((section) => section.body !== '');
}
function formatMoney(value) {
    if (value === null || !Number.isFinite(value)) {
        return 'Not set';
    }
    return `$${value.toFixed(2)}`;
}
function formatMargin(till, wholesale) {
    if (till === null || wholesale === null || till <= 0) {
        return 'Margin not set';
    }
    return `${Math.round(((till - wholesale) / till) * 100)}% margin`;
}
function buildBottleDisplaySections(bottle, formatCurrency = formatMoney) {
    const productionFacts = [
        bottle.distillery_name ? `Distillery: ${bottle.distillery_name}` : '',
        bottle.country || bottle.region ? `Origin: ${[bottle.country, bottle.region].filter(Boolean).join(', ')}` : '',
        bottle.barrel_info ? `Maturation or barrel detail: ${bottle.barrel_info}` : '',
        bottle.abv === null ? '' : `Bottled at ${bottle.abv}% ABV`,
        `Peat profile: ${bottle.peated ? 'peated' : 'not marked as peated'}`,
    ];
    const summaryBullets = buildBullets([
        bottle.name ? `${bottle.name} is the current catalogued bottle.` : '',
        ...productionFacts,
        bottle.till_price !== null ? `Till price: ${formatCurrency(bottle.till_price)}` : '',
        bottle.wholesale_price !== null ? `Wholesale price: ${formatCurrency(bottle.wholesale_price)}` : '',
    ], 6);
    const pricingBody = [
        `Till price is ${formatCurrency(bottle.till_price)}`,
        `Wholesale price is ${formatCurrency(bottle.wholesale_price)}`,
        bottle.till_price !== null && bottle.wholesale_price !== null
            ? `Price difference is ${formatCurrency(bottle.till_price - bottle.wholesale_price)}`
            : 'Price difference is not set',
        formatMargin(bottle.till_price, bottle.wholesale_price),
    ].join('. ');
    const pricingSection = bottle.till_price !== null || bottle.wholesale_price !== null
        ? {
            title: 'Pricing Insight',
            compactBullets: buildBullets([
                `Till ${formatCurrency(bottle.till_price)}`,
                `Wholesale ${formatCurrency(bottle.wholesale_price)}`,
                bottle.till_price !== null && bottle.wholesale_price !== null
                    ? `Difference ${formatCurrency(bottle.till_price - bottle.wholesale_price)}`
                    : 'Price difference not set',
                formatMargin(bottle.till_price, bottle.wholesale_price),
            ], 4),
            expandedSections: bodySections(pricingBody, ['Commercial Snapshot', 'Margin Context']),
        }
        : null;
    const sections = [
        {
            title: 'Summary',
            compactBullets: summaryBullets,
            expandedSections: [
                {
                    heading: 'Bottle Snapshot',
                    body: buildBullets(summaryBullets, 6).join('. '),
                },
            ].filter((section) => section.body !== ''),
        },
        ...(pricingSection ? [pricingSection] : []),
        {
            title: 'History',
            compactBullets: buildBullets(splitIntoSentences(bottle.history_summary), 6),
            expandedSections: bodySections(bottle.history_summary, ['Origins', 'Development', 'Place in the Range', 'Why It Matters']),
        },
        {
            title: 'Tasting Notes',
            compactBullets: buildBullets(splitIntoSentences(bottle.tasting_notes), 4),
            expandedSections: bodySections(bottle.tasting_notes, ['Aroma', 'Palate and Texture', 'Finish', 'Production Links']),
        },
        {
            title: 'Production',
            compactBullets: buildBullets([...productionFacts, ...splitIntoSentences(bottle.production_notes)], 6),
            expandedSections: bodySections(bottle.production_notes, ['Raw Materials', 'Distillation', 'Maturation', 'Bottling Detail']),
        },
        {
            title: 'Interesting Facts',
            compactBullets: buildBullets(splitIntoSentences(bottle.interesting_facts), 6),
            expandedSections: bodySections(bottle.interesting_facts, ['Talking Points', 'Category Context', 'Collector or Retail Hook']),
        },
    ];
    return sections.filter((section) => section.compactBullets.length > 0 || section.expandedSections.length > 0);
}
