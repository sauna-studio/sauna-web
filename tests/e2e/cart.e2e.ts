import { expect, test, type Page } from '@playwright/test';
import { navigationKeys } from './keyboard';

const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const url =
	'/availability?facilityID=' +
	facilityID +
	'&kind=overnight_tent&date=2032-12-31&start=15:30&endDate=2033-01-01&end=10:15&people=4';
const item = {
	productID: 'bbbbbbbb-0000-4000-8000-000000000006',
	startsAt: '2032-12-31T06:30:00Z',
	endsAt: '2033-01-01T01:15:00Z',
	tents: 1
};
const quoteID = 'cccccccc-0000-4000-8000-000000000001';
const holdID = 'cccccccc-0000-4000-8000-000000000002';
const issuedAt = '2029-01-01T00:00:00Z';
const quote = {
	quoteID,
	facilityID,
	people: 4,
	issuedAt,
	expiresAt: '2029-01-01T00:10:00Z',
	currency: 'JPY',
	totalMinor: '1200',
	guaranteed: false,
	items: [
		{ ...item, kind: 'overnight_tent', unitPriceMinor: '1200', units: '1', totalMinor: '1200' }
	]
};
const hold = {
	facilityID,
	quoteID,
	holdID,
	createdAt: '2029-01-01T00:01:00Z',
	expiresAt: '2029-01-01T00:16:00Z'
};
const reservation = {
	facilityID,
	holdID,
	reservationID: 'cccccccc-0000-4000-8000-000000000003',
	expiresAt: hold.expiresAt,
	status: 'pending_payment',
	paymentStatus: 'not_started',
	currency: 'JPY',
	totalMinor: '1200'
};

async function setup(page: Page) {
	const cart = page.getByRole('region', { name: '予約カート' });
	const click = (name: string) => cart.getByRole('button', { name, exact: true }).click();
	const user = {
		userID: 'ffffffff-0000-4000-8000-000000000001',
		csrfToken: 'a'.repeat(43),
		expiresAtUnixSeconds: 2100000000
	};
	await page.clock.setFixedTime(new Date(issuedAt));
	await page.route('**/auth/api/auth/session', (route) => route.fulfill({ json: user }));
	await page.goto(url);
	await page.getByRole('button', { name: 'カートに追加' }).click();
	await expect(cart).toContainText('林間テント');
	return { cart, click, user };
}

test('editing a tent count invalidates the old quote and requires a fresh server price', async ({
	page
}) => {
	const { cart, click } = await setup(page);
	const count = page.getByRole('spinbutton', { name: /張数/ });
	const change = page.getByRole('button', { name: '張数を変更' });
	const getQuote = cart.getByRole('button', { name: '見積もりを取得' });
	const holdButton = cart.getByRole('button', { name: '仮押さえする' });
	let quotes = 0;
	await page.route('**/booking/api/**', (route) => {
		expect(route.request().url()).toMatch(/\/cart-quotes$/);
		const tents = ++quotes;
		expect(route.request().postDataJSON()).toEqual({ people: 4, items: [{ ...item, tents }] });
		if (tents === 1) return route.fulfill({ json: quote });
		return route.fulfill({
			json: {
				...quote,
				quoteID: 'cccccccc-0000-4000-8000-000000000004',
				totalMinor: '2700',
				items: [
					{ ...quote.items[0], tents, units: '2', unitPriceMinor: '1350', totalMinor: '2700' }
				]
			}
		});
	});
	await click('見積もりを取得');
	await expect(cart).toContainText('1,200円');
	await expect(count).toHaveValue('1');
	await expect(change).toBeDisabled();
	await count.fill('3');
	await count.press('Enter');
	await expect(cart).toContainText('1,200円');
	await expect(holdButton).toBeEnabled();
	await count.fill('2');
	await change.press('Enter');
	await expect(cart).toContainText('見積もりを取り直してください');
	await expect(cart.getByRole('listitem')).toHaveCount(1);
	await expect(cart).toContainText('2張');
	await expect(cart).not.toContainText('1,200円');
	await expect(cart).not.toContainText('見積もり期限');
	await expect(holdButton).toHaveCount(0);
	await expect(getQuote).toBeEnabled();
	await page.reload();
	await expect(count).toHaveValue('2');
	await expect(change).toBeDisabled();
	await expect(holdButton).toHaveCount(0);
	expect(quotes).toBe(1);
	await getQuote.press('Enter');
	await expect(cart).toContainText('1,350円 × 2張泊');
	await expect(cart).toContainText('2,700円');
	await expect(holdButton).toBeEnabled();
	expect(quotes).toBe(2);
});

test('a failed edit does not replace a saved quote with an unsaved selection', async ({ page }) => {
	const { cart, click } = await setup(page);
	await page.route('**/booking/api/**', (route) => route.fulfill({ json: quote }));
	await click('見積もりを取得');
	await expect(cart).toContainText('1,200円');
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('Storage full', 'QuotaExceededError');
		};
	});
	await page.getByRole('spinbutton', { name: /張数/ }).fill('2');
	await page.getByRole('button', { name: '張数を変更' }).click();
	await expect(cart).toContainText('カートを保存できません');
	await expect(cart).toContainText('1張');
	await expect(cart).toContainText('1,200円');
	await page.reload();
	await expect(page.getByRole('spinbutton', { name: /張数/ })).toHaveValue('1');
	await expect(cart).toContainText('1,200円');
});

test('a delayed quote leaves keyboard focus where the customer moved it', async ({ page }) => {
	const { cart } = await setup(page);
	const response = Promise.withResolvers<void>();
	await page.route('**/booking/api/**', async (route) => {
		await response.promise;
		await route.fulfill({ json: quote });
	});
	const request = page.waitForRequest('**/cart-quotes');
	await cart.getByRole('button', { name: '見積もりを取得' }).press('Enter');
	await request;
	await expect(page.getByRole('spinbutton', { name: /張数/ })).toBeDisabled();
	const field = page.getByLabel('施設ID');
	await field.focus();
	response.resolve();
	await expect(cart).toContainText('1,200円');
	await expect(field).toBeFocused();
});

for (const moveFocus of [false, true]) {
	const destination = moveFocus ? 'the field selected while waiting' : 'the cart result';
	test(`a lost hold response leaves focus on ${destination}`, async ({ page }) => {
		const { cart, click } = await setup(page);
		await page.route('**/cart-quotes', (route) => route.fulfill({ json: quote }));
		await click('見積もりを取得');
		const hold = cart.getByRole('button', { name: '仮押さえする', exact: true });
		await expect(hold).toBeEnabled();
		const response = Promise.withResolvers<void>();
		let requests = 0;
		await page.route('**/inventory-holds', async (route) => {
			requests += 1;
			await response.promise;
			await route.abort();
		});

		const field = page.getByLabel('施設ID');
		try {
			await Promise.all([page.waitForRequest('**/inventory-holds'), hold.press('Enter')]);
			if (moveFocus) await field.focus();
		} finally {
			response.resolve();
		}
		const result = cart.getByRole('status');
		await expect(result).toHaveAccessibleDescription(/処理結果を確認できません.*再試行できます/);
		await expect(cart.getByRole('button', { name: '仮押さえを再試行' })).toBeEnabled();
		await expect(moveFocus ? field : result).toBeFocused();
		expect(requests).toBe(1);
	});
}

test('lost replies survive reload and quote expiry without repeating a mutation automatically', async ({
	page,
	browserName
}) => {
	const keys = await navigationKeys(page, browserName);
	const { cart, click, user } = await setup(page);
	let key: string | undefined;
	let holds = 0,
		creations = 0,
		cancellations = 0;
	await page.route('**/booking/api/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		expect(request.method()).toBe('POST');
		expect(request.headers()['x-sauna-csrf'] === user.csrfToken).toBe(true);
		const base = '/booking/api/facilities/' + facilityID + '/';
		if (path === base + 'cart-quotes') {
			expect(request.postDataJSON()).toEqual({ people: 4, items: [item] });
			return route.fulfill({ json: quote });
		}
		if (path === base + 'inventory-holds') {
			expect(request.postDataJSON()).toEqual({ quoteID });
			const id = request.headers()['idempotency-key'];
			if (++holds === 1) {
				key = id;
				return route.abort();
			}
			expect(!!key && key === id).toBe(true);
			return route.fulfill({ json: hold });
		}
		if (path === base + 'reservations') {
			expect(request.postDataJSON()).toEqual({ holdID });
			if (++creations === 1) return route.fulfill({ json: { ...reservation, totalMinor: '900' } });
			return route.fulfill({ json: reservation });
		}
		expect(path).toBe(base + 'inventory-holds/' + holdID + '/cancel');
		expect(request.postData()).toBeNull();
		if (++cancellations === 1) return route.abort();
		return route.fulfill({ status: 204 });
	});
	const result = cart.getByRole('status');
	const next = async (name: string) => {
		await expect(result).toBeFocused();
		await page.keyboard.press(keys.forward);
		await expect(cart.getByRole('button', { name, exact: true })).toBeFocused();
		await page.keyboard.press('Enter');
	};
	await cart.getByRole('button', { name: '見積もりを取得' }).press('Enter');
	await expect(cart).toContainText('在庫を確保していません');
	await expect(result).toHaveAccessibleName(/合計.*1,200円.*見積もり期限 2029-01-01 09:10:00/);
	await expect(result).toHaveAccessibleDescription(/在庫を確保していません/);
	await next('仮押さえする');
	await expect(cart).toContainText('処理結果を確認できません');
	await expect(result).toBeFocused();
	await expect(result).toHaveAccessibleDescription(/処理結果を確認できません.*再試行できます/);
	expect(
		await page.evaluate(
			(values) => {
				const saved = sessionStorage.getItem('sauna.cart.v1');
				return (
					!!saved?.startsWith('v1.') && values.every((value) => value && !saved.includes(value))
				);
			},
			[user.csrfToken, quoteID, facilityID, key]
		)
	).toBe(true);
	await page.clock.setFixedTime(new Date('2029-01-01T00:11:00Z'));
	await page.reload();
	await expect(cart).toContainText('前回の操作');
	expect(holds).toBe(1);
	await cart.getByRole('button', { name: '仮押さえを再試行' }).press('Enter');
	await expect(result).toHaveAccessibleName(/合計.*1,200円.*仮押さえ期限 2029-01-01 09:16:00/);
	await expect(page.getByRole('button', { name: '張数を変更' })).toBeDisabled();
	await expect(page.getByRole('spinbutton', { name: /張数/ })).toBeDisabled();
	await next('支払い待ちの予約を作成');
	await expect(cart).toContainText('処理結果を確認できません');
	await expect(result).toBeFocused();
	await expect(cart).not.toContainText('作成しました');
	await page.reload();
	await cart.getByRole('button', { name: '予約作成を再試行' }).press('Enter');
	await expect(cart).toContainText('まだ予約は確定していません');
	await expect(result).toHaveAccessibleDescription(/まだ予約は確定していません/);
	await expect(result).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(cart.getByRole('link', { name: '決済前の予約を確認' })).toBeFocused();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
	const cancel = cart.getByRole('button', { name: '予約を取り消す' });
	const back = cart.getByRole('button', { name: '戻る', exact: true });
	const confirm = cart.getByRole('button', { name: '取消を確定' });
	await cancel.press('Enter');
	await expect(back).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(cancel).toBeFocused();
	expect(cancellations).toBe(0);
	await page.keyboard.press('Enter');
	await expect(confirm).toBeVisible();
	await page.evaluate(() => {
		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
		window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
	});
	await expect(cart).toContainText('前回の操作');
	await expect(confirm).toHaveCount(0);
	expect(cancellations).toBe(0);
	await cancel.press('Enter');
	await expect(back).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(confirm).toBeFocused();
	expect(cancellations).toBe(0);
	await page.keyboard.press('Enter');
	await expect(cart).toContainText('処理結果を確認できません');
	await expect(cart).toBeFocused();
	await page.reload();
	await cart.getByRole('button', { name: '取消を再試行' }).press('Enter');
	await expect(back).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(confirm).toBeFocused();
	expect(cancellations).toBe(1);
	await page.keyboard.press('Enter');
	await expect(cart).toContainText('仮押さえを解除しました');
	await expect(cart).toBeFocused();
	expect([holds, creations, cancellations]).toEqual([2, 2, 2]);
	await click('林間テントを削除');
	await expect(cart).not.toContainText('林間テント');
});

test('expired quotes require a new estimate, a rejected hold unlocks the cart', async ({
	page
}) => {
	const { cart, click } = await setup(page);
	let quotes = 0;
	await page.route('**/booking/api/**', (route) => {
		if (route.request().url().endsWith('/cart-quotes')) {
			return route.fulfill({
				json:
					++quotes === 1
						? quote
						: { ...quote, issuedAt: quote.expiresAt, expiresAt: '2029-01-01T00:20:00Z' }
			});
		}
		return route.fulfill({ status: 409, json: {} });
	});
	await click('見積もりを取得');
	await expect(cart).toContainText('1,200円');
	await page.clock.setFixedTime(new Date(quote.expiresAt));
	await expect(cart).toContainText('見積もりの期限を過ぎました');
	await expect(cart.getByRole('button', { name: '仮押さえする' })).toHaveCount(0);
	await click('見積もりを取得');
	await click('仮押さえする');
	await expect(cart).toContainText('在庫が変わった');
	await click('林間テントを削除');
});

test('a different session cannot recover a quote or access its selection', async ({ page }) => {
	const { cart, click, user } = await setup(page);
	await page.route('**/booking/api/**', (route) => route.fulfill({ json: quote }));
	await click('見積もりを取得');
	await expect(cart).toContainText('1,200円');
	user.csrfToken = 'b'.repeat(43);
	user.userID = 'ffffffff-0000-4000-8000-000000000002';
	await page.reload();
	await expect(cart).toContainText('アカウントが変わりました');
	await expect(cart).not.toContainText('林間テント');
	expect(await page.evaluate(() => sessionStorage.getItem('sauna.cart.v1') === null)).toBe(true);
});

test('anonymous visitors have to sign in to request a quote', async ({ page }) => {
	const { cart, click } = await setup(page);
	let sent = false;
	await page.route('**/auth/api/auth/session', (route) => route.fulfill({ status: 403, json: {} }));
	await page.route('**/booking/api/**', (route) => {
		sent = true;
		return route.abort();
	});
	await click('見積もりを取得');
	await expect(cart.getByRole('link', { name: 'Passkeyでログイン' })).toHaveAttribute(
		'href',
		'/auth'
	);
	expect(sent).toBe(false);
});

test('cart combines an overnight stay with a sauna on the checkout date', async ({ page }) => {
	const { cart, click } = await setup(page);
	await page.goto(
		'/availability?facilityID=' +
			facilityID +
			'&kind=shared_sauna&date=2033-01-01&start=23:00&end=00:00&people=4'
	);
	await expect(cart).toContainText('林間テント');
	await page.getByRole('button', { name: 'カートに追加' }).click();
	await expect(cart).toContainText('共用の間');
	const shared = {
		productID: 'bbbbbbbb-0000-4000-8000-000000000004',
		startsAt: '2033-01-01T14:00:00Z',
		endsAt: '2033-01-01T15:00:00Z',
		tents: 0
	};
	await page.route('**/booking/api/**', (route) => {
		expect(route.request().postDataJSON()).toEqual({ people: 4, items: [item, shared] });
		return route.fulfill({
			json: {
				...quote,
				totalMinor: '2000',
				items: [
					...quote.items,
					{ ...shared, kind: 'shared_sauna', unitPriceMinor: '200', units: '4', totalMinor: '800' }
				]
			}
		});
	});
	await click('見積もりを取得');
	await expect(cart).toContainText('2,000円');
	await expect(cart).toContainText('200円 × 4人枠');
	await click('共用の間を削除');
	await expect(cart).not.toContainText('2,000円');
	await expect(cart.getByRole('button', { name: '見積もりを取得' })).toBeEnabled();
});

test('a changed session during a rejected request clears the previous account', async ({
	page
}) => {
	const { cart, click, user } = await setup(page);
	await page.route('**/booking/api/**', (route) => {
		if (route.request().url().endsWith('cart-quotes')) return route.fulfill({ json: quote });
		user.csrfToken = 'c'.repeat(43);
		return route.fulfill({ status: 400, json: {} });
	});
	await click('見積もりを取得');
	await click('仮押さえする');
	await expect(cart).toContainText('アカウントが変わりました');
	await expect(cart).not.toContainText('林間テント');
});

test('document headers prevent embedding before navigation into a booking', async ({ page }) => {
	await page.route('**/auth/api/auth/session', (route) => route.fulfill({ status: 401 }));
	for (const path of ['/', '/auth', '/availability']) {
		const response = await page.goto(path);
		expect(response?.headers()['x-frame-options']).toBe('DENY');
		expect(response?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
	}
});
