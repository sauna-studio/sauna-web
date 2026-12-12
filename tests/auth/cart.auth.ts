import { expect, test } from '@playwright/test';

const facilityID = 'abcdefab-1234-4000-8000-aaaaaaaaaaaa';
const tent = 'Synthetic overnight tent';
const sauna = 'Synthetic shared sauna';

test.skip(
	process.env.SAUNA_CART_FIXTURE !== 'disposable-cart-v1',
	'Requires the disposable cart fixture'
);

test('customer quotes, holds and cancels a two-night stay with a next-day sauna', async ({
	context,
	page,
	baseURL
}) => {
	expect(baseURL).toBe('http://localhost:5173');
	page.setDefaultTimeout(6500);
	// Check the public synthetic inventory before creating an account in the isolated API.
	await page.goto(`/availability?facilityID=${facilityID}`);
	const search = page.getByRole('search');
	const results = page.locator('#results');
	const cart = page.getByRole('region', { name: '予約カート' });
	async function findVisit(stay: boolean) {
		await search.getByRole('radio', { name: stay ? '宿泊テント' : '共用サウナ' }).check();
		await search.getByLabel('利用日').fill(stay ? '2100-01-01' : '2100-01-02');
		await search.getByLabel('開始時刻').fill(stay ? '15:00' : '09:00');
		if (stay) await search.getByLabel('出発日').fill('2100-01-03');
		await search.getByLabel('終了時刻').fill(stay ? '10:00' : '11:00');
		await search.getByLabel('人数').fill('3');
		await search.getByRole('button', { name: '空き状況を検索' }).click();
		await expect(results.getByRole('heading', { name: stay ? tent : sauna })).toBeVisible();
		await expect(results).toContainText('空きあり');
	}
	await findVisit(true);
	const cdp = await context.newCDPSession(page);
	await cdp.send('WebAuthn.enable', { enableUI: false });
	const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true
		}
	});
	const statuses: number[] = [];
	page.on('response', (response) => {
		if (new URL(response.url()).pathname.startsWith('/booking/api/'))
			statuses.push(response.status());
	});
	try {
		await page.goto('/auth');
		await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
		await page.getByRole('button', { name: 'Passkeyを登録', exact: true }).click();
		await expect(page.getByRole('status')).toHaveText(
			'Passkeyを登録しました。続けてログインしてください。'
		);
		await page.getByRole('button', { name: 'Passkeyでログイン', exact: true }).click();
		await expect(page.getByTestId('session-status')).toHaveText('ログインしています。');

		await page.goto(`/availability?facilityID=${facilityID}`);
		await findVisit(true);
		await results.getByLabel('張数').fill('2');
		await results.getByRole('button', { name: 'カートに追加' }).click();
		await expect(cart).toContainText(tent);
		await findVisit(false);
		await results.getByRole('button', { name: 'カートに追加' }).click();
		await expect(cart).toContainText(sauna);
		await expect(cart).toContainText(tent);

		await cart.getByRole('button', { name: '見積もりを取得' }).click();
		await expect(cart).toContainText('3,200円');
		await cart.getByRole('button', { name: '仮押さえする' }).click();
		await cart.getByRole('button', { name: '支払い待ちの予約を作成' }).click();
		await expect(cart).toContainText('支払い待ちの予約を作成しました。');
		await expect(cart).toContainText('まだ予約は確定していません');
		expect(statuses).toEqual([200, 200, 200]);
		// A fresh tab shares the session cookie without inheriting the cart.
		const history = await context.newPage();
		history.setDefaultTimeout(6500);
		const reads: number[] = [];
		history.on('response', (response) => {
			if (new URL(response.url()).pathname.startsWith('/booking/api/'))
				reads.push(response.status());
		});
		try {
			await history.goto('/reservations');
			expect(await history.evaluate(() => sessionStorage.getItem('sauna.cart.v1') === null)).toBe(
				true
			);
			await history.getByLabel('施設ID').fill(facilityID);
			const submit = history.getByRole('button', { name: '予約を表示' });
			await submit.click();
			await history.getByRole('button', { name: /支払い待ち.*明細を見る/ }).click();
			const detail = history.getByRole('region', { name: '予約の明細' });
			await expect(detail).toContainText(tent);
			await expect(detail).toContainText(sauna);
			await expect(detail).toContainText('3,200円');
			await expect(detail).toContainText('500円 × 4');
			await expect(detail).toContainText('200円 × 6');
			await detail.getByRole('button', { name: '予約を取り消す' }).click();
			await detail.getByRole('button', { name: '取消を確定' }).click();
			await expect(history.getByText(/予約を取り消しました/)).toBeVisible();
			await submit.click();
			await history.getByRole('button', { name: /取消済み.*明細を見る/ }).click();
			await expect(detail).toContainText('この予約は取り消されました');
			await expect(detail.getByRole('button', { name: '予約を取り消す' })).toHaveCount(0);
			expect(reads).toEqual([200, 200, 204, 200, 200]);
		} finally {
			await history.close();
		}
		await page.goto('/auth');
		await page.getByRole('button', { name: 'ログアウト', exact: true }).click();
		await expect(page.getByTestId('session-status')).toHaveText('ログインしていません。');
	} finally {
		await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
		await cdp.send('WebAuthn.disable');
		await cdp.detach();
	}
});
