import fs from 'node:fs';
import path from 'node:path';

const APP_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const CALC_JS_PATH = path.join(PUBLIC_DIR, 'free-tools/net-worth-calculator/calculator.js');

function loadCalculator() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(CALC_JS_PATH);
}

/** Minimal DOM harness to test mountCalculator() interactions without extra deps. */
function createFakeCalculatorDom() {
  type Listener = (ev?: { target: FakeEl; key?: string }) => void;

  let activeEl: FakeEl | null = null;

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
      add: (cls: string) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        set.add(cls);
        this.className = Array.from(set).join(' ');
      },
      remove: (cls: string) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        set.delete(cls);
        this.className = Array.from(set).join(' ');
      },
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

    get parentElement() {
      return this.parent;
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
      if (child.id) byId.set(child.id, child);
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

    dispatch(type: string, origin?: FakeEl, extra?: { key?: string }) {
      const target = origin ?? this;
      for (const fn of this.listeners[type] ?? []) fn({ target, ...(extra ?? {}) });
      if ((type === 'input' || type === 'focusout' || type === 'keydown') && this.parent) {
        this.parent.dispatch(type, target, extra);
      }
    }

    pressKey(key: string) {
      this.dispatch('keydown', this, { key });
    }

    click() {
      this.dispatch('click');
    }

    focus() {
      activeEl = this;
    }

    blur() {
      if (activeEl === this) activeEl = null;
      this.dispatch('focusout');
    }

    matches(selector: string): boolean {
      if (selector === 'input.amount') {
        return this.tagName === 'INPUT' && this.classList.contains('amount');
      }
      if (selector === '.calc-row[data-custom="true"]') {
        return this.classList.contains('calc-row') && this.attrs['data-custom'] === 'true';
      }
      if (selector === '.field-error') {
        return this.classList.contains('field-error');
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
    const fieldError = register(new FakeEl('p', { id: `${id}-error`, class: 'field-error', role: 'alert' }));
    fieldError.hidden = true;
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(fieldError);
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
    get activeElement() {
      return activeEl;
    },
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelectorAll: (sel: string) => root.querySelectorAll(sel),
    createElement: (tag: string) => new FakeEl(tag),
  };

  return {
    doc,
    netWorthEl,
    assetsTotalEl,
    liabilitiesTotalEl,
    currencySelect,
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

  it('provides valid XML listing only public routes including calculator and excluding changelog/private routes', () => {
    expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');

    const locs = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
    expect(locs).toEqual([
      'https://numaworth.com/',
      'https://numaworth.com/pricing',
      'https://numaworth.com/free-tools/net-worth-calculator/',
      'https://numaworth.com/compare/monarch-alternative/',
      'https://numaworth.com/privacy',
      'https://numaworth.com/terms',
      'https://numaworth.com/support',
      'https://numaworth.com/account-deletion',
    ]);

    const excludedPaths = [
      '/changelog', '/sign-in', '/auth', '/ask', '/settings', '/holdings', '/import',
      '/password', '/delete-account', '/earnings', '/movers', '/money-map',
      '/flow', '/plan', '/day', '/item', '/loan', '/person', '/position',
      '/tx', '/deleted',
    ];
    for (const excluded of excludedPaths) {
      expect(locs.some((url) => url.endsWith(excluded) || url.includes(`${excluded}/`))).toBe(false);
    }
  });

  it('serves /sitemap.xml as application/xml and configures calculator cache headers without changelog', () => {
    expect(headers).toMatch(/\/sitemap\.xml\s*\n\s*Content-Type:\s*application\/xml;\s*charset=utf-8/);
    expect(headers).toContain('/free-tools/net-worth-calculator/');
    expect(headers).toContain('/free-tools/net-worth-calculator/calculator.js');
    expect(headers).not.toContain('/changelog');
  });
});

describe('Scope exclusion: no /changelog/ files or links in Part 2', () => {
  it('contains no changelog HTML, generator script, or /changelog/ links', () => {
    expect(fs.existsSync(path.join(PUBLIC_DIR, 'changelog'))).toBe(false);
    expect(fs.existsSync(path.join(APP_DIR, 'scripts/generate-changelog.cjs'))).toBe(false);

    for (const rel of [
      'sitemap.xml',
      '_headers',
      'pricing.html',
      'compare/monarch-alternative/index.html',
      'free-tools/net-worth-calculator/index.html',
    ]) {
      const file = path.join(PUBLIC_DIR, rel);
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readFileSync(file, 'utf8')).not.toContain('/changelog');
    }
  });
});

describe('Net Worth calculator parsing and currency rules', () => {
  it('parses European, US, Swiss, and matching adjacent/spaced currency amounts accurately', () => {
    const calculator = loadCalculator();

    expect(calculator.parseAmountInput('250.000', 'EUR')).toEqual({ ok: true, value: 250000, empty: false });
    expect(calculator.parseAmountInput('1.234.567', 'EUR')).toEqual({ ok: true, value: 1234567, empty: false });
    expect(calculator.parseAmountInput("1'234'567", 'CHF')).toEqual({ ok: true, value: 1234567, empty: false });
    expect(calculator.parseAmountInput('12.500', 'EUR')).toEqual({ ok: true, value: 12500, empty: false });
    expect(calculator.parseAmountInput('12,500', 'EUR')).toEqual({ ok: true, value: 12500, empty: false });
    expect(calculator.parseAmountInput('12.50', 'EUR')).toEqual({ ok: true, value: 12.5, empty: false });
    expect(calculator.parseAmountInput('12,50', 'EUR')).toEqual({ ok: true, value: 12.5, empty: false });
    expect(calculator.parseAmountInput('1.234,50', 'EUR')).toEqual({ ok: true, value: 1234.5, empty: false });
    expect(calculator.parseAmountInput('0', 'EUR')).toEqual({ ok: true, value: 0, empty: false });
    expect(calculator.parseAmountInput('0.50', 'EUR')).toEqual({ ok: true, value: 0.5, empty: false });
    expect(calculator.parseAmountInput('0,50', 'EUR')).toEqual({ ok: true, value: 0.5, empty: false });
    expect(calculator.parseAmountInput('', 'EUR')).toEqual({ ok: true, value: 0, empty: true });

    // Adjacent and spaced currency tokens matching active currency
    expect(calculator.parseAmountInput('500 EUR', 'EUR')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('EUR500', 'EUR')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('500EUR', 'EUR')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('€500', 'EUR')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('CHF500', 'CHF')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('USD500', 'USD')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('$500', 'USD')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('GBP500', 'GBP')).toEqual({ ok: true, value: 500, empty: false });
    expect(calculator.parseAmountInput('£500', 'GBP')).toEqual({ ok: true, value: 500, empty: false });

    // Property 250.000 minus mortgage 180.000 equals 70,000
    expect(calculator.calculateNetWorth(['250.000'], ['180.000'], 'EUR').netWorth).toBe(70000);
  });

  it('rejects mismatched and conflicting currency annotations', () => {
    const calculator = loadCalculator();

    // Mismatched with active EUR
    for (const bad of ['500 USD', '$500', 'USD500', '10000 USD', '£500', 'GBP500', 'CHF500', '500 CHF']) {
      const res = calculator.parseAmountInput(bad, 'EUR');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/EUR/i);
    }

    // Mismatched with active USD
    for (const bad of ['500 EUR', '€500', 'EUR500', '£500', 'CHF500']) {
      const res = calculator.parseAmountInput(bad, 'USD');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/USD/i);
    }

    // Conflicting currency annotations in a single entry
    for (const bad of ['USD 500 EUR', '$500 €', '€500 USD', 'CHF 500 EUR', '£500 $']) {
      const res = calculator.parseAmountInput(bad, 'EUR');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/conflict/i);
    }
  });

  it('never misreads 0.500 or 0,500 as 500 and rejects unreadable or negative inputs', () => {
    const calculator = loadCalculator();

    const dotZero = calculator.parseAmountInput('0.500', 'EUR');
    expect(dotZero.ok).toBe(false);
    expect(dotZero.value).not.toBe(500);

    const commaZero = calculator.parseAmountInput('0,500', 'EUR');
    expect(commaZero.ok).toBe(false);
    expect(commaZero.value).not.toBe(500);

    for (const bad of ['12k', '-500', '-€500', 'garbage text', '100 EUR 200', 'x'.repeat(100)]) {
      expect(calculator.parseAmountInput(bad, 'EUR').ok).toBe(false);
    }
  });

  it('calculates positive, zero, and negative Net Worth accurately', () => {
    const calculator = loadCalculator();

    expect(calculator.calculateNetWorth(['10000', '2500.50'], ['3000'], 'EUR')).toEqual({
      totalAssets: 12500.5,
      totalLiabilities: 3000,
      netWorth: 9500.5,
      assetShare: 80.6,
      liabilityShare: 19.4,
    });

    expect(calculator.calculateNetWorth(['1000'], ['4500'], 'EUR')).toEqual({
      totalAssets: 1000,
      totalLiabilities: 4500,
      netWorth: -3500,
      assetShare: 18.2,
      liabilityShare: 81.8,
    });

    expect(calculator.calculateNetWorth([], [], 'EUR')).toEqual({
      totalAssets: 0,
      totalLiabilities: 0,
      netWorth: 0,
      assetShare: 0,
      liabilityShare: 0,
    });
  });
});

describe('Net Worth calculator DOM behavior and accessibility', () => {
  it('revalidates all existing entries when the currency selector changes', () => {
    const calculator = loadCalculator();
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const cash = dom.byId.get('asset-cash')!;
    const cashErr = dom.byId.get('asset-cash-error')!;

    cash.value = '500 EUR';
    cash.dispatch('input');
    expect(dom.errorEl.hidden).toBe(true);
    expect(cashErr.hidden).toBe(true);
    expect(dom.netWorthEl.textContent).toBe('€500.00');

    // Switch currency selector to USD — existing "500 EUR" must immediately error
    dom.currencySelect.value = 'USD';
    dom.currencySelect.dispatch('change');
    expect(dom.errorEl.hidden).toBe(false);
    expect(cashErr.hidden).toBe(false);
    expect(cash.getAttribute('aria-invalid')).toBe('true');
    expect(cash.getAttribute('aria-describedby')).toBe('asset-cash-error');

    // Switching back to EUR clears the error and restores €500.00
    dom.currencySelect.value = 'EUR';
    dom.currencySelect.dispatch('change');
    expect(dom.errorEl.hidden).toBe(true);
    expect(cashErr.hidden).toBe(true);
    expect(cash.getAttribute('aria-invalid')).toBeNull();
    expect(dom.netWorthEl.textContent).toBe('€500.00');
  });

  it('rejects 10000 USD asset against 10000 EUR liability under EUR instead of showing €0.00 silently', () => {
    const calculator = loadCalculator();
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const cash = dom.byId.get('asset-cash')!;
    const loans = dom.byId.get('liability-loans')!;
    cash.value = '10000 USD';
    loans.value = '10000 EUR';
    cash.dispatch('input');
    loans.dispatch('input');

    expect(dom.errorEl.hidden).toBe(false);
    expect(dom.byId.get('asset-cash-error')!.hidden).toBe(false);
    expect(dom.byId.get('liability-loans-error')!.hidden).toBe(true);
  });

  it('attaches inline aria-describedby errors on lower fields and clamps long invalid input', () => {
    const calculator = loadCalculator();
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const lowerDebt = dom.byId.get('liability-other')!;
    const lowerErr = dom.byId.get('liability-other-error')!;
    const longBad = 'x'.repeat(100);

    lowerDebt.value = longBad;
    lowerDebt.dispatch('input');

    expect(lowerErr.hidden).toBe(false);
    expect(lowerDebt.getAttribute('aria-invalid')).toBe('true');
    expect(lowerDebt.getAttribute('aria-describedby')).toBe('liability-other-error');
    expect(dom.errorEl.hidden).toBe(false);
    expect(dom.errorEl.textContent).not.toContain(longBad);
    expect(dom.errorEl.textContent).toContain('…');
  });

  it('avoids mid-typing error flashes and zero drops for 1.234,50 and validates on blur', () => {
    const calculator = loadCalculator();
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const cash = dom.byId.get('asset-cash')!;
    const cashErr = dom.byId.get('asset-cash-error')!;
    cash.focus();

    const expectedByStep: [string, string][] = [
      ['1', '€1.00'],
      ['1.', '€1.00'],
      ['1.2', '€1.20'],
      ['1.23', '€1.23'],
      ['1.234', '€1,234.00'],
      ['1.234,', '€1,234.00'],
      ['1.234,5', '€1,234.50'],
      ['1.234,50', '€1,234.50'],
    ];
    for (const [step, expectedTotal] of expectedByStep) {
      cash.value = step;
      cash.dispatch('input');
      expect(cashErr.hidden).toBe(true);
      expect(dom.errorEl.hidden).toBe(true);
      expect(dom.netWorthEl.textContent).toBe(expectedTotal);
    }

    // Leaving an unfinished trailing separator and blurring must show the error
    cash.value = '1.234,';
    cash.dispatch('input');
    expect(cashErr.hidden).toBe(true);
    expect(dom.netWorthEl.textContent).toBe('€1,234.00');
    cash.blur();
    expect(cashErr.hidden).toBe(false);
    expect(dom.errorEl.hidden).toBe(false);
  });

  it('retains provisional value for 250.000, while focused and validates immediately on Enter', () => {
    const calculator = loadCalculator();
    const dom = createFakeCalculatorDom();
    calculator.mountCalculator(dom.doc);

    const property = dom.byId.get('asset-property')!;
    const propertyErr = dom.byId.get('asset-property-error')!;
    const mortgage = dom.byId.get('liability-mortgage')!;

    mortgage.value = '180.000';
    mortgage.dispatch('input');

    property.focus();
    for (const step of ['250.000', '250.000,', '250.000,0', '250.000,00']) {
      property.value = step;
      property.dispatch('input');
      expect(dom.netWorthEl.textContent).toBe('€70,000.00');
      expect(propertyErr.hidden).toBe(true);
    }

    // Pressing Enter while still focused on unfinished "250.000," must flag the error immediately
    property.value = '250.000,';
    property.dispatch('input');
    expect(dom.netWorthEl.textContent).toBe('€70,000.00');
    expect(propertyErr.hidden).toBe(true);

    property.pressKey('Enter');
    expect(propertyErr.hidden).toBe(false);
    expect(dom.errorEl.hidden).toBe(false);
    expect(property.getAttribute('aria-invalid')).toBe('true');
    expect(property.getAttribute('aria-describedby')).toBe('asset-property-error');

    // Recovering to "250.000,00" clears the error and restores €70,000.00
    property.value = '250.000,00';
    property.dispatch('input');
    expect(propertyErr.hidden).toBe(true);
    expect(dom.errorEl.hidden).toBe(true);
    expect(dom.netWorthEl.textContent).toBe('€70,000.00');
  });

  it('clears custom rows when loading sample figures so prior custom debts do not skew the sample', () => {
    const calculator = loadCalculator();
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

  it('spells out Net Worth without shorthand and includes inline error hooks and wrapping styles', () => {
    const html = fs.readFileSync(
      path.join(PUBLIC_DIR, 'free-tools/net-worth-calculator/index.html'),
      'utf8'
    );
    const css = fs.readFileSync(path.join(PUBLIC_DIR, 'pages.css'), 'utf8');

    expect(html).toContain('<h1>Net Worth Calculator</h1>');
    expect(html).toContain('id="calc-error"');
    expect(html).toContain('id="liability-other-error"');
    expect(html).not.toMatch(/\bNW\b/);
    expect(css).toMatch(/\.calc-error[\s\S]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.field-error[\s\S]*overflow-wrap:\s*anywhere/);
  });
});

describe('Monarch and Kubera comparison page', () => {
  const html = fs.readFileSync(
    path.join(PUBLIC_DIR, 'compare/monarch-alternative/index.html'),
    'utf8'
  );

  it('compares Numa Pro, Monarch, and Kubera accurately, spells out Net Worth, and links to the calculator', () => {
    expect(html).toContain('Numa Pro vs Monarch and Kubera');
    expect(html).toContain('Net Worth');
    expect(html).not.toMatch(/\bNW\b/);
    expect(html).toContain('monarch.com/pricing');
    expect(html).toContain('kubera.com');
    expect(html).not.toMatch(/MCP agent support:\s*unverified/i);
    expect(html).toMatch(/official MCP connector/i);
    expect(html).not.toMatch(/rather than household budgeting or cash flow/i);
    expect(html).toMatch(/Cash Forecast/i);
    expect(html).not.toMatch(/across web, iOS, and Android/i);
    expect(html).toContain('href="/free-tools/net-worth-calculator/"');
  });
});

describe('Existing public page links to new SEO pages', () => {
  it('links from /pricing to both the comparison page and Net Worth Calculator', () => {
    const pricing = fs.readFileSync(path.join(PUBLIC_DIR, 'pricing.html'), 'utf8');
    expect(pricing).toContain('href="/compare/monarch-alternative/"');
    expect(pricing).toContain('href="/free-tools/net-worth-calculator/"');
  });
});

const DIST_DIR = path.join(APP_DIR, 'dist');

type PublicHtmlPage = {
  route: string;
  sourceFile: string;
  distFile: string;
  canonical: string;
};

const INDEXABLE_PAGES: PublicHtmlPage[] = [
  {
    route: '/',
    sourceFile: path.join(PUBLIC_DIR, 'index.html'),
    distFile: path.join(DIST_DIR, 'index.html'),
    canonical: 'https://numaworth.com/',
  },
  {
    route: '/pricing',
    sourceFile: path.join(PUBLIC_DIR, 'pricing.html'),
    distFile: path.join(DIST_DIR, 'pricing.html'),
    canonical: 'https://numaworth.com/pricing',
  },
  {
    route: '/free-tools/net-worth-calculator/',
    sourceFile: path.join(PUBLIC_DIR, 'free-tools/net-worth-calculator/index.html'),
    distFile: path.join(DIST_DIR, 'free-tools/net-worth-calculator/index.html'),
    canonical: 'https://numaworth.com/free-tools/net-worth-calculator/',
  },
];

function stripTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&');
}

function wordCount(html: string): number {
  return stripTags(html)
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean).length;
}

function firstH1(html: string): string {
  const match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return match ? stripTags(match[1]).replace(/\s+/g, ' ').trim() : '';
}

function metaDescription(html: string): string {
  const match = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)
    ?? html.match(/<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i);
  return match?.[1]?.trim() ?? '';
}

function canonicalHref(html: string): string {
  const match = html.match(/<link\s+[^>]*rel=["']canonical["'][^>]*>/i);
  if (!match) return '';
  const href = match[0].match(/href=["']([^"']+)["']/i);
  return href?.[1] ?? '';
}

function jsonLdBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  const re = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    blocks.push(JSON.parse(match[1]));
  }
  return blocks;
}

function jsonLdTypes(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(jsonLdTypes);
  const record = value as Record<string, unknown>;
  const types: string[] = [];
  const rawType = record['@type'];
  if (typeof rawType === 'string') types.push(rawType);
  if (Array.isArray(rawType)) {
    for (const item of rawType) {
      if (typeof item === 'string') types.push(item);
    }
  }
  if (record['@graph']) types.push(...jsonLdTypes(record['@graph']));
  return types;
}

function loadRawHtml(page: PublicHtmlPage): string {
  if (fs.existsSync(page.distFile)) return fs.readFileSync(page.distFile, 'utf8');
  return fs.readFileSync(page.sourceFile, 'utf8');
}

describe('Indexable public HTML without JavaScript', () => {
  it.each(INDEXABLE_PAGES)(
    '$route raw HTML has a product h1, 200+ words, canonical, meta description and JSON-LD',
    (page) => {
      const html = loadRawHtml(page);
      const h1 = firstH1(html);

      expect(h1.length).toBeGreaterThan(0);
      expect(h1).not.toMatch(/opening numa pro/i);
      if (page.route === '/') {
        // The startup shell stays visible until the app boots. Keep its copy from
        // matching strings the signed-in journeys wait for, such as "Your money,".
        expect(html).not.toMatch(/Your money,/);
        expect(html).not.toMatch(/What you own/i);
      }
      if (page.route === '/free-tools/net-worth-calculator/') {
        expect(h1).toMatch(/net worth calculator/i);
        expect(stripTags(html)).toMatch(/numa pro/i);
      } else {
        expect(h1).toMatch(/numa pro/i);
      }
      expect(wordCount(html)).toBeGreaterThanOrEqual(200);
      expect(canonicalHref(html)).toBe(page.canonical);
      expect(metaDescription(html).length).toBeGreaterThan(20);

      const blocks = jsonLdBlocks(html);
      expect(blocks.length).toBeGreaterThanOrEqual(1);
      const types = blocks.flatMap(jsonLdTypes);
      expect(types.some((type) => ['SoftwareApplication', 'WebSite', 'WebApplication', 'WebPage'].includes(type))).toBe(true);
    },
  );
});
