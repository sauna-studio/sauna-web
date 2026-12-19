import { expect, test, type Locator } from '@playwright/test';

const vintage = { background: 'rgb(204, 68, 0)', text: 'rgb(255, 255, 255)' };
const pumpkin = { background: 'rgb(255, 102, 25)', text: 'rgb(31, 34, 38)' };

async function expectPrimaryAction(control: Locator, colors: typeof vintage, hover: boolean) {
	const checkColors = async () => {
		await expect(control).toHaveCSS('opacity', '1');
		await expect(control).toHaveCSS('background-color', colors.background);
		await expect(control).toHaveCSS('color', colors.text);
	};
	await expect(control).toBeVisible();
	await expect(control).toBeEnabled();
	await expect(control).toHaveCSS('text-decoration-line', 'none');
	await checkColors();
	if (!hover) return;

	await control.hover();
	expect(await control.evaluate((node) => node.matches(':hover'))).toBe(true);
	await expect(control).toHaveCSS('text-decoration-line', 'underline');
	await control.evaluate(async (node) => {
		await Promise.all(node.getAnimations().map((transition) => transition.finished));
	});
	await checkColors();
}

test('home actions keep their opaque theme colors on hover', async ({ page, hasTouch }) => {
	await page.goto('/');
	const action = page.getByRole('link', { name: '空き状況を調べる', exact: true });
	await expectPrimaryAction(action, vintage, !hasTouch);
	const preview = page.getByRole('button', { name: 'イメージする' });
	await expectPrimaryAction(preview, vintage, !hasTouch);
	await page.getByRole('button', { name: 'ダークテーマに切り替え' }).click();
	await expectPrimaryAction(action, pumpkin, !hasTouch);
	await expectPrimaryAction(preview, pumpkin, !hasTouch);
});

test('signed-out login keeps the primary colors without starting authentication', async ({
	page,
	hasTouch
}) => {
	let sessionReads = 0;
	await page.route('**/auth/api/**', async (route) => {
		const request = route.request();
		if (
			request.method() === 'GET' &&
			new URL(request.url()).pathname === '/auth/api/auth/session'
		) {
			sessionReads += 1;
			return route.fulfill({ status: 401 });
		}
		await route.abort();
		throw new Error('Unexpected authentication request');
	});
	await page.goto('/auth');
	await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
	const login = page.getByRole('button', { name: 'Passkeyでログイン', exact: true });
	await expectPrimaryAction(login, vintage, !hasTouch);
	expect(sessionReads).toBe(1);
});

for (const theme of [
	{
		name: 'Vintage',
		background: 'rgb(230, 226, 218)',
		label: 'rgb(170, 56, 0)',
		field: 'rgb(132, 120, 103)',
		error: 'rgb(179, 32, 35)'
	},
	{
		name: 'Pumpkin',
		background: 'rgb(41, 46, 51)',
		label: 'rgb(255, 102, 25)',
		field: 'rgb(116, 128, 141)',
		error: 'rgb(255, 116, 116)'
	}
]) {
	test(`${theme.name} labels, guest field and error use contrasting colors`, async ({ page }) => {
		await page.goto('/');
		const preview = page.getByRole('region', { name: '何人で、ひと息つきますか。' });
		const guests = preview.getByLabel('プレビュー人数');
		await expect(guests).toBeEnabled();
		if (theme.name === 'Pumpkin')
			await page.getByRole('button', { name: 'ダークテーマに切り替え' }).click();
		await expect(page.locator('.app-shell')).toHaveCSS('background-color', theme.background);
		await expect(page.getByText('RIVERSIDE SAUNA')).toHaveCSS('color', theme.label);
		await expect(preview).toHaveCSS('background-color', theme.background);
		await expect(preview.getByText('LOCAL PREVIEW')).toHaveCSS('color', theme.label);
		const expectField = async (border: string) => {
			await expect(guests).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
			await expect(guests).toHaveCSS('border-top-style', 'solid');
			await expect(guests).toHaveCSS('border-top-width', '1px');
			await expect(guests).toHaveCSS('border-top-color', border);
		};
		await expectField(theme.field);
		await guests.fill('0');
		await preview.getByRole('button', { name: 'イメージする' }).click();
		await expect(guests).toHaveAttribute('aria-invalid', 'true');
		await expectField(theme.error);
		await expect(preview.getByText('1人以上で入力してください。')).toHaveCSS('color', theme.error);
	});
}
