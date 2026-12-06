import { expect, test } from '@playwright/test';

test.describe('Hopepitome Lead Research E2E', () => {
  test('login failure, login success, sync, filters, and market intelligence tab', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/sign-in');

    // Login failure stays on /sign-in and shows error
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('WrongPass123!');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(page.getByText(/Incorrect username or password/i)).toBeVisible();

    // Login success
    await page.getByLabel('Password').fill('ChangeMe!2026');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/\/sign-in/);

    // Navigate to Hopepitome settings
    await page.goto('/settings/hopepitome');
    await expect(page.getByText('Hopepitome Lead Research — Google Sheets Sync')).toBeVisible();

    await page.getByRole('button', { name: /Preview & Validate Sheet/i }).click();
    await expect(page.getByText(/Detected 30 columns/i)).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: /Initial Import/i }).click();
    await expect(page.getByText(/Sync complete/i)).toBeVisible({ timeout: 20000 });

    // Repeat sync must be idempotent
    await page.getByRole('button', { name: /Sync Now/i }).click();
    await expect(page.getByText(/0 created, 0 updated/i)).toBeVisible({ timeout: 20000 });

    // Leads page: no #ERROR! anywhere, and Kerala-connected filter returns 3
    await page.goto('/leads');
    await expect(page.locator('body')).not.toContainText('#ERROR!');

    await page.locator('select').filter({ hasText: 'All Intelligence Segments' }).selectOption('kerala_connected');
    await expect(page.getByText('Aataa Holidays')).toBeVisible({ timeout: 10000 });

    // Open HP-002 detail & Market Intelligence tab
    await page.getByText('Aataa Holidays').first().click();
    await expect(page.getByText('HOPEPITOME MARKET RESEARCH')).toBeVisible();
    await page.getByRole('button', { name: 'Market Intelligence' }).click();
    const extLinks = page.locator('a[target="_blank"][rel="noopener noreferrer"]');
    await expect(extLinks.first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
