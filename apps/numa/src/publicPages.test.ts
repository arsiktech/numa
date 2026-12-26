import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const calculator = require('../public/free-tools/net-worth-calculator/calculator.js');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parseVersionLog, renderChangelogHtml } = require('../scripts/generate-changelog.cjs');

const APP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_DIR, '../..');
const PUBLIC_DIR = path.join(APP_DIR, 'public');

/** Minimal DOM harness to test mountCalculator() interactions without extra deps. */
function createFakeCalculatorDom() {
  type Listener = (ev?: unknown) => void;
  class FakeEl {
    tagName: string;
    id = '';
    className = '';
    textContent = '';
    value = '';
    hidden = false;
    type = '';
    inputMode = '';
    placeholder = '';
    autocomplete = '';
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    children: FakeEl[] = [];
    parent: FakeEl | null = null;
    listeners: Record<string, Listener[]> = {};
    classList = {
      toggle: (cls: string, force?: boolean) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        if (force === undefined ? !set.has(cls) : force) set.add(cls);
        else set.delete(cls);
        this.className = Array.from(set).join(' ');
      },
      contains: (cls: string) => this.className.split(/\s+/).includes(cls),
    };

    constructor(tagName: string, attrs: Record<string, string> = {}) {
      this.tagName = tagName.toUpperCase();
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'id') this.id = v;
        else if (k === 'class') this.className = v;
        else this.attrs[k] = v;
      }
    }

    setAttribute(name: string, value: string) {
      if (name === 'id') this.id = value;
      else if (name === 'class') this.className = value;
      else this.attrs[name] = value;
    }

    getAttribute(name: string) {
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.className || null;
      return name in this.attrs ? this.attrs[name] : null;
    }

    removeAttribute(name: string) {
      delete this.attrs[name];
    }

    appendChild(child: FakeEl) {
      child.parent = this;
      this.children.push(child);
      return child;
    }

    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }

    addEventListener(type: string, fn: Listener) {
      (this.listeners[type] ||= []).push(fn);
    }

    dispatch(type: string) {
      for (const fn of this.listeners[type] ?? []) fn({ target: this });
      if (type === 'input' && this.parent) this.parent.dispatch(type);
    }

    click() {
      this.dispatch('click');
    }

    focus() {
      // no-op
    }

    matches(selector: string): boolean {
      if (selector === 'input.amount') {
        return this.tagName === 'INPUT' && this.classList.contains('amount');
      }
      if (selector === '.calc-row[data-custom="true"]') {
        return this.classList.contains('calc-row') && this.attrs['data-custom'] === 'true';
      }
      if (selector === 'label') {
        return this.tagName === 'LABEL';
      }
      if (selector === 'input:not(.amount)') {
        return this.tagName === 'INPUT' && !this.classList.contains('amount');
      }
      return false;
    }

    querySelector(selector: string): FakeEl | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }

    querySelectorAll(selector: string): FakeEl[] {
      const out: FakeEl[] = [];
      const walk = (node: FakeEl) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  const root = new FakeEl('div');
  const byId = new Map<string, FakeEl>();
  const register = (el: FakeEl) => {
    if (el.id) byId.set(el.id, el);
    return el;
  };

  const netWorthEl = register(new FakeEl('p', { id: 'net-worth-total' }));
  const assetsTotalEl = register(new FakeEl('dd', { id: 'assets-total' }));
  const liabilitiesTotalEl = register(new FakeEl('dd', { id: 'liabilities-total' }));
  const barAssetsEl = register(new FakeEl('div', { id: 'bar-assets' }));
  const barLiabilitiesEl = register(new FakeEl('div', { id: 'bar-liabilities' }));
  const currencySelect = register(new FakeEl('select', { id: 'currency-select' }));
  currencySelect.value = 'EUR';
  const assetsContainer = register(new FakeEl('div', { id: 'assets-rows' }));
  const liabilitiesContainer = register(new FakeEl('div', { id: 'liabilities-rows' }));
  const addAssetBtn = register(new FakeEl('button', { id: 'add-asset' }));
  const addLiabilityBtn = register(new FakeEl('button', { id: 'add-liability' }));
  const loadExampleBtn = register(new FakeEl('button', { id: 'load-example' }));
  const resetBtn = register(new FakeEl('button', { id: 'reset-calc' }));
  const sampleNoteEl = register(new FakeEl('p', { id: 'sample-note' }));
  sampleNoteEl.hidden = true;
  const errorEl = register(new FakeEl('p', { id: 'calc-error' }));
  errorEl.hidden = true;

  for (const el of [
    netWorthEl, assetsTotalEl, liabilitiesTotalEl, barAssetsEl, barLiabilitiesEl,
    currencySelect, assetsContainer, liabilitiesContainer, addAssetBtn,
    addLiabilityBtn, loadExampleBtn, resetBtn, sampleNoteEl, errorEl,
  ]) {
    root.appendChild(el);
  }

  const addStarterRow = (container: FakeEl, kind: string, id: string, labelText: string) => {
    const row = new FakeEl('div', { class: 'calc-row', 'data-kind': kind });
    const label = new FakeEl('label', { for: id });
    label.textContent = labelText;
    const input = register(new FakeEl('input', { id, class: 'calc-input amount' }));
    row.appendChild(label);
    row.appendChild(input);
    container.appendChild(row);
    return input;
  };

  addStarterRow(assetsContainer, 'asset', 'asset-cash', 'Cash and checking');
  addStarterRow(assetsContainer, 'asset', 'asset-savings', 'Savings accounts');
  addStarterRow(assetsContainer, 'asset', 'asset-investments', 'Investments (stocks, ETFs, funds)');
  addStarterRow(assetsContainer, 'asset', 'asset-crypto', 'Crypto');
  addStarterRow(assetsContainer, 'asset', 'asset-property', 'Property and real estate');
  addStarterRow(assetsContainer, 'asset', 'asset-other', 'Other assets');
  addStarterRow(liabilitiesContainer, 'liability', 'liability-mortgage', 'Mortgage');
  addStarterRow(liabilitiesContainer, 'liability', 'liability-cards', 'Credit card balances');
  addStarterRow(liabilitiesContainer, 'liability', 'liability-loans', 'Student or personal loans');
  addStarterRow(liabilitiesContainer, 'liability', 'liability-other', 'Other debts');

  const doc = {
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelectorAll: (sel: string) => root.querySelectorAll(sel),
    createElement: (tag: string) => new FakeEl(tag),
  };

  return {
    doc,
    netWorthEl,
    assetsTotalEl,
    liabilitiesTotalEl,
    assetsContainer,
    liabilitiesContainer,
    addAssetBtn,
    addLiabilityBtn,
    loadExampleBtn,
    resetBtn,
    sampleNoteEl,
    errorEl,
    byId,
  };
}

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
  it('parses European, US, Swiss, and currency-annotated amounts and flags unreadable input', () => {
    expect(typeof calculator.parseAmountInput).toBe('function');

    expect(calculator.parseAmountInput('250.000')).toEqual({ ok: true, value: 250000, empty: false });
    expect(calculator.parseAmountInput('1.234.567')).toEqual({ ok: true, value: 1234567, empty: false });
    expect(calculator.parseAmountInput("1'234'567")).toEqual({ ok: true, value: 1234567, empty: false });
    expect(calculator.parseAmountInput('12.500')).toEqual({ ok: true, value: 12500, empty: false });
    expect(calculator.parseAmountInput('12,500')).toEqual({ ok: true, value: 12500, empty: false });
    expect(calculator.parseAmountInput('12.50')).toEqual({ ok: true, value: 12.5, empty: false });
    expect(calculator.parseAmountInput('12,50')).toEqual({ ok: true, value: 12.5, empty: false });
    expect(calculator.parseAmountInput('500 EUR')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('€500')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('')).toEqual({ ok: true, value: 0, empty: true });

    expect(calculator.parseAmountInput('12k').ok).toBe(false);
    expect(calculator.parseAmountInput('-500').ok).toBe(false);
    expect(calculator.parseAmountInput('garbage text').ok).toBe(false);

    // Property 250.000 minus mortgage 180.000 must equal 70,000 (not 70).
    expect(calculator.calculateNetWorth(['250.000'], ['180.000']).netWorth).toBe(70000);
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

  it('shows a visible error for unreadable input instead of silently treating it as zero', () => {
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const cash = dom.byId.get('asset-cash')!;
    cash.value = '12k';
    cash.dispatch('input');

    expect(dom.errorEl.hidden).toBe(false);
    expect(dom.errorEl.textContent).toContain('12k');
    expect(cash.getAttribute('aria-invalid')).toBe('true');

    cash.value = '500 EUR';
    cash.dispatch('input');

    expect(dom.errorEl.hidden).toBe(true);
    expect(cash.getAttribute('aria-invalid')).toBeNull();
    expect(dom.netWorthEl.textContent).toBe('€500.00');
  });

  it('clears custom rows when loading sample figures so prior custom debts do not skew the sample', () => {
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    dom.addLiabilityBtn.click();
    const customAmount = dom.liabilitiesContainer.querySelectorAll('input.amount').slice(-1)[0];
    customAmount.value = '10000';
    customAmount.dispatch('input');
    expect(dom.netWorthEl.textContent).toBe('-€10,000.00');

    dom.loadExampleBtn.click();

    expect(dom.doc.querySelectorAll('.calc-row[data-custom="true"]').length).toBe(0);
    expect(dom.netWorthEl.textContent).toBe('€60,600.00');
  });

  it('spells out Net Worth without shorthand and includes an error alert element', () => {
    const html = fs.readFileSync(
      path.join(PUBLIC_DIR, 'free-tools/net-worth-calculator/index.html'),
      'utf8'
    );
    expect(html).toContain('<h1>Net Worth Calculator</h1>');
    expect(html).toContain('id="calc-error"');
    expect(html).not.toMatch(/\bNW\b/);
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

describe('Changelog page', () => {
  it('matches generator output from VERSION_LOG.md and excludes internal or old-app-only notes', () => {
    const versionLog = fs.readFileSync(path.join(REPO_ROOT, 'VERSION_LOG.md'), 'utf8');
    const parsed = parseVersionLog(versionLog);
    const rendered = renderChangelogHtml(versionLog);
    const committed = fs.readFileSync(path.join(PUBLIC_DIR, 'changelog/index.html'), 'utf8');

    expect(parsed.entries.length).toBeGreaterThan(0);
    expect(committed).toBe(rendered);

    const forbidden = [
      'AI Gateway',
      'no credits',
      'local candidate',
      'package.json',
      '5.7/10',
      'scored the app',
      'cross-account preference leak',
      'Shared Pot',
      'invite links',
      'podInvites',
      'MoneyPod',
      'Citrus',
      'Buckets',
      'Moralis',
      'TestFlight',
      'Playwright',
      'tsc -b',
      'multi-agent',
      '8-agent',
      'sidebar marker',
    ];
    for (const phrase of forbidden) {
      expect(committed.toLowerCase()).not.toContain(phrase.toLowerCase());
    }
  });
});

describe('Existing public page links to new SEO pages', () => {
  it('links from /pricing to the new public pages', () => {
    const pricing = fs.readFileSync(path.join(PUBLIC_DIR, 'pricing.html'), 'utf8');
    expect(pricing).toContain('href="/free-tools/net-worth-calculator/"');
    expect(pricing).toContain('href="/compare/monarch-alternative/"');
    expect(pricing).toContain('href="/changelog/"');
  });
});
