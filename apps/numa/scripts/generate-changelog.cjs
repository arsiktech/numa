#!/usr/bin/env node
/**
 * Generates apps/numa/public/changelog/index.html from VERSION_LOG.md,
 * filtering out internal engineering notes, local candidates, and legacy-only
 * app features so only clean, user-facing Numa Pro release notes appear.
 *
 * Usage:
 *   node scripts/generate-changelog.cjs          # write apps/numa/public/changelog/index.html
 *   node scripts/generate-changelog.cjs --check  # exit non-zero if out of sync
 */
const fs = require('node:fs');
const path = require('node:path');

const APP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_DIR, '..', '..');
const SOURCE_PATH = path.join(REPO_ROOT, 'VERSION_LOG.md');
const OUTPUT_PATH = path.join(APP_DIR, 'public', 'changelog', 'index.html');

/**
 * Curated user-facing release notes strictly backed by entries in VERSION_LOG.md.
 * Each item declares source substrings that must exist in that version's section
 * of VERSION_LOG.md so notes cannot drift from or fabricate beyond the source log.
 * Entries marked "(local candidate)", internal QA/audit/benchmark notes, and
 * legacy-app-only features (Shared Pot, Buckets, Citrus, Moralis, etc.) are excluded.
 */
const PUBLIC_RELEASE_RULES = [
  {
    version: 'v0.11.0',
    items: [
      {
        requires: ['read-only public', 'secret-phrase'],
        text: 'Added read-only public crypto wallet tracking using public addresses only — private keys and secret phrases are never accepted.',
      },
      {
        requires: ['separate gross assets and debts', 'double-counting manual holdings'],
        text: 'Wallet tokens, supported DeFi positions, and borrowing roll into Net Worth as separate assets and debts, with a per-wallet toggle to avoid double-counting manual holdings.',
      },
      {
        requires: ['retains the last good values instead of showing'],
        text: 'If a wallet refresh fails, last known balances remain visible instead of resetting to zero.',
      },
    ],
  },
  {
    version: 'v0.10.0',
    items: [
      {
        requires: ['record **income**'],
        text: 'Added income recording alongside expenses.',
      },
      {
        requires: ['European decimal handling in CSV import'],
        text: 'Added European decimal handling in CSV imports.',
      },
      {
        requires: ['USD-denominated everywhere'],
        text: 'Converted foreign-currency market quotes consistently into the portfolio currency.',
      },
    ],
  },
  {
    version: 'v0.9.2',
    items: [
      {
        requires: ['Holdings edit + delete'],
        text: 'Added editing and deletion for holdings so quantity and cost entries can be corrected.',
      },
    ],
  },
  {
    version: 'v0.8.0',
    items: [
      {
        requires: ['asset/liability edit/delete'],
        text: 'Added editing and deletion for assets and liabilities.',
      },
      {
        requires: ['CSV exports neutralize formula injection'],
        text: 'Neutralized spreadsheet formula characters in CSV exports for safer opening in spreadsheet tools.',
      },
    ],
  },
  {
    version: 'v0.7.0',
    items: [
      {
        requires: ['Email verification at signup'],
        text: 'Added email verification codes at sign-up.',
      },
      {
        requires: ['Account-deletion grace', '7 days'],
        text: 'Added a seven-day cancellation window when scheduling account deletion in Settings.',
      },
      {
        requires: ['Bank CSV import', 'preview-before-commit'],
        text: 'Added CSV import with preview before saving, including semicolon and decimal-comma support.',
      },
    ],
  },
  {
    version: 'v0.5.0',
    items: [
      {
        requires: ['Password reset'],
        text: 'Added email-code password reset for account recovery.',
      },
      {
        requires: ['Legal pages rewritten'],
        text: 'Updated privacy and terms pages to document how account data and connected services work.',
      },
    ],
  },
  {
    version: 'v0.2.0',
    items: [
      {
        requires: ['password-strength enforcement'],
        text: 'Added password-strength requirements on sign-up and password changes.',
      },
      {
        requires: ['explicit-clear behavior'],
        text: 'Fixed editing transactions, assets, liabilities, and recurring items so clearing optional fields removes them cleanly.',
      },
    ],
  },
];

const FORBIDDEN_PUBLIC_PATTERNS = [
  /AI Gateway/i,
  /no credits/i,
  /local candidate/i,
  /package\.json/i,
  /5\.7\/10/i,
  /scored the app/i,
  /cross-account preference leak/i,
  /Shared Pot/i,
  /invite links/i,
  /podInvites/i,
  /MoneyPod/i,
  /\bCitrus\b/i,
  /\bBuckets\b/i,
  /\bMoralis\b/i,
  /\bTestFlight\b/i,
  /\bPlaywright\b/i,
  /\btsc -b\b/i,
  /multi-agent/i,
  /8-agent/i,
  /sidebar marker/i,
];

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseVersionLog(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const entries = [];
  let current = null;

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const heading = line.slice(3).trim();
      const match = heading.match(/^(.+?)\s+-\s+(\d{4}-\d{2}-\d{2}(?:\s+\([^)]+\))?)$/);
      current = {
        rawHeading: heading,
        version: match ? match[1].trim() : heading,
        date: match ? match[2].trim() : '',
        id: slugifyHeading(match ? match[1].trim() : heading),
        lines: [],
      };
      entries.push(current);
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }

  return {
    entries: entries.map((entry) => ({
      rawHeading: entry.rawHeading,
      version: entry.version,
      date: entry.date,
      id: entry.id,
      rawText: entry.lines.join('\n'),
    })),
  };
}

function buildPublicEntries(markdown) {
  const parsed = parseVersionLog(markdown);
  const byVersion = new Map(parsed.entries.map((entry) => [entry.version, entry]));
  const result = [];

  for (const rule of PUBLIC_RELEASE_RULES) {
    const source = byVersion.get(rule.version);
    if (!source) {
      throw new Error(`VERSION_LOG.md is missing expected release section: ${rule.version}`);
    }
    if (/\(local candidate\)/i.test(source.rawHeading)) {
      throw new Error(`Refusing to publish local candidate release: ${source.rawHeading}`);
    }

    const supportedItems = [];
    for (const item of rule.items) {
      for (const snippet of item.requires) {
        if (!source.rawText.toLowerCase().includes(snippet.toLowerCase())) {
          throw new Error(
            `Source log ${rule.version} no longer supports changelog item (missing "${snippet}")`
          );
        }
      }
      supportedItems.push(item.text);
    }

    if (supportedItems.length > 0) {
      result.push({
        version: source.version,
        date: source.date,
        id: source.id,
        items: supportedItems,
      });
    }
  }

  return result;
}

function assertCleanPublicHtml(html) {
  for (const pattern of FORBIDDEN_PUBLIC_PATTERNS) {
    if (pattern.test(html)) {
      throw new Error(`Public changelog output matched forbidden internal/legacy pattern: ${pattern}`);
    }
  }
}

function renderChangelogHtml(markdown) {
  const entries = buildPublicEntries(markdown);

  const entriesHtml = entries
    .map((entry) => {
      const dateMarkup = entry.date
        ? `\n          <span class="release-date">${escapeHtml(entry.date)}</span>`
        : '';
      const listHtml = entry.items
        .map((item) => `          <li>${escapeHtml(item)}</li>`)
        .join('\n');
      return `      <article class="release-entry" id="${escapeHtml(entry.id)}">
        <div class="release-header">
          <h2>${escapeHtml(entry.version)}</h2>${dateMarkup}
        </div>
        <ul>
${listHtml}
        </ul>
      </article>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="description" content="User-facing product updates and release notes for Numa Pro." />
  <meta property="og:title" content="Changelog | Numa Pro" />
  <meta property="og:description" content="User-facing product updates and release notes for Numa Pro." />
  <link rel="canonical" href="https://numaworth.com/changelog/" />
  <link rel="icon" href="/favicon.ico" />
  <title>Changelog | Numa Pro</title>
  <link rel="stylesheet" href="/legal.css" />
  <link rel="stylesheet" href="/pages.css" />
</head>
<body>
  <header>
    <a class="brand" href="/">numa PRO</a>
    <a href="/">Open the app</a>
  </header>

  <main>
    <h1>Changelog</h1>
    <p class="muted">User-facing product updates for Numa Pro (${entries.length} releases).</p>

    <section class="release-list" aria-label="Version history">
${entriesHtml}
    </section>

    <div class="cta-row">
      <a class="primary" href="/">Open Numa Pro</a>
      <a href="/free-tools/net-worth-calculator/">Net Worth Calculator</a>
    </div>
  </main>

  <footer>
    <nav aria-label="Information">
      <a href="/pricing">Pricing</a>
      <a href="/free-tools/net-worth-calculator/">Net Worth Calculator</a>
      <a href="/compare/monarch-alternative/">Compare</a>
      <a href="/changelog/">Changelog</a>
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      <a href="/support">Support</a>
      <!--email_off--><a href="mailto:support@numaworth.com">Contact support</a><!--/email_off-->
    </nav>
    <p><small>Numa Pro is run by Arseny Ovsyannikov, Spain.</small></p>
  </footer>
</body>
</html>
`;

  assertCleanPublicHtml(html);
  return html;
}

if (require.main === module) {
  const markdown = fs.readFileSync(SOURCE_PATH, 'utf8');
  const html = renderChangelogHtml(markdown);
  const checkOnly = process.argv.includes('--check');

  if (checkOnly) {
    const existing = fs.existsSync(OUTPUT_PATH) ? fs.readFileSync(OUTPUT_PATH, 'utf8') : '';
    if (existing !== html) {
      console.error('apps/numa/public/changelog/index.html is out of sync with VERSION_LOG.md. Run: node apps/numa/scripts/generate-changelog.cjs');
      process.exit(1);
    }
    console.log('Changelog HTML is in sync with VERSION_LOG.md.');
  } else {
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, html, 'utf8');
    console.log(`Generated ${path.relative(REPO_ROOT, OUTPUT_PATH)} from VERSION_LOG.md.`);
  }
}

module.exports = {
  FORBIDDEN_PUBLIC_PATTERNS,
  buildPublicEntries,
  escapeHtml,
  parseVersionLog,
  renderChangelogHtml,
  slugifyHeading,
};
