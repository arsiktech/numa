/* Browser Net Worth calculator with CommonJS export for unit tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        api.mountCalculator(document);
      });
    } else {
      api.mountCalculator(document);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SAMPLE_VALUES = {
    'asset-cash': '8500',
    'asset-savings': '16300',
    'asset-investments': '43600',
    'asset-crypto': '4200',
    'asset-property': '0',
    'asset-other': '0',
    'liability-mortgage': '0',
    'liability-cards': '1200',
    'liability-loans': '10800',
    'liability-other': '0',
  };

  /**
   * Parses a user-entered monetary amount with structured validation.
   * Accepts:
   * - Plain numbers (e.g. "12500", "12.50", "12,50")
   * - Dot or comma 3-digit thousands groups (e.g. "250.000", "1.234.567", "12.500", "12,500", "12,500.50", "12.500,50")
   * - Swiss apostrophe or space 3-digit thousands groups (e.g. "1'234'567", "1 234 567")
   * - Optional leading/trailing currency symbols (€, $, £) or codes (EUR, USD, GBP, CHF)
   * Rejects negative values, suffixes like "12k", and malformed text with an error message.
   */
  function parseAmountInput(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) {
        return { ok: false, value: 0, error: 'Enter a plain positive number.' };
      }
      if (raw < 0) {
        return { ok: false, value: 0, error: 'Enter a positive amount (put debts under Liabilities).' };
      }
      return { ok: true, value: raw, empty: false };
    }

    if (typeof raw !== 'string') {
      return { ok: false, value: 0, error: 'Enter a plain positive number.' };
    }

    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: true, value: 0, empty: true };
    }

    const stripped = trimmed
      .replace(/^(?:[€$£]|(?:EUR|USD|GBP|CHF)\b)\s*/i, '')
      .replace(/\s*(?:[€$£]|\b(?:EUR|USD|GBP|CHF))$/i, '')
      .trim();

    if (!stripped) {
      return { ok: false, value: 0, error: 'Enter a plain positive number (for example 12,500 or 12.50).' };
    }

    if (/^[-−]/.test(stripped)) {
      return { ok: false, value: 0, error: 'Enter a positive amount (put debts under Liabilities).' };
    }

    let normalized = null;

    if (/^\d+$/.test(stripped)) {
      normalized = stripped;
    } else if (/^\d{1,3}(?:['’\u00A0\u202F ]\d{3})+(?:[.,]\d{1,2})?$/.test(stripped)) {
      normalized = stripped.replace(/['’\u00A0\u202F ]/g, '').replace(',', '.');
    } else if (stripped.includes('.') && stripped.includes(',')) {
      if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/,/g, '');
      } else if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/\./g, '').replace(',', '.');
      }
    } else if (stripped.includes('.')) {
      if (/^\d{1,3}(?:\.\d{3})+$/.test(stripped)) {
        normalized = stripped.replace(/\./g, '');
      } else if (/^\d*\.\d{1,2}$/.test(stripped)) {
        normalized = stripped;
      }
    } else if (stripped.includes(',')) {
      if (/^\d{1,3}(?:,\d{3})+$/.test(stripped)) {
        normalized = stripped.replace(/,/g, '');
      } else if (/^\d*,\d{1,2}$/.test(stripped)) {
        normalized = stripped.replace(',', '.');
      }
    }

    if (normalized === null) {
      return { ok: false, value: 0, error: 'Enter a plain positive number (for example 12,500 or 12.50).' };
    }

    const value = Number(normalized);
    if (!Number.isFinite(value) || value < 0) {
      return { ok: false, value: 0, error: 'Enter a plain positive number (for example 12,500 or 12.50).' };
    }
    return { ok: true, value: value, empty: false };
  }

  function parseAmount(raw) {
    const parsed = parseAmountInput(raw);
    return parsed.ok ? parsed.value : 0;
  }

  function calculateNetWorth(assets, liabilities) {
    const totalAssets = assets.reduce(function (sum, item) {
      return sum + parseAmount(item);
    }, 0);
    const totalLiabilities = liabilities.reduce(function (sum, item) {
      return sum + parseAmount(item);
    }, 0);
    const netWorth = totalAssets - totalLiabilities;
    const gross = totalAssets + totalLiabilities;
    const assetShare = gross > 0 ? (totalAssets / gross) * 100 : 0;
    const liabilityShare = gross > 0 ? (totalLiabilities / gross) * 100 : 0;
    return {
      totalAssets: Math.round(totalAssets * 100) / 100,
      totalLiabilities: Math.round(totalLiabilities * 100) / 100,
      netWorth: Math.round(netWorth * 100) / 100,
      assetShare: Math.round(assetShare * 10) / 10,
      liabilityShare: Math.round(liabilityShare * 10) / 10,
    };
  }

  function formatMoney(amount, currency) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency || 'EUR',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return (currency || 'EUR') + ' ' + amount.toFixed(2);
    }
  }

  function labelForInput(input) {
    const parent = input.parent || input.parentElement;
    if (parent && typeof parent.querySelector === 'function') {
      const label = parent.querySelector('label');
      if (label && label.textContent && label.textContent.trim()) {
        return label.textContent.trim();
      }
      const nameInput = parent.querySelector('input:not(.amount)');
      if (nameInput && nameInput.value && nameInput.value.trim()) {
        return nameInput.value.trim();
      }
    }
    if (typeof input.getAttribute === 'function') {
      const aria = input.getAttribute('aria-label');
      if (aria) return aria;
    }
    return 'Amount';
  }

  function mountCalculator(doc) {
    const netWorthEl = doc.getElementById('net-worth-total');
    const assetsTotalEl = doc.getElementById('assets-total');
    const liabilitiesTotalEl = doc.getElementById('liabilities-total');
    const barAssetsEl = doc.getElementById('bar-assets');
    const barLiabilitiesEl = doc.getElementById('bar-liabilities');
    const currencySelect = doc.getElementById('currency-select');
    const assetsContainer = doc.getElementById('assets-rows');
    const liabilitiesContainer = doc.getElementById('liabilities-rows');
    const addAssetBtn = doc.getElementById('add-asset');
    const addLiabilityBtn = doc.getElementById('add-liability');
    const loadExampleBtn = doc.getElementById('load-example');
    const resetBtn = doc.getElementById('reset-calc');
    const sampleNoteEl = doc.getElementById('sample-note');
    const errorEl = doc.getElementById('calc-error');

    if (!netWorthEl || !assetsContainer || !liabilitiesContainer) return;

    let customCounter = 0;

    function removeCustomRows() {
      Array.from(doc.querySelectorAll('.calc-row[data-custom="true"]')).forEach(function (row) {
        row.remove();
      });
    }

    function update() {
      const currency = currencySelect ? currencySelect.value : 'EUR';
      const assetInputs = Array.from(assetsContainer.querySelectorAll('input.amount'));
      const liabilityInputs = Array.from(liabilitiesContainer.querySelectorAll('input.amount'));
      const invalidEntries = [];

      function inspect(inputs) {
        return inputs.map(function (el) {
          const parsed = parseAmountInput(el.value);
          if (!parsed.ok) {
            el.setAttribute('aria-invalid', 'true');
            if (el.classList) el.classList.add ? el.classList.add('is-invalid') : el.classList.toggle('is-invalid', true);
            invalidEntries.push({ label: labelForInput(el), raw: String(el.value).trim(), error: parsed.error });
            return 0;
          }
          if (typeof el.removeAttribute === 'function') el.removeAttribute('aria-invalid');
          if (el.classList) el.classList.remove ? el.classList.remove('is-invalid') : el.classList.toggle('is-invalid', false);
          return parsed.value;
        });
      }

      const result = calculateNetWorth(inspect(assetInputs), inspect(liabilityInputs));

      netWorthEl.textContent = formatMoney(result.netWorth, currency);
      netWorthEl.classList.toggle('positive', result.netWorth > 0);
      netWorthEl.classList.toggle('negative', result.netWorth < 0);

      if (assetsTotalEl) assetsTotalEl.textContent = formatMoney(result.totalAssets, currency);
      if (liabilitiesTotalEl) liabilitiesTotalEl.textContent = formatMoney(result.totalLiabilities, currency);
      if (barAssetsEl) barAssetsEl.style.width = result.assetShare + '%';
      if (barLiabilitiesEl) barLiabilitiesEl.style.width = result.liabilityShare + '%';

      if (errorEl) {
        if (invalidEntries.length > 0) {
          const first = invalidEntries[0];
          const extra = invalidEntries.length > 1 ? ' (+' + (invalidEntries.length - 1) + ' more)' : '';
          errorEl.textContent =
            'Could not read ' + first.label + ' ("' + first.raw + '")' + extra + '. ' + first.error;
          errorEl.hidden = false;
        } else {
          errorEl.textContent = '';
          errorEl.hidden = true;
        }
      }
    }

    function addCustomRow(kind) {
      customCounter += 1;
      const container = kind === 'asset' ? assetsContainer : liabilitiesContainer;
      const row = doc.createElement('div');
      row.className = 'calc-row has-remove';
      row.setAttribute('data-kind', kind);
      row.setAttribute('data-custom', 'true');

      const nameInput = doc.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'calc-input';
      nameInput.placeholder = kind === 'asset' ? 'Asset name' : 'Liability name';
      nameInput.setAttribute('aria-label', (kind === 'asset' ? 'Custom asset name ' : 'Custom liability name ') + customCounter);

      const amountInput = doc.createElement('input');
      amountInput.type = 'text';
      amountInput.inputMode = 'decimal';
      amountInput.className = 'calc-input amount';
      amountInput.placeholder = '0';
      amountInput.autocomplete = 'off';
      amountInput.setAttribute('aria-label', (kind === 'asset' ? 'Custom asset amount ' : 'Custom liability amount ') + customCounter);

      const removeBtn = doc.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn-remove';
      removeBtn.textContent = '×';
      removeBtn.setAttribute('aria-label', 'Remove line');
      removeBtn.addEventListener('click', function () {
        row.remove();
        update();
      });

      row.appendChild(nameInput);
      row.appendChild(amountInput);
      row.appendChild(removeBtn);
      container.appendChild(row);
      nameInput.focus();
    }

    function onInput() {
      if (sampleNoteEl) sampleNoteEl.hidden = true;
      update();
    }

    assetsContainer.addEventListener('input', onInput);
    liabilitiesContainer.addEventListener('input', onInput);
    if (currencySelect) currencySelect.addEventListener('change', update);
    if (addAssetBtn) addAssetBtn.addEventListener('click', function () { addCustomRow('asset'); });
    if (addLiabilityBtn) addLiabilityBtn.addEventListener('click', function () { addCustomRow('liability'); });

    if (loadExampleBtn) {
      loadExampleBtn.addEventListener('click', function () {
        removeCustomRows();
        Object.keys(SAMPLE_VALUES).forEach(function (id) {
          const el = doc.getElementById(id);
          if (el) el.value = SAMPLE_VALUES[id];
        });
        if (sampleNoteEl) sampleNoteEl.hidden = false;
        update();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        removeCustomRows();
        Array.from(doc.querySelectorAll('input.amount')).forEach(function (el) {
          el.value = '';
        });
        if (sampleNoteEl) sampleNoteEl.hidden = true;
        update();
      });
    }

    update();
  }

  return {
    parseAmountInput: parseAmountInput,
    parseAmount: parseAmount,
    calculateNetWorth: calculateNetWorth,
    formatMoney: formatMoney,
    mountCalculator: mountCalculator,
  };
});
