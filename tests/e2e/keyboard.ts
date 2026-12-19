import { expect, type Page } from '@playwright/test';

export async function navigationKeys(page: Page, browserName: string) {
	const standard = { forward: 'Tab', backward: 'Shift+Tab' };
	if (browserName !== 'webkit') return standard;

	// WebKit can reserve plain Tab for text fields. Check on a blank page so a
	// focus-order regression in the application never causes a second key press.
	await page.setContent('<input><button>Next</button><input>');
	const start = page.locator('input').first();
	const button = page.getByRole('button');
	await start.press(standard.forward);
	if (await button.evaluate((element) => element === document.activeElement)) return standard;
	await start.press('Alt+Tab');
	await expect(button).toBeFocused();
	return { forward: 'Alt+Tab', backward: 'Alt+Shift+Tab' };
}
