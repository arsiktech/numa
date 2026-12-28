const assert = require('node:assert/strict');

// Run on a populated month. Follow the actual tab order without any writes.
module.exports = async function checkFlowKeyboard(page) {
  const main = page.getByRole('main', { name: 'Flow' });
  const tab = name => main.getByRole('tab', { name, exact: true });
  await tab('Streams').press('ArrowRight');
  await main.getByRole('heading', { name: 'Purchases' }).waitFor();
  assert.equal(await tab('Spending').evaluate(el => el === document.activeElement && el.ariaSelected === 'true'), true);
  // Tab immediately. A delayed entrance must not send focus past the calendar to a transaction.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  const days = main.getByRole('group', { name: 'Spending by day' });
  await days.locator('button:focus').waitFor();
  assert.equal(await days.locator('button[tabindex="0"]').evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  assert.equal(await days.getByRole('button', { pressed: true }).count(), 0);
  await page.keyboard.press('Enter');
  await days.getByRole('button', { pressed: true }).waitFor();
  assert.match(await days.locator('button:focus').getAttribute('aria-label'), / 8 /);

  await tab('Streams').click();
  const row = main.locator('a[href^="/tx/"]').first();
  await row.press('Enter');
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await back.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Back');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('href')?.startsWith('/tx/'));
  assert.equal(await row.evaluate(el => el === document.activeElement), true);
};
