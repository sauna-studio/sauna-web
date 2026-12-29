import { expect, test } from '@playwright/test';

const facilityID = 'abcdefab-1234-4000-8000-aaaaaaaaaaaa';
const tent = 'Synthetic overnight tent';
const sauna = 'Synthetic shared sauna';

test.skip(
	process.env.SAUNA_CART_FIXTURE !== 'disposable-cart-v1',
	'Requires the disposable cart fixture'
);

test('customer changes tent count, requotes, holds and cancels a two-night stay with a next-day sauna', async ({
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
	let requests = 0;
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/booking/api/')) requests++;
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
		await results.getByLabel('張数').fill('1');
		await results.getByRole('button', { name: 'カートに追加' }).click();
		await expect(cart).toContainText(tent);
		await findVisit(false);
		await results.getByRole('button', { name: 'カートに追加' }).click();
		await expect(cart).toContainText(sauna);
		await expect(cart).toContainText(tent);

		const quote = cart.getByRole('button', { name: '見積もりを取得' });
		const hold = cart.getByRole('button', { name: '仮押さえする' });
		await quote.click();
		const tentLine = cart.getByRole('listitem').filter({ hasText: tent });
		const saunaLine = cart.getByRole('listitem').filter({ hasText: sauna });
		await expect(tentLine).toContainText('500円 × 2張泊');
		await expect(saunaLine).toContainText('200円 × 6人枠');
		await expect(cart).toContainText('2,200円');
		await expect(hold).toBeEnabled();

		await findVisit(true);
		const count = results.getByLabel('張数');
		await expect(count).toHaveValue('1');
		await count.fill('2');
		await results.getByRole('button', { name: '張数を変更' }).press('Enter');
		await expect(cart).toContainText('見積もりを取り直してください');
		await expect(cart).not.toContainText('2,200円');
		await expect(cart).not.toContainText('見積もり期限');
		await expect(hold).toHaveCount(0);
		expect(requests).toBe(1);
		await page.reload();
		await expect(cart.getByRole('listitem')).toHaveCount(2);
		await expect(cart).toContainText('2張');
		await expect(cart).toContainText(sauna);
		await expect(hold).toHaveCount(0);
		expect(requests).toBe(1);

		await quote.click();
		await expect(tentLine).toContainText('500円 × 4張泊');
		await expect(saunaLine).toContainText('200円 × 6人枠');
		await expect(cart).toContainText('3,200円');
		await hold.click();
		await cart.getByRole('button', { name: '支払い待ちの予約を作成' }).click();
		await expect(cart).toContainText('支払い待ちの予約を作成しました。');
		await expect(cart).toContainText('まだ予約は確定していません');
		expect(requests).toBe(4);
		expect(statuses).toEqual([200, 200, 200, 200]);
		// A fresh tab shares the session cookie without inheriting the cart.
		const history = await context.newPage();
		await history.route('https://**', (route) => route.abort());
		history.setDefaultTimeout(6500);
		const reads: number[] = [];
		history.on('response', (response) => {
			const { pathname } = new URL(response.url());
			// Each opened detail also reads its messages.
			if (pathname.startsWith('/booking/api/') && !pathname.endsWith('/messages'))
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
			const lines = detail.getByRole('listitem');
			await expect(lines).toHaveCount(2);
			await expect(lines.filter({ hasText: tent })).toContainText('500円 × 4（課金数量）');
			await expect(lines.filter({ hasText: sauna })).toContainText('200円 × 6（課金数量）');
			await expect(detail).toContainText('3,200円');
			await detail.getByRole('button', { name: 'Stripe のテスト決済へ進む' }).click();
			await expect(history.locator('#notice')).toContainText('支払い状況は未確認');
			await expect(detail).toHaveCount(0);
			await submit.click();
			await history.getByRole('button', { name: /支払い待ち.*明細を見る/ }).click();
			await detail.getByRole('button', { name: '予約を取り消す' }).click();
			await detail.getByRole('button', { name: '取消を確定' }).click();
			await expect(history.getByText(/予約を取り消しました/)).toBeVisible();
			await submit.click();
			await history.getByRole('button', { name: /取消済み.*明細を見る/ }).click();
			await expect(detail).toContainText('この予約は取り消されました');
			await expect(detail.getByRole('button', { name: '予約を取り消す' })).toHaveCount(0);
			expect(reads).toEqual([200, 200, 503, 200, 200, 204, 200, 200]);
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
