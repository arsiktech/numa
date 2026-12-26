#!/usr/bin/env node
/**
 * Generates apps/numa/public/changelog/index.html directly from the repository's
 * VERSION_LOG.md so release notes are never duplicated or invented by hand.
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

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdown(text) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s.,;:)!?]|$)/g, '$1<em>$2</em>');
}

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseBlocks(lines) {
  const blocks = [];
  let paragraph = [];
  let listItems = [];
  let currentItem = null;

  function flushParagraph() {
    if (paragraph.length > 0) {
      blocks.push({ type: 'p', text: paragraph.join(' ') });
      paragraph = [];
    }
  }

  function flushList() {
    if (currentItem !== null) {
      listItems.push(currentItem.join(' '));
      currentItem = null;
    }
    if (listItems.length > 0) {
      blocks.push({ type: 'ul', items: listItems });
      listItems = [];
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    if (trimmed.startsWith('- ')) {
      flushParagraph();
      if (currentItem !== null) {
        listItems.push(currentItem.join(' '));
      }
      currentItem = [trimmed.slice(2).trim()];
      continue;
    }

    if (currentItem !== null) {
      currentItem.push(trimmed);
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  flushList();
  return blocks;
}

function parseVersionLog(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = 'Changelog';
  const introLines = [];
  const entries = [];
  let current = null;

  for (const line of lines) {
    if (line.startsWith('# ')) {
      title = line.slice(2).trim();
      continue;
    }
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
    } else {
      introLines.push(line);
    }
  }

  return {
    title,
    intro: parseBlocks(introLines),
    entries: entries.map((entry) => ({
      rawHeading: entry.rawHeading,
      version: entry.version,
      date: entry.date,
      id: entry.id,
      blocks: parseBlocks(entry.lines),
    })),
  };
}

function renderBlocks(blocks) {
  return blocks
    .map((block) => {
      if (block.type === 'p') {
        return `        <p>${renderInlineMarkdown(block.text)}</p>`;
      }
      const items = block.items
        .map((item) => `          <li>${renderInlineMarkdown(item)}</li>`)
        .join('\n');
      return `        <ul>\n${items}\n        </ul>`;
    })
    .join('\n');
}

function renderChangelogHtml(markdown) {
  const parsed = parseVersionLog(markdown);
  const introHtml = parsed.intro
    .map((block) => (block.type === 'p' ? `    <p class="muted">${renderInlineMarkdown(block.text)}</p>` : ''))
    .filter(Boolean)
    .join('\n');

  const entriesHtml = parsed.entries
    .map((entry) => {
      const dateMarkup = entry.date
        ? `\n          <span class="release-date">${escapeHtml(entry.date)}</span>`
        : '';
      return `      <article class="release-entry" id="${escapeHtml(entry.id)}">
        <div class="release-header">
          <h2>${escapeHtml(entry.version)}</h2>${dateMarkup}
        </div>
${renderBlocks(entry.blocks)}
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="description" content="Numa Pro version history and release notes, generated directly from VERSION_LOG.md." />
  <meta property="og:title" content="Changelog | Numa Pro" />
  <meta property="og:description" content="Numa Pro version history and release notes, generated directly from VERSION_LOG.md." />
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
${introHtml}
    <p class="muted">Generated directly from <code>VERSION_LOG.md</code> (${parsed.entries.length} entries).</p>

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
  escapeHtml,
  parseBlocks,
  parseVersionLog,
  renderChangelogHtml,
  renderInlineMarkdown,
  slugifyHeading,
};
