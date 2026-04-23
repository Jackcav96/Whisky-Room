const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildBottleDisplaySections,
  cleanDisplayLine,
} = require('../.test-dist/bottleDisplay.js');

function makeBottle(overrides = {}) {
  return {
    name: 'Lagavulin 16',
    country: 'Scotland',
    region: 'Islay',
    distillery_name: 'Lagavulin',
    barrel_info: '16 years. Ex-bourbon and sherry cask maturation.',
    abv: 43,
    peated: true,
    history_summary:
      'Lagavulin is one of Islay’s historic south-coast distilleries. The 16 Year Old became a benchmark smoky single malt in the modern classic-malts era. It remains a core expression for drinkers exploring Islay whisky.',
    tasting_notes:
      'Aroma shows peat smoke, iodine, dried fruit, and vanilla. Palate is oily with smoke, malt sweetness, oak spice, and coastal salinity. Finish is long, smoky, and warming.',
    production_notes:
      'The whisky is made at Lagavulin on Islay. It is a peated single malt Scotch whisky. The 16 year age statement and oak maturation shape its mature smoke, sweetness, and spice.',
    interesting_facts:
      'Lagavulin 16 is a common reference point for classic Islay peat. It works well as a customer recommendation for drinkers who want bold smoke with mature sweetness. The bottle has broad recognition in bars and retail.',
    till_price: 180,
    wholesale_price: 120,
    ...overrides,
  };
}

test('cleanDisplayLine removes fragments and truncation artifacts', () => {
  assert.equal(cleanDisplayLine('Lot No.'), '');
  assert.equal(cleanDisplayLine('()'), '');
  assert.equal(cleanDisplayLine('A complete whisky fact...'), 'A complete whisky fact.');
  assert.equal(cleanDisplayLine('Made with'), '');
});

test('display sections produce clean compact bullets without ellipses or empty parentheses', () => {
  const sections = buildBottleDisplaySections(makeBottle());
  const bullets = sections.flatMap((section) => section.compactBullets);

  assert.ok(sections.some((section) => section.title === 'Summary'));
  assert.ok(sections.some((section) => section.title === 'Production'));
  assert.ok(bullets.length > 10);
  for (const bullet of bullets) {
    assert.doesNotMatch(bullet, /\.\.\./);
    assert.doesNotMatch(bullet, /\(\s*\)/);
    assert.doesNotMatch(bullet, /\b(?:and|or|with|from|for|of|in|on|at|to|by|as)$/i);
  }
});

test('tasting notes stay concise but complete', () => {
  const tasting = buildBottleDisplaySections(makeBottle()).find((section) => section.title === 'Tasting Notes');

  assert.ok(tasting);
  assert.ok(tasting.compactBullets.length >= 3);
  assert.ok(tasting.compactBullets.length <= 4);
  assert.ok(tasting.expandedSections.length >= 1);
});
