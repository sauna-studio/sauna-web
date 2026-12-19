import { expect, test, type Page } from '@playwright/test';

test('Japanese shell, Vintage/Pumpkin theme and responsive layout', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('川のそばで、ひと息。');
	await expect(
		page.getByText(
			'空き状況を検索し、サウナとテントをまとめて見積もれます。決済・予約確定は準備中です。'
		)
	).toBeVisible();
	await expect(page.locator('.app-shell')).toHaveCSS('background-color', 'rgb(230, 226, 218)');
	await page.getByRole('button', { name: 'ダークテーマに切り替え' }).click();
	await expect(page.locator('.app-shell')).toHaveCSS('background-color', 'rgb(41, 46, 51)');
	await page.getByRole('button', { name: 'ライトテーマに切り替え' }).click();
	await expect(page.locator('.app-shell')).toHaveCSS('background-color', 'rgb(230, 226, 218)');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
	expect(errors).toEqual([]);
});

async function expectFreshPreview(page: Page) {
	await page.reload();
	const guests = page.getByLabel('プレビュー人数');
	await expect(guests).toBeEnabled();
	await expect(guests).toHaveValue('2');
	await expect(guests).not.toHaveAttribute('aria-invalid', 'true');
	await expect(page.locator('#guests-error')).toBeEmpty();
	await expect(page.getByText(/人で過ごす時間をイメージしました。/)).not.toBeVisible();
	await page.getByRole('button', { name: 'イメージする' }).click();
	await expect(page.getByText('2人で過ごす時間をイメージしました。')).toBeVisible();
}

test('local preview validates without sending or saving a request', async ({ page }) => {
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.method() !== 'GET') requests.push(request.url());
	});
	await page.goto('/');
	const guests = page.getByLabel('プレビュー人数');
	await guests.fill('0');
	await page.getByRole('button', { name: 'イメージする' }).click();
	await expect(page.getByText('1人以上で入力してください。')).toBeVisible();
	await guests.fill('3');
	await page.getByRole('button', { name: 'イメージする' }).click();
	await expect(page.getByText('3人で過ごす時間をイメージしました。')).toBeVisible();
	await expect(guests).toHaveValue('3');
	await expectFreshPreview(page);
	expect(requests).toEqual([]);
});

test('reload clears unfinished preview edits and validation errors', async ({ page }) => {
	await page.goto('/');
	const guests = page.getByLabel('プレビュー人数');
	await guests.fill('7');
	await expect(guests).toHaveValue('7');
	await expectFreshPreview(page);
	await guests.fill('13');
	await page.getByRole('button', { name: 'イメージする' }).click();
	await expect(guests).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByText('プレビューでは12人まで入力できます。')).toBeVisible();
	await expectFreshPreview(page);
});

test('without JavaScript the preview cannot submit input', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto('http://127.0.0.1:4173/');
	const guests = page.getByLabel('プレビュー人数');
	await expect(guests).toBeDisabled();
	await expect(guests).toHaveValue('2');
	await expect(guests).toHaveAttribute('autocomplete', 'off');
	await expect(page.getByRole('button', { name: 'イメージする' })).toBeDisabled();
	await context.close();
});
