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
  const CURRENCIES = {
    EUR: { code: 'EUR', symbol: '€', label: 'EUR (€)' },
    USD: { code: 'USD', symbol: '$', label: 'USD ($)' },
    GBP: { code: 'GBP', symbol: '£', label: 'GBP (£)' },
    CHF: { code: 'CHF', symbol: 'CHF', label: 'CHF' },
  };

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

  const CURRENCY_TOKEN_RE = /€|\$|£|(?<![A-Za-z])(?:EUR|USD|GBP|CHF)(?![A-Za-z])/gi;
  const LEADING_CURRENCY_RE = /^(?:€|\$|£|(?:EUR|USD|GBP|CHF)(?![A-Za-z]))\s*/i;
  const TRAILING_CURRENCY_RE = /\s*(?:€|\$|£|(?<![A-Za-z])(?:EUR|USD|GBP|CHF))$/i;

  function normalizeCurrencyCode(code) {
    const upper = typeof code === 'string' ? code.trim().toUpperCase() : 'EUR';
    return CURRENCIES[upper] ? upper : 'EUR';
  }

  function tokenToCurrency(token) {
    if (token === '€') return 'EUR';
    if (token === '$') return 'USD';
    if (token === '£') return 'GBP';
    return token.toUpperCase();
  }

  function detectCurrencies(text) {
    const matches = text.match(CURRENCY_TOKEN_RE) || [];
    const ordered = [];
    const seen = new Set();
    for (let i = 0; i < matches.length; i += 1) {
      const code = tokenToCurrency(matches[i]);
      if (!seen.has(code)) {
        seen.add(code);
        ordered.push(code);
      }
    }
    return { matches: matches, unique: ordered };
  }

  function clampDisplayValue(raw, maxLen) {
    const limit = maxLen || 24;
    const text = String(raw || '').trim();
    if (text.length <= limit) return text;
    return text.slice(0, limit) + '…';
  }

  /**
   * Parses a user-entered monetary amount against the active calculator currency.
   * - Rejects conflicting currency annotations (e.g. "USD 500 EUR", "$500 €").
   * - Rejects currency tokens that disagree with activeCurrency (e.g. "500 USD" when EUR is selected).
   * - Accepts adjacent or spaced prefix/suffix tokens matching activeCurrency (e.g. "CHF500", "EUR500", "500EUR", "€500").
   * - Requires non-zero leading groups for thousands separators so "0.500" / "0,500" are never misread as 500.
   * - Rejects negative amounts, shorthand suffixes ("12k"), and unreadable text with a clear error message.
   */
  function parseAmountInput(raw, activeCurrency) {
    const active = normalizeCurrencyCode(activeCurrency);
    const activeLabel = CURRENCIES[active].label;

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

    const detected = detectCurrencies(trimmed);
    if (detected.unique.length > 1) {
      return {
        ok: false,
        value: 0,
        error: 'Conflicting currencies (' + detected.unique.join(' and ') + '). Enter amounts in ' + activeLabel + ' only.',
      };
    }

    if (detected.unique.length === 1 && detected.unique[0] !== active) {
      const found = detected.unique[0];
      return {
        ok: false,
        value: 0,
        error: 'This entry uses ' + found + ', while the calculator is set to ' + activeLabel + '. Switch currency or enter a ' + active + ' amount.',
      };
    }

    let stripped = trimmed;
    if (detected.unique.length === 1) {
      stripped = stripped
        .replace(LEADING_CURRENCY_RE, '')
        .replace(TRAILING_CURRENCY_RE, '')
        .trim();
    }

    if (!stripped) {
      return { ok: false, value: 0, error: 'Enter a plain positive number (for example 12,500 or 12.50).' };
    }

    if (/^[-−]/.test(stripped)) {
      return { ok: false, value: 0, error: 'Enter a positive amount (put debts under Liabilities).' };
    }

    if (/^0+[.,]\d{3}$/.test(stripped)) {
      return {
        ok: false,
        value: 0,
        error: 'Use up to two decimal places (for example 0.50) or thousands without a leading zero.',
      };
    }

    let normalized = null;

    if (/^\d+$/.test(stripped)) {
      normalized = stripped;
    } else if (/^[1-9]\d{0,2}(?:['’\u00A0\u202F ]\d{3})+(?:[.,]\d{1,2})?$/.test(stripped)) {
      normalized = stripped.replace(/['’\u00A0\u202F ]/g, '').replace(',', '.');
    } else if (stripped.includes('.') && stripped.includes(',')) {
      if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/,/g, '');
      } else if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/\./g, '').replace(',', '.');
      }
    } else if (stripped.includes('.')) {
      if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(stripped)) {
        normalized = stripped.replace(/\./g, '');
      } else if (/^\d*\.\d{1,2}$/.test(stripped)) {
        normalized = stripped;
      }
    } else if (stripped.includes(',')) {
      if (/^[1-9]\d{0,2}(?:,\d{3})+$/.test(stripped)) {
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

  /**
   * Parses an in-progress formatted amount while the user is mid-keystroke
   * (e.g. "250.000," -> 250000, "1.234," -> 1234, "1." -> 1) so focused typing
   * neither flashes premature errors nor silently substitutes 0. Mismatched or
   * conflicting currencies always return partial: false so they surface immediately.
   */
  function parsePartialFormattedValue(raw, activeCurrency) {
    if (typeof raw !== 'string') return { partial: false, value: 0 };
    const trimmed = raw.trim();
    if (!trimmed) return { partial: false, value: 0 };

    const active = normalizeCurrencyCode(activeCurrency);
    const detected = detectCurrencies(trimmed);
    if (detected.unique.length > 1) return { partial: false, value: 0 };
    if (detected.unique.length === 1 && detected.unique[0] !== active) return { partial: false, value: 0 };

    const stripped = detected.unique.length === 1
      ? trimmed.replace(LEADING_CURRENCY_RE, '').trim()
      : trimmed;

    if (!stripped) {
      return detected.unique.length === 1 ? { partial: true, value: 0 } : { partial: false, value: 0 };
    }
    if (/^0[.,]$/.test(stripped)) return { partial: true, value: 0 };

    if (/^[1-9]\d{0,2}(?:\.\d{3})*[.,]$/.test(stripped)) {
      return { partial: true, value: Number(stripped.slice(0, -1).replace(/\./g, '')) };
    }
    if (/^[1-9]\d{0,2}(?:,\d{3})*[.,]$/.test(stripped)) {
      return { partial: true, value: Number(stripped.slice(0, -1).replace(/,/g, '')) };
    }
    if (/^[1-9]\d{0,2}(?:['’\u00A0\u202F ]\d{3})*['’\u00A0\u202F .,]$/.test(stripped)) {
      return { partial: true, value: Number(stripped.slice(0, -1).replace(/['’\u00A0\u202F ]/g, '')) };
    }
    if (/^[1-9]\d{0,2}(?:\.\d{3})+\.\d{1,2}$/.test(stripped)) {
      const prefix = stripped.slice(0, stripped.lastIndexOf('.')).replace(/\./g, '');
      return { partial: true, value: Number(prefix) };
    }
    if (/^[1-9]\d{0,2}(?:,\d{3})+,\d{1,2}$/.test(stripped)) {
      const prefix = stripped.slice(0, stripped.lastIndexOf(',')).replace(/,/g, '');
      return { partial: true, value: Number(prefix) };
    }
    if (/^[1-9]\d{0,2}(?:['’\u00A0\u202F ]\d{3})*['’\u00A0\u202F ]\d{1,2}$/.test(stripped)) {
      const prefix = stripped.replace(/['’\u00A0\u202F ]\d{1,2}$/, '').replace(/['’\u00A0\u202F ]/g, '');
      return { partial: true, value: Number(prefix) };
    }
    return { partial: false, value: 0 };
  }

  function isPartialFormattedInput(raw, activeCurrency) {
    return parsePartialFormattedValue(raw, activeCurrency).partial;
  }

  function parseAmount(raw, activeCurrency) {
    const parsed = parseAmountInput(raw, activeCurrency);
    return parsed.ok ? parsed.value : 0;
  }

  function calculateNetWorth(assets, liabilities, activeCurrency) {
    const active = normalizeCurrencyCode(activeCurrency);
    const totalAssets = assets.reduce(function (sum, item) {
      return sum + parseAmount(item, active);
    }, 0);
    const totalLiabilities = liabilities.reduce(function (sum, item) {
      return sum + parseAmount(item, active);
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
    const active = normalizeCurrencyCode(currency);
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: active,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return active + ' ' + amount.toFixed(2);
    }
  }

  function labelForInput(input) {
    const parent = input.parentElement || input.parent;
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

  function fieldErrorForInput(input, doc) {
    if (input.id && typeof doc.getElementById === 'function') {
      const byId = doc.getElementById(input.id + '-error');
      if (byId) return byId;
    }
    const parent = input.parentElement || input.parent;
    if (parent && typeof parent.querySelector === 'function') {
      return parent.querySelector('.field-error');
    }
    return null;
  }

  function setInvalidState(el, fieldErr, message) {
    el.setAttribute('aria-invalid', 'true');
    if (fieldErr && fieldErr.id) {
      el.setAttribute('aria-describedby', fieldErr.id);
    }
    if (el.classList) {
      if (typeof el.classList.add === 'function') el.classList.add('is-invalid');
      else el.classList.toggle('is-invalid', true);
    }
    if (fieldErr) {
      fieldErr.textContent = message;
      fieldErr.hidden = false;
    }
  }

  function clearInvalidState(el, fieldErr) {
    if (typeof el.removeAttribute === 'function') {
      el.removeAttribute('aria-invalid');
      el.removeAttribute('aria-describedby');
    }
    if (el.classList) {
      if (typeof el.classList.remove === 'function') el.classList.remove('is-invalid');
      else el.classList.toggle('is-invalid', false);
    }
    if (fieldErr) {
      fieldErr.textContent = '';
      fieldErr.hidden = true;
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
    const errorEl = doc.getElementById('calc-error');

    if (!netWorthEl || !assetsContainer || !liabilitiesContainer) return;

    let customCounter = 0;

    function removeCustomRows() {
      Array.from(doc.querySelectorAll('.calc-row[data-custom="true"]')).forEach(function (row) {
        row.remove();
      });
    }

    function update(options) {
      const forceValidateAll = Boolean(options && options.forceValidateAll);
      const blurredEl = options && options.blurredEl ? options.blurredEl : null;
      const committedEl = options && options.committedEl ? options.committedEl : null;
      const activeEl = doc.activeElement || null;
      const currency = normalizeCurrencyCode(currencySelect ? currencySelect.value : 'EUR');
      const assetInputs = Array.from(assetsContainer.querySelectorAll('input.amount'));
      const liabilityInputs = Array.from(liabilitiesContainer.querySelectorAll('input.amount'));
      const invalidEntries = [];

      function inspect(inputs) {
        return inputs.map(function (el) {
          const parsed = parseAmountInput(el.value, currency);
          const fieldErr = fieldErrorForInput(el, doc);
          if (!parsed.ok) {
            const partial =
              !forceValidateAll &&
              el !== blurredEl &&
              el !== committedEl &&
              activeEl === el
                ? parsePartialFormattedValue(el.value, currency)
                : { partial: false, value: 0 };
            if (partial.partial) {
              clearInvalidState(el, fieldErr);
              return partial.value;
            }
            setInvalidState(el, fieldErr, parsed.error);
            invalidEntries.push({
              label: labelForInput(el),
              raw: clampDisplayValue(el.value, 24),
              error: parsed.error,
            });
            return 0;
          }
          clearInvalidState(el, fieldErr);
          return parsed.value;
        });
      }

      const result = calculateNetWorth(inspect(assetInputs), inspect(liabilityInputs), currency);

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
            'Could not read ' +
            first.label +
            ' ("' +
            first.raw +
            '")' +
            extra +
            '. ' +
            first.error +
            ' Unreadable fields are excluded from the Net Worth total until fixed.';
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

      const inputId = 'custom-' + kind + '-' + customCounter;
      const errorId = inputId + '-error';

      const nameInput = doc.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'calc-input';
      nameInput.placeholder = kind === 'asset' ? 'Asset name' : 'Liability name';
      nameInput.setAttribute('aria-label', (kind === 'asset' ? 'Custom asset name ' : 'Custom liability name ') + customCounter);

      const amountInput = doc.createElement('input');
      amountInput.id = inputId;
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
        update({ forceValidateAll: true });
      });

      const fieldErr = doc.createElement('p');
      fieldErr.id = errorId;
      fieldErr.className = 'field-error';
      fieldErr.setAttribute('role', 'alert');
      fieldErr.hidden = true;

      row.appendChild(nameInput);
      row.appendChild(amountInput);
      row.appendChild(removeBtn);
      row.appendChild(fieldErr);
      container.appendChild(row);
      nameInput.focus();
    }

    function onInput() {
      if (sampleNoteEl) sampleNoteEl.hidden = true;
      update({ forceValidateAll: false });
    }

    function onFocusOut(ev) {
      update({ forceValidateAll: false, blurredEl: ev && ev.target ? ev.target : null });
    }

    function onKeyDown(ev) {
      if (
        ev &&
        ev.key === 'Enter' &&
        ev.target &&
        typeof ev.target.matches === 'function' &&
        ev.target.matches('input.amount')
      ) {
        update({ forceValidateAll: false, committedEl: ev.target });
      }
    }

    assetsContainer.addEventListener('input', onInput);
    liabilitiesContainer.addEventListener('input', onInput);
    assetsContainer.addEventListener('focusout', onFocusOut);
    liabilitiesContainer.addEventListener('focusout', onFocusOut);
    assetsContainer.addEventListener('keydown', onKeyDown);
    liabilitiesContainer.addEventListener('keydown', onKeyDown);
    if (currencySelect) {
      currencySelect.addEventListener('change', function () {
        update({ forceValidateAll: true });
      });
    }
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
        update({ forceValidateAll: true });
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        removeCustomRows();
        Array.from(doc.querySelectorAll('input.amount')).forEach(function (el) {
          el.value = '';
        });
        if (sampleNoteEl) sampleNoteEl.hidden = true;
        update({ forceValidateAll: true });
      });
    }

    update({ forceValidateAll: true });
  }

  return {
    clampDisplayValue: clampDisplayValue,
    parsePartialFormattedValue: parsePartialFormattedValue,
    isPartialFormattedInput: isPartialFormattedInput,
    parseAmountInput: parseAmountInput,
    parseAmount: parseAmount,
    calculateNetWorth: calculateNetWorth,
    formatMoney: formatMoney,
    mountCalculator: mountCalculator,
  };
});
