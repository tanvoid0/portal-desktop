import { expect, test } from '@playwright/test';

// The built page has no backend here, and in a browser that is one waiting screen
// (ADR-0001 Part 3 §5). Seeing it means the bundle loaded and the app started.
test('home page loads and says the dev app is not running', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: "Portal's dev app isn't running" })).toBeVisible();
});
