import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const calculator = require('../public/free-tools/net-worth-calculator/calculator.js');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parseVersionLog, renderChangelogHtml } = require('../scripts/generate-changelog.cjs');

const APP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_DIR, '../..');
const PUBLIC_DIR = path.join(APP_DIR, 'public');

describe('public sitemap and headers', () => {
  const sitemap = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
  const headers = fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8');

  it('provides valid XML listing only public routes', () => {
    expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');

    const locs = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
    expect(locs).toEqual([
      'https://numaworth.com/',
      'https://numaworth.com/pricing',
      'https://numaworth.com/free-tools/net-worth-calculator/',
      'https://numaworth.com/compare/monarch-alternative/',
      'https://numaworth.com/changelog/',
      'https://numaworth.com/privacy',
      'https://numaworth.com/terms',
      'https://numaworth.com/support',
      'https://numaworth.com/account-deletion',
    ]);

    const privatePaths = [
      '/sign-in', '/auth', '/ask', '/settings', '/holdings', '/import',
      '/password', '/delete-account', '/earnings', '/movers', '/money-map',
      '/flow', '/plan', '/day', '/item', '/loan', '/person', '/position',
      '/tx', '/deleted',
    ];
    for (const priv of privatePaths) {
      expect(locs.some((url) => url.endsWith(priv) || url.includes(`${priv}/`))).toBe(false);
    }
  });

  it('serves /sitemap.xml with application/xml Content-Type header', () => {
    expect(headers).toMatch(/\/sitemap\.xml\s*\n\s*Content-Type:\s*application\/xml;\s*charset=utf-8/);
  });
});

describe('Net Worth calculator page and math', () => {
  it('parses amounts across separators and ignores invalid/negative inputs', () => {
    expect(calculator.parseAmount('12500')).toBe(12500);
    expect(calculator.parseAmount('12,500.50')).toBe(12500.5);
    expect(calculator.parseAmount('1250,50')).toBe(1250.5);
    expect(calculator.parseAmount('1.250,75')).toBe(1250.75);
    expect(calculator.parseAmount('€ 4,200')).toBe(4200);
    expect(calculator.parseAmount('')).toBe(0);
    expect(calculator.parseAmount('abc')).toBe(0);
    expect(calculator.parseAmount('-500')).toBe(0);
  });

  it('calculates positive, zero, and negative Net Worth accurately', () => {
    expect(calculator.calculateNetWorth(['10000', '2500.50'], ['3000'])).toEqual({
      totalAssets: 12500.5,
      totalLiabilities: 3000,
      netWorth: 9500.5,
      assetShare: 80.6,
      liabilityShare: 19.4,
    });

    expect(calculator.calculateNetWorth(['1000'], ['4500'])).toEqual({
      totalAssets: 1000,
      totalLiabilities: 4500,
      netWorth: -3500,
      assetShare: 18.2,
      liabilityShare: 81.8,
    });

    expect(calculator.calculateNetWorth([], [])).toEqual({
      totalAssets: 0,
      totalLiabilities: 0,
      netWorth: 0,
      assetShare: 0,
      liabilityShare: 0,
    });
  });

  it('spells out Net Worth without shorthand', () => {
    const html = fs.readFileSync(
      path.join(PUBLIC_DIR, 'free-tools/net-worth-calculator/index.html'),
      'utf8'
    );
    expect(html).toContain('<h1>Net Worth Calculator</h1>');
    expect(html).not.toMatch(/\bNW\b/);
  });
});

describe('Monarch and Kubera comparison page', () => {
  const html = fs.readFileSync(
    path.join(PUBLIC_DIR, 'compare/monarch-alternative/index.html'),
    'utf8'
  );

  it('compares Numa Pro, Monarch, and Kubera and spells out Net Worth', () => {
    expect(html).toContain('Numa Pro vs Monarch and Kubera');
    expect(html).toContain('Net Worth');
    expect(html).not.toMatch(/\bNW\b/);
    expect(html).toContain('monarch.com/pricing');
    expect(html).toContain('kubera.com');
  });
});

describe('Changelog page', () => {
  it('matches VERSION_LOG.md with zero drift or invented entries', () => {
    const versionLog = fs.readFileSync(path.join(REPO_ROOT, 'VERSION_LOG.md'), 'utf8');
    const parsed = parseVersionLog(versionLog);
    const rendered = renderChangelogHtml(versionLog);
    const committed = fs.readFileSync(path.join(PUBLIC_DIR, 'changelog/index.html'), 'utf8');

    expect(parsed.entries.length).toBeGreaterThan(0);
    expect(committed).toBe(rendered);
    expect(committed).toContain(parsed.entries[0].version);
    expect(committed).toContain(parsed.entries[parsed.entries.length - 1].version);
  });
});
