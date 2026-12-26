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
   * Parses a user-entered monetary amount into a non-negative finite number.
   * Accepts commas as thousands separators (e.g. "12,500.50") or European
   * decimals when a single comma has 1-2 trailing digits (e.g. "1250,50").
   */
  function parseAmount(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? raw : 0;
    }
    if (typeof raw !== 'string') return 0;
    const cleaned = raw.trim().replace(/[\s€$£CHF]/gi, '');
    if (!cleaned) return 0;

    let normalized = cleaned;
    const hasComma = normalized.includes(',');
    const hasDot = normalized.includes('.');

    if (hasComma && hasDot) {
      if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
        normalized = normalized.replace(/\./g, '').replace(',', '.');
      } else {
        normalized = normalized.replace(/,/g, '');
      }
    } else if (hasComma) {
      const parts = normalized.split(',');
      if (parts.length === 2 && parts[1].length <= 2) {
        normalized = parts[0] + '.' + parts[1];
      } else {
        normalized = normalized.replace(/,/g, '');
      }
    }

    const value = Number(normalized);
    if (!Number.isFinite(value) || value < 0) return 0;
    return value;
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

    if (!netWorthEl || !assetsContainer || !liabilitiesContainer) return;

    let customCounter = 0;

    function update() {
      const currency = currencySelect ? currencySelect.value : 'EUR';
      const assetInputs = Array.from(assetsContainer.querySelectorAll('input.amount'));
      const liabilityInputs = Array.from(liabilitiesContainer.querySelectorAll('input.amount'));

      const result = calculateNetWorth(
        assetInputs.map(function (el) { return el.value; }),
        liabilityInputs.map(function (el) { return el.value; })
      );

      netWorthEl.textContent = formatMoney(result.netWorth, currency);
      netWorthEl.classList.toggle('positive', result.netWorth > 0);
      netWorthEl.classList.toggle('negative', result.netWorth < 0);

      if (assetsTotalEl) assetsTotalEl.textContent = formatMoney(result.totalAssets, currency);
      if (liabilitiesTotalEl) liabilitiesTotalEl.textContent = formatMoney(result.totalLiabilities, currency);
      if (barAssetsEl) barAssetsEl.style.width = result.assetShare + '%';
      if (barLiabilitiesEl) barLiabilitiesEl.style.width = result.liabilityShare + '%';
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
        Array.from(doc.querySelectorAll('.calc-row[data-custom="true"]')).forEach(function (row) {
          row.remove();
        });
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
    parseAmount: parseAmount,
    calculateNetWorth: calculateNetWorth,
    formatMoney: formatMoney,
    mountCalculator: mountCalculator,
  };
});
