import fs from 'node:fs';
import path from 'node:path';

const APP_DIR = path.resolve(__dirname, '..');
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
      'https://numaworth.com/compare/monarch-alternative/',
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

describe('Monarch and Kubera comparison page', () => {
  const html = fs.readFileSync(
    path.join(PUBLIC_DIR, 'compare/monarch-alternative/index.html'),
    'utf8'
  );

  it('compares Numa Pro, Monarch, and Kubera accurately and spells out Net Worth', () => {
    expect(html).toContain('Numa Pro vs Monarch and Kubera');
    expect(html).toContain('Net Worth');
    expect(html).not.toMatch(/\bNW\b/);
    expect(html).toContain('monarch.com/pricing');
    expect(html).toContain('kubera.com');

    // Finding 4: Monarch has an official MCP connector.
    expect(html).not.toMatch(/MCP agent support:\s*unverified/i);
    expect(html).toMatch(/official MCP connector/i);

    // Finding 5: Kubera documents Cash Forecast (limit omission claim to household budgeting).
    expect(html).not.toMatch(/rather than household budgeting or cash flow/i);
    expect(html).toMatch(/Cash Forecast/i);

    // Finding 6: Only web is public right now.
    expect(html).not.toMatch(/across web, iOS, and Android/i);
  });
});

describe('Existing public page links to new SEO pages', () => {
  it('links from /pricing to the comparison page', () => {
    const pricing = fs.readFileSync(path.join(PUBLIC_DIR, 'pricing.html'), 'utf8');
    expect(pricing).toContain('href="/compare/monarch-alternative/"');
  });
});
