import { test, expect } from '../auth';
import type { Page, Route } from '@playwright/test';

const ANKI_ADDRESS = 'http://127.0.0.1:8765';
const MODEL_FIELDS = ['Expression', 'Meaning'];

// The picker is teleported to the viewport so sticky toolbars and the last row cannot clip it.
async function mockAnki(page: Page) {
  await page.route(`${ANKI_ADDRESS}/**`, async (route: Route) => {
    const body = route.request().postDataJSON() as { action: string };
    const reply = (result: unknown) => route.fulfill({ json: { result, error: null } });

    switch (body.action) {
      case 'requestPermission':
        return reply({ permission: 'granted' });
      case 'deckNames':
        return reply(['Mining']);
      case 'modelNames':
        return reply(['Lapis']);
      case 'modelFieldNames':
        return reply(MODEL_FIELDS);
      case 'findNotes':
        return reply([]);
      default:
        return reply(null);
    }
  });
}

/**
 * One uploaded custom dictionary alongside built-in JMdict, offering two rows
 * in the `{definition:<slug>}` tab.
 */
async function mockUserDictionaries(page: Page) {
  await page.route('**/v1/user/dictionaries', (route: Route) =>
    route.fulfill({
      json: {
        dictionaries: [
          {
            stackId: 'sanseido',
            title: '三省堂国語辞典',
            hasTerms: true,
            enabled: true,
            status: 'ready',
          },
        ],
        builtin: { id: 'jmdict', enabled: true, position: 1 },
      },
    }),
  );
}

/** The settings page with one note type chosen, which is what puts field rows
 *  on screen: the table is built from the model's own field names. */
const openFieldTable = async (page: Page) => {
  await mockAnki(page);
  await mockUserDictionaries(page);
  // The profile lives on the account, so a field template left behind by an
  // earlier spec -- or an earlier run of this one -- would still be in the input
  // these tests assert the exact contents of. Cleared rather than overwritten:
  // the page makes itself a fresh profile when it finds none.
  await page.request.patch('/v1/user/preferences', { data: { ankiProfiles: [] } });
  await page.goto('/user/sync');

  const model = page.getByTestId('anki-model-select');
  // Until the store has been round the connect handshake the select holds
  // nothing but its own "select..." placeholder option. Checking only that the
  // option count was not one also accepted zero while the whole select was
  // temporarily absent, which made the following selectOption wait for the
  // remainder of the test timeout.
  await expect(model).toBeVisible({ timeout: 20_000 });
  await expect(model.locator('option[value="Lapis"]')).toHaveCount(1, { timeout: 20_000 });
  await model.selectOption('Lapis');

  // `data-field` is on the row itself rather than on a cell inside it, so this
  // is one selector and not a `filter({ has })`.
  const row = page.locator('[data-testid="anki-field-row"][data-field="Expression"]');
  await expect(row).toBeVisible({ timeout: 15_000 });
  return row;
};

test.describe('Anki field placeholder menu', () => {
  test('switches between groups without closing the menu', async ({ authenticatedPage: page }) => {
    const row = await openFieldTable(page);
    await row.getByTestId('anki-field-value').click();
    const menu = page.getByTestId('anki-marker-picker');
    await menu.getByTestId('anki-category-dictionary').click();
    await expect(menu.getByTestId('anki-dictionary-option')).toHaveCount(2);
    await menu.getByTestId('anki-category-word').click();
    await expect(menu.locator('[data-marker="word"]')).toBeVisible();
  });

  test('search finds named dictionaries across groups and Escape closes', async ({ authenticatedPage: page }) => {
    const row = await openFieldTable(page);
    await row.getByTestId('anki-field-value').click();
    const search = page.getByTestId('anki-marker-search');
    await search.fill('三省堂');
    await search.press('Enter');
    await expect(row.getByTestId('anki-field-value')).toHaveValue('{definition:sanseido}');
    await search.press('Escape');
    await expect(search).toHaveCount(0);
  });

  /** Picking APPENDS, so the menu stays open to stack a second one -- the
   *  reason the whole body carries `data-nd-keep-open`. */
  test('naming a dictionary appends it and leaves the list up', async ({ authenticatedPage: page }) => {
    const row = await openFieldTable(page);
    const input = row.getByTestId('anki-field-value');

    await input.click();
    await page.getByTestId('anki-category-dictionary').click();
    await page.getByTestId('anki-dictionary-option').first().click();

    await expect(input).toHaveValue('{definition:sanseido}');
    await expect(page.getByTestId('anki-marker-picker')).toBeVisible();

    // And a second, onto the same field, without reopening anything.
    await page.getByTestId('anki-dictionary-option').nth(1).click();
    await expect(input).toHaveValue('{definition:sanseido}<br>{definition:jmdict}');
  });

  /** The menu still has to close when the reader is actually done with it. */
  test('closes on a click outside it', async ({ authenticatedPage: page }) => {
    const row = await openFieldTable(page);
    const menu = page.getByTestId('anki-marker-picker');

    await row.getByTestId('anki-field-value').click();
    await expect(menu).toBeVisible();

    // The table's own header: inside the card, outside the dropdown, and
    // neither a link nor a control that opens something of its own.
    await page.locator('thead').first().click();

    await expect(menu).toHaveCount(0);
  });
});
