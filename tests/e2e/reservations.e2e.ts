import { expect, test, type Page } from '@playwright/test';
import type { components } from '../../src/lib/api/schema.js';
import { mockPasskeyList } from './credentials';
import { navigationKeys } from './keyboard';

const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const reservationID = 'bbbbbbbb-0000-4000-8000-000000000001';
const holdID = 'cccccccc-0000-4000-8000-000000000001';
const path = '/booking/api/facilities/' + facilityID + '/reservations';
const summary = {
	reservationID,
	holdID,
	facilityID,
	status: 'pending_payment',
	paymentStatus: 'not_started',
	currency: 'JPY',
	totalMinor: '3200',
	createdAt: '2031-01-01T01:00:00Z',
	expiresAt: '2031-01-01T01:15:00Z'
} satisfies components['schemas']['ReservationSummary'];
const detail = {
	reservation: summary,
	items: [
		{
			productID: 'aaaaaaaa-0000-4000-8000-000000000003',
			productName: '川辺のテント',
			startsAt: '2031-05-01T06:00:00Z',
			endsAt: '2031-05-03T01:00:00Z',
			quantity: 4,
			unitPriceMinor: '500',
			totalMinor: '2000'
		},
		{
			productID: 'aaaaaaaa-0000-4000-8000-000000000004',
			productName: '朝のサウナ',
			startsAt: '2031-05-02T00:00:00Z',
			endsAt: '2031-05-02T02:00:00Z',
			quantity: 6,
			unitPriceMinor: '200',
			totalMinor: '1200'
		}
	]
} satisfies components['schemas']['ReservationDetail'];

async function visit(page: Page) {
	const user = {
		userID: 'dddddddd-0000-4000-8000-000000000001',
		csrfToken: 'a'.repeat(43),
		expiresAtUnixSeconds: 2100000000
	};
	let cancelled = false;
	let writes = 0;
	await page.clock.setFixedTime(new Date('2031-01-01T01:07:00Z'));
	await page.route('**/auth/api/auth/session', (route) => route.fulfill({ json: user }));
	await page.route('**/booking/api/**', (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname.endsWith('/messages'))
			return route.fulfill({ json: { messages: [], more: false } });
		const reservation = cancelled ? { ...summary, status: 'cancelled' } : summary;
		if (request.method() === 'GET') {
			expect(url.searchParams.get('scope')).toBe('before_checkout');
			expect('x-sauna-csrf' in request.headers()).toBe(false);
			if (url.pathname === path) return route.fulfill({ json: { reservations: [reservation] } });
			expect(url.pathname).toBe(path + '/' + reservationID);
			return route.fulfill({ json: { ...detail, reservation } });
		}
		expect(request.method()).toBe('POST');
		expect(url.pathname).toBe(
			'/booking/api/facilities/' + facilityID + '/inventory-holds/' + holdID + '/cancel'
		);
		expect(request.headers()['x-sauna-csrf'] === user.csrfToken).toBe(true);
		cancelled = true;
		writes++;
		return route.fulfill({ status: 204 });
	});
	await page.goto('/reservations?facilityID=' + facilityID);
	const show = page.getByRole('button', { name: '予約を表示' });
	await expect(show).toBeEnabled();
	await expect(page.getByLabel('施設ID')).toHaveValue(facilityID);
	const open = page.getByRole('button', { name: /明細を見る/ });
	const cancel = page.getByRole('button', { name: '予約を取り消す' });
	const confirm = page.getByRole('button', { name: '取消を確定' });
	return { show, open, cancel, confirm, user, writes: () => writes };
}

test('a customer can review exact charges and confirm cancellation without persisting history', async ({
	page,
	browserName
}) => {
	const keys = await navigationKeys(page, browserName);
	const { show, open, cancel, confirm, writes } = await visit(page);
	await show.press('Enter');
	await expect(open).toContainText('支払い待ち');
	await expect(page.locator('#results')).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(open).toBeFocused();
	await page.keyboard.press('Enter');
	const panel = page.getByRole('region', { name: '予約の明細' });
	await expect(panel).toContainText('2031-05-01 15:00 〜 2031-05-03 10:00');
	await expect(panel).toContainText('200円 × 6');
	await expect(panel).toContainText('3,200円');
	await expect(panel).toContainText('予約は未確定');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(await page.evaluate(() => sessionStorage.length === 0 && localStorage.length === 0)).toBe(
		true
	);
	expect(page.url().includes(reservationID)).toBe(false);
	const back = panel.getByRole('button', { name: '戻る', exact: true });
	await expect(panel).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(panel.getByRole('button', { name: '一覧に戻る' })).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(panel.getByRole('button', { name: 'Stripe のテスト決済へ進む' })).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(cancel).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(back).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(cancel).toBeFocused();
	expect(writes()).toBe(0);
	await page.keyboard.press('Enter');
	await expect(back).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(confirm).toBeFocused();
	expect(writes()).toBe(0);
	await page.keyboard.press('Enter');
	await expect(page.getByText(/予約を取り消しました/)).toBeVisible();
	await expect(page.locator('#notice')).toBeFocused();
	await show.click();
	await expect(open).toContainText('取消済み');
	await open.click();
	await expect(panel).toContainText('取り消されました');
	await expect(cancel).toHaveCount(0);
	await expect(panel.getByRole('button', { name: /テスト決済/ })).toHaveCount(0);
	expect(writes()).toBe(1);
});

test('a new login between viewing and confirming invalidates the selection without sending', async ({
	page
}) => {
	const { show, open, cancel, confirm, user, writes } = await visit(page);
	await show.click();
	await open.click();
	await cancel.click();
	user.csrfToken = 'b'.repeat(43);
	await confirm.click();
	await expect(page.getByRole('link', { name: 'Passkeyでログイン' })).toBeVisible();
	await expect(page.getByText('朝のサウナ')).toHaveCount(0);
	expect(writes()).toBe(0);
});

test('switching tabs discards the pending confirmation and the deadline prevents cancellation', async ({
	page
}) => {
	const { show, open, cancel, confirm, writes } = await visit(page);
	await show.click();
	await open.click();
	await cancel.click();
	await expect(confirm).toBeVisible();
	await page.evaluate(() => window.dispatchEvent(new Event('blur')));
	await expect(confirm).toHaveCount(0);
	await expect(page.getByText('朝のサウナ')).toHaveCount(0);
	await show.click();
	await open.click();
	await cancel.click();
	await page.clock.setFixedTime(new Date(summary.expiresAt));
	await expect(page.getByText('期限切れ', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /テスト決済/ })).toHaveCount(0);
	await expect(confirm).toHaveCount(0);
	await expect(cancel).toHaveCount(0);
	expect(writes()).toBe(0);
});

const checkoutPath = '/booking/api/facilities/' + facilityID + '/checkout-sessions';
const checkoutLink = {
	reservationID,
	expiresAt: summary.expiresAt,
	checkoutURL: 'https://checkout.stripe.com/c/pay/cs_test_synthetic#sample'
};

async function openForCheckout(page: Page) {
	const view = await visit(page);
	await view.show.click();
	await view.open.click();
	const pay = page.getByRole('button', { name: 'Stripe のテスト決済へ進む' });
	await expect(pay).toBeEnabled();
	return { ...view, pay };
}

test('only one explicit payment request opens the matching test session without a referrer', async ({
	page
}) => {
	const { pay, user, writes } = await openForCheckout(page);
	let requests = 0;
	let visits = 0;
	await page.route('**' + checkoutPath, async (route) => {
		requests++;
		const request = route.request();
		expect(request.method()).toBe('POST');
		expect(request.postDataJSON()).toEqual({ reservationID });
		expect(request.headers()['x-sauna-csrf'] === user.csrfToken).toBe(true);
		expect(request.headers()['idempotency-key']).toBeUndefined();
		await route.fulfill({ json: checkoutLink, headers: { 'Cache-Control': 'no-store' } });
	});
	await page.route('https://checkout.stripe.com/**', async (route) => {
		visits++;
		expect(route.request().isNavigationRequest()).toBe(true);
		expect(route.request().headers().referer).toBeUndefined();
		expect(route.request().headers()['x-sauna-csrf']).toBeUndefined();
		await route.fulfill({ contentType: 'text/html', body: '<title>Test checkout</title>' });
	});
	await page.evaluate(() => {
		const button = document.querySelector<HTMLButtonElement>(
			'button[aria-describedby="checkout-info"]'
		)!;
		button.click();
		button.click();
	});
	await expect(page).toHaveTitle('Test checkout');
	expect(page.url() === checkoutLink.checkoutURL).toBe(true);
	expect(visits).toBe(1);
	expect(requests).toBe(1);
	expect(writes()).toBe(0);
	await page.goBack();
	await expect(page.getByRole('heading', { name: '予約の確認' })).toBeVisible();
	await expect(pay).toHaveCount(0);
	await expect(page.locator('#notice')).not.toContainText('移動します');
	// Navigating away saves the router's own scroll and history entries.
	expect(
		await page.evaluate(
			(markers) =>
				localStorage.length === 0 &&
				Object.keys(sessionStorage).every((name) => name.startsWith('sveltekit:')) &&
				markers.every((marker) => !JSON.stringify(sessionStorage).includes(marker)),
			[
				reservationID,
				holdID,
				'cs_test_synthetic',
				'checkout.stripe.com',
				user.csrfToken,
				'川辺のテント'
			]
		)
	).toBe(true);
	for (const suffix of ['', '?success=true&reservationID=' + reservationID, '?cancelled=true']) {
		await page.goto('/reservations' + suffix);
		await expect(page.getByRole('button', { name: '予約を表示' })).toBeEnabled();
		await expect(
			page.getByText(/この画面に戻っただけでは、支払いや予約は確定しません/)
		).toBeVisible();
		await expect(page.getByText(/予約が確定|予約を取り消しました|支払いが完了/)).toHaveCount(0);
		await expect(pay).toHaveCount(0);
	}
	expect(requests).toBe(1);
	expect(writes()).toBe(0);
});

test('an invalid reply or unavailable gateway cannot expose a link, retain a stale cancellation or retry on reload', async ({
	page
}) => {
	const { pay, show, open, cancel, writes } = await openForCheckout(page);
	let requests = 0;
	let visits = 0;
	await page.route('https://**', (route) => {
		visits++;
		return route.abort();
	});
	for (const reply of [
		{ ...checkoutLink, reservationID: holdID },
		{ ...checkoutLink, expiresAt: '2031-01-01T01:16:00Z' },
		{ ...checkoutLink, checkoutURL: 'https://elsewhere.invalid/c/pay/cs_test_synthetic' },
		null
	]) {
		await page.route(
			'**' + checkoutPath,
			async (route) => {
				requests++;
				await route.fulfill({ status: reply ? 200 : 503, json: reply ?? checkoutLink });
			},
			{ times: 1 }
		);
		await pay.click();
		await expect(page.locator('#notice')).toContainText('支払い状況は未確認');
		expect((await page.content()).includes('cs_test_synthetic')).toBe(false);
		await expect(cancel).toHaveCount(0);
		await show.click();
		await open.click();
	}
	await page.reload();
	await expect(show).toBeEnabled();
	expect(requests).toBe(4);
	expect(visits).toBe(0);
	expect(writes()).toBe(0);
});

test('a checkout conflict closes stale actions without navigation or retries', async ({ page }) => {
	const { pay, show, cancel, writes } = await openForCheckout(page);
	let requests = 0;
	let visits = 0;
	await page.route('https://**', (route) => {
		visits++;
		return route.abort();
	});
	await page.route('**' + checkoutPath, (route) => {
		requests++;
		return route.fulfill({ status: 409, json: checkoutLink });
	});
	await pay.click();
	await expect(page.locator('#notice')).toContainText('状態が変わりました');
	await expect(cancel).toHaveCount(0);
	await expect(pay).toHaveCount(0);
	expect((await page.content()).includes('cs_test_synthetic')).toBe(false);
	await page.reload();
	await expect(show).toBeEnabled();
	expect(requests).toBe(1);
	expect(writes()).toBe(0);
	expect(visits).toBe(0);
});

for (const state of ['idle', 'busy']) {
	test(`leaving the page stops ${state} checkout while the next page is still loading`, async ({
		page
	}) => {
		const { pay, show, cancel } = await openForCheckout(page);
		const payment = Promise.withResolvers<void>();
		const nextPage = Promise.withResolvers<void>();
		let visits = 0;
		await page.route('https://**', (route) => {
			visits++;
			return route.abort();
		});
		await page.route('**' + checkoutPath, async (route) => {
			await payment.promise;
			await route.fulfill({ json: checkoutLink });
		});
		await page.route('**/availability/__data.json*', async (route) => {
			await nextPage.promise;
			await route.continue();
		});
		try {
			if (state === 'busy') {
				const started = page.waitForRequest('**' + checkoutPath);
				await pay.click();
				await started;
			}
			const loading = page.waitForRequest('**/availability/__data.json*', { timeout: 5000 });
			await page
				.getByRole('link', { name: '空き状況を調べる' })
				.evaluate((link) => (link as HTMLAnchorElement).click());
			await loading;
			await expect(pay).toHaveCount(0);
			await expect(cancel).toHaveCount(0);
			await expect(show).toBeDisabled();
			payment.resolve();
			await expect(page.locator('#notice')).not.toContainText('移動します');
		} finally {
			payment.resolve();
			nextPage.resolve();
		}
		await expect(page).toHaveURL(/\/availability$/);
		expect(visits).toBe(0);
	});
}

test('changing user before checkout prevents the request', async ({ page }) => {
	const { user, pay } = await openForCheckout(page);
	let attempts = 0;
	await page.route('**' + checkoutPath, (route) => {
		attempts++;
		return route.abort();
	});
	user.csrfToken = 'b'.repeat(43);
	await pay.click();
	await expect(page.locator('#notice')).toContainText('ログインが必要です');
	expect(attempts).toBe(0);
});

for (const changed of ['session', 'deadline', 'blur', 'facility', 'scope']) {
	test(`a change to ${changed} during checkout prevents late navigation`, async ({ page }) => {
		const { user, pay, cancel } = await openForCheckout(page);
		let visits = 0;
		await page.route('https://**', (route) => {
			visits++;
			return route.abort();
		});
		await page.route('**' + checkoutPath, async (route) => {
			if (changed === 'session') user.userID = facilityID;
			if (changed === 'deadline') await page.clock.setFixedTime(new Date(summary.expiresAt));
			if (changed === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
			if (changed === 'facility') await page.getByLabel('施設ID').fill(holdID);
			if (changed === 'scope')
				await page.getByRole('radio', { name: /決済後も含むすべて/ }).check();
			await route.fulfill({ json: checkoutLink });
		});
		await pay.click();
		await expect(pay).toHaveCount(0);
		await expect(cancel).toHaveCount(0);
		if (changed === 'session')
			await expect(page.locator('#notice')).toContainText('ログインが必要です');
		if (changed === 'deadline') await expect(page.locator('#notice')).toContainText('期限');
		await expect(page.getByRole('button', { name: '予約を表示' })).toBeEnabled();
		expect(visits).toBe(0);
	});
}

test('facility edits clear data, empty pages and expired cursors do not keep old records', async ({
	page
}) => {
	const { show, open } = await visit(page);
	let before: string | null = null;
	const records = Array.from({ length: 10 }, (_, i) => ({
		...summary,
		reservationID: reservationID.slice(0, -1) + i,
		holdID: holdID.slice(0, -1) + i
	}));
	let empty = false;
	await page.route('**/booking/api/**', (route) => {
		const url = new URL(route.request().url());
		before = url.searchParams.get('before');
		if (before) return route.fulfill({ status: 404, json: {} });
		return route.fulfill({
			json: empty
				? { reservations: [] }
				: { reservations: records, nextBefore: records[9].reservationID }
		});
	});
	await show.click();
	await expect(open).toHaveCount(10);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await page.getByRole('button', { name: '次のページ' }).click();
	await expect(page.getByText(/先頭から再検索/)).toBeVisible();
	expect(before).toBe(records[9].reservationID);
	await expect(open).toHaveCount(0);
	await show.click();
	await expect(open).toHaveCount(10);
	await page.getByLabel('施設ID').fill(holdID);
	await expect(open).toHaveCount(0);
	empty = true;
	await show.click();
	const none = page.getByText(/表示できる決済前の予約はありません/);
	await expect(none).toContainText('予約し直す前に施設に');
});

test('mismatched details and indeterminate cancellations never show success or offer automatic retries', async ({
	page
}) => {
	const { show, open, cancel, confirm } = await visit(page);
	await show.click();
	await page.route(
		'**/reservations/' + reservationID + '?*',
		(route) =>
			route.fulfill({ json: { ...detail, reservation: { ...summary, holdID: facilityID } } }),
		{ times: 1 }
	);
	await open.click();
	await expect(page.getByText(/予約を取得できません/)).toBeVisible();
	await expect(cancel).toHaveCount(0);
	await show.click();
	await open.click();
	await cancel.click();
	let attempts = 0;
	await page.route('**/inventory-holds/*/cancel', (route) => {
		attempts++;
		return route.abort();
	});
	await confirm.click();
	await expect(page.locator('#notice')).toContainText('取消の結果を確認できません');
	await expect(page.getByText(/予約を取り消しました/)).toHaveCount(0);
	await page.reload();
	await expect(show).toBeEnabled();
	expect(attempts).toBe(1);
});

test('an elapsed hold can be cancelled before the expiry worker releases it', async ({ page }) => {
	const { show, open, cancel } = await visit(page);
	await page.route('**/booking/api/**', (route) =>
		route.fulfill({
			json:
				new URL(route.request().url()).pathname === path
					? { reservations: [{ ...summary, status: 'expired' }] }
					: { ...detail, reservation: { ...summary, status: 'cancelled' } }
		})
	);
	await show.click();
	await expect(open).toContainText('期限切れ');
	await open.click();
	await expect(page.getByText('この予約は取り消されました。')).toBeVisible();
	await expect(cancel).toHaveCount(0);
});

test('unavailable cross-tab messaging does not bypass session checks', async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(window, 'BroadcastChannel', {
			value: class {
				constructor() {
					throw new DOMException('blocked', 'SecurityError');
				}
			}
		});
	});
	const { show, open } = await visit(page);
	await show.click();
	await expect(open).toBeVisible();
	await page.route('**/auth/api/auth/session', (route) => route.fulfill({ status: 401, json: {} }));
	await open.click();
	await expect(open).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Passkeyでログイン' })).toBeVisible();
});

test('the sign-in round trip preserves only the public facility and never opens a reservation automatically', async ({
	page
}) => {
	const { show, open } = await visit(page);
	await mockPasskeyList(page, 1);
	await page.route(
		'**/auth/api/auth/session',
		(route) => route.fulfill({ status: 401, json: {} }),
		{ times: 1 }
	);
	await show.click();
	await page.getByRole('link', { name: 'Passkeyでログイン' }).click();
	await expect(page.getByTestId('session-status')).toHaveText('ログインしています。');
	await expect(page.getByTestId('managed-passkeys').getByRole('listitem')).toHaveCount(1);
	await page.getByRole('link', { name: '予約を確認' }).click();
	await expect(page.getByLabel('施設ID')).toHaveValue(facilityID);
	await expect(open).toHaveCount(0);
	await show.click();
	await expect(open).toBeVisible();
});

test('a login change notification removes the visible detail and cancellation target', async ({
	page
}) => {
	const { show, open, cancel, confirm, writes } = await visit(page);
	await show.click();
	await open.click();
	await cancel.click();
	await expect(confirm).toBeVisible();
	await page.evaluate(() => {
		const other = new BroadcastChannel('sauna.session');
		other.postMessage('changed');
		other.close();
	});
	await expect(confirm).toHaveCount(0);
	await expect(page.getByText('朝のサウナ')).toHaveCount(0);
	expect(writes()).toBe(0);
});

test('exact large integer amounts fit in the list and detail on a narrow screen', async ({
	page
}) => {
	await page.setViewportSize({ width: 320, height: 740 });
	const { show, open } = await visit(page);
	const totalMinor = '9223372036854775807';
	const item = { ...summary, totalMinor };
	await page.route('**/booking/api/**', (route) =>
		route.fulfill({
			json:
				new URL(route.request().url()).pathname === path
					? { reservations: [item] }
					: {
							reservation: item,
							items: [{ ...detail.items[0], quantity: 1, unitPriceMinor: totalMinor, totalMinor }]
						}
		})
	);
	await show.click();
	const digits = '9,223,372,036,854,775,807円';
	await expect(open).toContainText(digits);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await open.click();
	await expect(page.getByRole('region', { name: '予約の明細' })).toContainText(digits);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

type Entry = components['schemas']['ReservationHistoryEntry'];
const entry = {
	...summary,
	refundStatus: 'none',
	needsReview: false,
	actions: ['start_checkout', 'cancel_hold']
} satisfies Entry;

async function openHistory(page: Page, initial: Partial<Entry>) {
	const view = await visit(page);
	const state = { entry: { ...entry, ...initial } as Entry, status: 200 };
	const scopes: (string | null)[] = [];
	await page.route('**' + path + '**', (route) => {
		if (new URL(route.request().url()).pathname.endsWith('/messages')) return route.fallback();
		const request = route.request();
		const url = new URL(request.url());
		if (request.method() !== 'GET') return route.fallback();
		scopes.push(url.searchParams.get('scope'));
		if (url.searchParams.get('scope') !== 'history') return route.fallback();
		if (state.status !== 200) return route.fulfill({ status: state.status, json: {} });
		return route.fulfill({
			json:
				url.pathname === path
					? { scope: 'history', reservations: [state.entry] }
					: { scope: 'history', reservation: state.entry, items: detail.items }
		});
	});
	await page.getByRole('radio', { name: /決済後も含むすべて/ }).check();
	const panel = page.getByRole('region', { name: '予約の明細' });
	const pay = page.getByRole('button', { name: /テスト決済/ });
	return { ...view, state, scopes, panel, pay };
}

for (const [name, change, badge, texts] of [
	[
		'a payment that is still being verified',
		{ status: 'processing', paymentStatus: 'processing' },
		'確認中',
		['もう一度支払わず']
	],
	[
		'a paid booking awaiting confirmation',
		{ status: 'awaiting_confirmation', paymentStatus: 'paid' },
		'予約確定待ち',
		['予約の確定を待っています']
	],
	[
		'a confirmed booking when the API accepts no cancellations',
		{ status: 'confirmed', paymentStatus: 'paid' },
		'予約確定',
		['お支払いと予約が確定しています', 'この画面では受け付けていません']
	],
	[
		'a confirmed booking that staff must review',
		{ status: 'confirmed', paymentStatus: 'paid', needsReview: true },
		'予約確定',
		['ご来店の前に施設にご確認ください', '施設での確認が必要です']
	],
	[
		'a cancellation with a pending refund',
		{ status: 'cancelled', paymentStatus: 'paid', refundStatus: 'pending' },
		'取消済み',
		['返金手続き中', '返金の手続きをしています']
	],
	[
		'a cancellation by the facility with a pending refund',
		{
			status: 'cancelled',
			paymentStatus: 'paid',
			refundStatus: 'pending',
			cancelledBy: 'facility'
		},
		'施設都合で取消',
		['施設の都合により', '全額が返金の対象です', '返金手続き中']
	],
	[
		'a refund that the facility handles by hand',
		{
			status: 'cancelled',
			paymentStatus: 'paid',
			refundStatus: 'failed',
			needsReview: true,
			refundHandling: 'facility_refund'
		},
		'取消済み',
		['施設で返金を手続き', '届いていない場合は、予約IDを添えて施設にご連絡ください']
	],
	[
		'a refund that the facility has checked',
		{
			status: 'cancelled',
			paymentStatus: 'paid',
			refundStatus: 'pending',
			needsReview: true,
			refundHandling: 'facility_checked'
		},
		'取消済み',
		['施設で確認済み', '施設での確認が終わりました']
	],
	[
		'a completed refund that staff must still review',
		{ status: 'cancelled', paymentStatus: 'paid', refundStatus: 'succeeded', needsReview: true },
		'取消済み',
		['返金済み', '施設での確認が必要です']
	],
	[
		'records that cannot establish a state',
		{ status: 'under_review', paymentStatus: 'unknown', needsReview: true },
		'要確認',
		['予約の状況を確認できません', '施設での確認が必要です']
	]
] as const)
	test(`history distinguishes ${name} without offering payment or cancellation`, async ({
		page
	}) => {
		const { show, open, cancel, panel, pay, scopes, writes } = await openHistory(page, {
			actions: [],
			...change
		} as Partial<Entry>);
		await show.click();
		await expect(open).toContainText(badge);
		await open.click();
		await expect(panel).toContainText(badge);
		for (const text of texts) await expect(panel).toContainText(text);
		await expect(panel).toContainText('3,200円');
		await expect(pay).toHaveCount(0);
		await expect(cancel).toHaveCount(0);
		expect(scopes).toEqual(['history', 'history']);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
			true
		);
		expect(
			await page.evaluate(() => sessionStorage.length === 0 && localStorage.length === 0)
		).toBe(true);
		expect(page.url().includes(reservationID)).toBe(false);
		expect(writes()).toBe(0);
	});

test('cancellation guidance ends when the first visit starts or staff must review', async ({
	page
}) => {
	const { show, open, panel, state } = await openHistory(page, {
		status: 'confirmed',
		paymentStatus: 'paid',
		actions: []
	});
	const guidance = panel.getByText(/この画面では受け付けていません/);
	await show.click();
	await open.click();
	await expect(guidance).toBeVisible();
	await page.clock.setFixedTime(new Date(detail.items[0].startsAt));
	await expect(guidance).toHaveCount(0);
	await expect(panel).toContainText('お支払いと予約が確定しています');
	await page.clock.setFixedTime(new Date('2031-01-01T01:07:00Z'));
	state.entry = { ...state.entry, needsReview: true };
	await show.click();
	await open.click();
	await expect(panel).toContainText('施設での確認が必要です');
	await expect(guidance).toHaveCount(0);
});

test('unavailable history is explained and never replaced with the earlier list', async ({
	page
}) => {
	const { show, open, state, scopes } = await openHistory(page, {});
	const earlier = page.getByRole('radio', { name: '決済前の予約', exact: true });
	const all = page.getByRole('radio', { name: '決済後も含むすべて', exact: true });
	await expect(all).toHaveAccessibleDescription(/返金の状況/);
	await all.press('ArrowLeft');
	await expect(earlier).toBeChecked();
	await earlier.press('ArrowRight');
	await expect(all).toBeChecked();
	state.status = 503;
	await show.click();
	await expect(page.locator('#notice')).toContainText('決済後も含む予約を取得できません');
	await expect(open).toHaveCount(0);
	expect(scopes).toEqual(['history']);
	await page.getByRole('radio', { name: /決済前の予約/ }).check();
	await expect(page.locator('#notice')).not.toContainText('取得できません');
	expect(scopes).toEqual(['history']);
	await show.click();
	await expect(open).toContainText('支払い待ち');
	expect(scopes).toEqual(['history', 'before_checkout']);
	await page.getByRole('radio', { name: /決済後も含むすべて/ }).check();
	await expect(open).toHaveCount(0);
	await expect(page.locator('#notice')).toContainText('範囲を変更しました');
});

for (const shown of [false, true])
	test(`changing the range discards a list that is still loading ${shown ? 'over a previous page' : 'for the first time'}`, async ({
		page
	}) => {
		const { show, open } = await openHistory(page, {});
		if (shown) {
			await show.click();
			await expect(open).toBeVisible();
		}
		const reply = Promise.withResolvers<void>();
		await page.route('**' + path + '?*', async (route) => {
			await reply.promise;
			await route.fulfill({ json: { scope: 'history', reservations: [entry] } }).catch(() => {});
		});
		const started = page.waitForRequest('**' + path + '?*');
		await show.click();
		await started;
		const all = page.getByRole('radio', { name: '決済後も含むすべて' });
		const earlier = page.getByRole('radio', { name: '決済前の予約' });
		await all.press('ArrowLeft');
		await expect(earlier).toBeChecked();
		reply.resolve();
		await expect(show).toBeEnabled();
		await expect(page.locator('#notice')).toContainText('範囲を変更しました');
		await expect(earlier).toBeFocused();
		await expect(open).toHaveCount(0);
		await expect(page.getByRole('heading', { name: '予約一覧' })).toHaveCount(0);
	});

test('only the operations in the reply are offered and an unfinished checkout resumes once', async ({
	page
}) => {
	const { show, open, cancel, pay, state, writes } = await openHistory(page, {
		actions: ['cancel_hold']
	});
	await show.click();
	await open.click();
	await expect(cancel).toBeVisible();
	await expect(pay).toHaveCount(0);
	state.entry = { ...entry, paymentStatus: 'checkout_started', actions: ['resume_checkout'] };
	await show.click();
	await expect(open).toContainText('決済手続き中');
	await open.click();
	await expect(cancel).toHaveCount(0);
	let requests = 0;
	await page.route('**' + checkoutPath, (route) => {
		requests++;
		expect(route.request().postDataJSON()).toEqual({ reservationID });
		return route.fulfill({ json: checkoutLink, headers: { 'Cache-Control': 'no-store' } });
	});
	await page.route('https://checkout.stripe.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<title>Test checkout</title>' })
	);
	await page.getByRole('button', { name: 'Stripe のテスト決済を再開' }).click();
	await expect(page).toHaveTitle('Test checkout');
	expect(requests).toBe(1);
	expect(writes()).toBe(0);
});

test('an unfinished checkout stops offering payment at the hold deadline', async ({ page }) => {
	const { show, open, pay, panel } = await openHistory(page, {
		paymentStatus: 'checkout_started',
		actions: ['resume_checkout']
	});
	await show.click();
	await open.click();
	await expect(pay).toBeVisible();
	await page.clock.setFixedTime(new Date(summary.expiresAt));
	await expect(pay).toHaveCount(0);
	await expect(panel).toContainText('確認中');
	await expect(panel).toContainText('もう一度支払わず');
	await expect(page.getByText('期限切れ', { exact: true })).toHaveCount(0);
});

test('a detail that contradicts the list cannot reopen a cancelled booking', async ({ page }) => {
	const { show, open, cancel, pay, state } = await openHistory(page, {
		status: 'cancelled',
		paymentStatus: 'paid',
		refundStatus: 'pending',
		actions: []
	});
	await show.click();
	await expect(open).toContainText('取消済み');
	state.entry = entry;
	await open.click();
	await expect(page.locator('#notice')).toContainText('取得できません');
	await expect(pay).toHaveCount(0);
	await expect(cancel).toHaveCount(0);
});

const cancelBase = '/booking/api/facilities/' + facilityID + '/reservation-cancellations';
const refund = { currency: 'JPY', feeMinor: '0', refundMinor: '3200' };
const keep = { currency: 'JPY', feeMinor: '3200', refundMinor: '0' };
const cancellable = {
	status: 'confirmed',
	paymentStatus: 'paid',
	actions: ['preview_cancellation']
} satisfies Partial<Entry>;
type Reply = { status?: number; json?: object } | 'lost';

async function openCancellation(page: Page, terms = refund) {
	const view = await openHistory(page, cancellable);
	const calls: { path: string; key: string | undefined; body: object }[] = [];
	const replies: Record<string, Reply[]> = { '/preview': [], '': [], '/receipt': [] };
	const receipt = { ...terms, acceptedAt: '2031-01-01T01:07:00.000001Z' };
	const offer = {
		...terms,
		customerRule: 'at_least_24_hours_before',
		firstUseAt: detail.items[0].startsAt
	};
	await page.route('**' + cancelBase + '**', (route) => {
		const request = route.request();
		const suffix = new URL(request.url()).pathname.slice(cancelBase.length);
		expect(request.method()).toBe('POST');
		expect(request.headers()['x-sauna-csrf'] === view.user.csrfToken).toBe(true);
		calls.push({
			path: suffix,
			key: request.headers()['idempotency-key'],
			body: request.postDataJSON()
		});
		const reply = replies[suffix].shift() ?? { json: suffix === '/preview' ? offer : receipt };
		if (reply === 'lost') return route.abort();
		return route.fulfill({ headers: { 'Cache-Control': 'no-store' }, json: {}, ...reply });
	});
	await view.show.click();
	await view.open.click();
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	return {
		...view,
		calls,
		replies,
		preview: button('取消料を確認'),
		apply: button('取消を申請'),
		lookup: button('申請結果を確認'),
		resend: button('同じ内容で申請し直す'),
		notice: page.locator('#notice'),
		saved: () => page.evaluate(() => sessionStorage.getItem('sauna.cancellation.v1'))
	};
}

test('a customer applies only after reviewing the refund and acceptance is not shown as a refund', async ({
	page
}) => {
	const view = await openCancellation(page);
	const { panel, preview, apply, calls, notice } = view;
	await expect(panel).toContainText('確認だけでは取り消されません');
	await preview.press('Enter');
	const terms = page.getByRole('group', { name: '予約全体の取消内容' });
	await expect(terms).toContainText('3,200円');
	await expect(terms).toContainText('2031-04-30 15:00');
	await expect(terms).toContainText('元に戻せません');
	await expect(apply).toHaveAccessibleDescription(/取消料 0円 返金予定額 3,200円.*元に戻せません/);
	const decline = terms.getByRole('button', { name: '戻る' });
	await expect(decline).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(preview).toBeFocused();
	await expect(apply).toHaveCount(0);
	expect(calls).toEqual([{ path: '/preview', key: undefined, body: { reservationID } }]);
	expect(await view.saved()).toBeNull();
	await preview.click();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await apply.click();
	await expect(notice).toContainText('取消を受け付けました。返金はまだ完了していません');
	await expect(notice).not.toContainText('3,200円');
	await expect(notice).toBeFocused();
	expect(calls.map((call) => call.path)).toEqual(['/preview', '/preview', '']);
	expect(calls[2].body).toEqual({ reservationID, ...refund });
	expect(calls[2].key).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
	);
	expect(await view.saved()).toBeNull();
	expect(page.url().includes(reservationID)).toBe(false);
});

test('a full cancellation fee is explained before the application', async ({ page }) => {
	const { preview, apply, notice, calls } = await openCancellation(page, keep);
	await preview.click();
	await expect(page.getByRole('group', { name: '予約全体の取消内容' })).toContainText(
		'24時間を切っているため、返金はありません'
	);
	await apply.click();
	await expect(notice).toContainText('返金はありません');
	expect(calls[1].body).toEqual({ reservationID, ...keep });
});

test('changed terms are never accepted automatically', async ({ page }) => {
	const { preview, apply, replies, calls, notice, saved } = await openCancellation(page);
	replies[''].push({ status: 409 });
	replies['/receipt'].push({ status: 404 });
	await preview.click();
	await apply.click();
	await expect(notice).toContainText('取消を受け付けられませんでした');
	expect(calls.map((call) => call.path)).toEqual(['/preview', '', '/receipt']);
	expect(await saved()).toBeNull();
});

for (const accepted of [true, false])
	test(`a lost reply is looked up with the original key when it was ${accepted ? 'accepted' : 'not confirmed'}`, async ({
		page
	}) => {
		const view = await openCancellation(page);
		const { preview, apply, lookup, resend, replies, calls, notice, show, open } = view;
		replies[''].push('lost');
		if (!accepted) replies['/receipt'].push({ status: 404 });
		await preview.click();
		await apply.click();
		await expect(notice).toContainText('申請結果を確認できていません');
		const stored = await view.saved();
		expect(stored).toMatch(/^v1\./);
		expect(stored?.includes(reservationID)).toBe(false);
		await page.reload();
		await page.getByRole('radio', { name: '決済後も含むすべて' }).check();
		await show.click();
		await open.click();
		await expect(view.panel).toContainText('取消の申請結果が未確認です');
		await expect(preview).toHaveCount(0);
		await expect(resend).toHaveCount(0);
		// Reloading and opening the booking must not submit or look up anything.
		expect(calls.map((call) => call.path)).toEqual(['/preview', '']);
		await lookup.click();
		if (!accepted) {
			await expect(notice).toContainText('処理中の可能性があります');
			await expect(notice).toContainText('予約の再検索');
			await expect(notice).not.toContainText('失敗');
			expect(calls).toHaveLength(3);
			await resend.click();
			await expect.poll(() => calls[3]).toEqual(calls[1]);
		}
		await expect(notice).toContainText('取消を受け付けました');
		expect(calls[2]).toEqual({
			path: '/receipt',
			key: undefined,
			body: { reservationID, requestID: calls[1].key }
		});
		expect(calls).toHaveLength(accepted ? 3 : 4);
		expect(await view.saved()).toBeNull();
	});

test('a cancellation by the facility ends an application that never arrived', async ({ page }) => {
	const view = await openCancellation(page);
	const { preview, apply, lookup, replies, show, open, state, panel, calls } = view;
	replies[''].push('lost');
	replies['/receipt'].push({ status: 404 });
	await preview.click();
	await apply.click();
	await expect(view.notice).toContainText('申請結果を確認できていません');
	await page.reload();
	await page.getByRole('radio', { name: '決済後も含むすべて' }).check();
	await show.click();
	await open.click();
	await lookup.click();
	await expect(view.notice).toContainText('予約の再検索');
	state.entry = {
		...state.entry,
		status: 'cancelled',
		refundStatus: 'pending',
		cancelledBy: 'facility',
		actions: []
	};
	await show.click();
	await open.click();
	await expect(panel).toContainText('施設の都合により');
	await expect(panel).toContainText('返金手続き中');
	await expect(lookup).toHaveCount(0);
	expect(await view.saved()).toBeNull();
	expect(calls).toHaveLength(3);
});

test('another login cannot see an unresolved application and a cancelled booking resolves it', async ({
	page
}) => {
	const view = await openCancellation(page);
	const { preview, apply, lookup, replies, show, open, user, state, panel } = view;
	replies[''].push('lost');
	await preview.click();
	await apply.click();
	await expect(view.notice).toContainText('申請結果を確認できていません');
	const token = user.csrfToken;
	user.csrfToken = 'c'.repeat(43);
	await show.click();
	await open.click();
	await expect(preview).toBeVisible();
	await expect(lookup).toHaveCount(0);
	user.csrfToken = token;
	await page.reload();
	await page.getByRole('radio', { name: '決済後も含むすべて' }).check();
	await show.click();
	await open.click();
	await expect(lookup).toBeVisible();
	state.entry = { ...state.entry, status: 'cancelled', refundStatus: 'pending', actions: [] };
	await show.click();
	await open.click();
	await expect(panel).toContainText('返金手続き中');
	await expect(lookup).toHaveCount(0);
	expect(await view.saved()).toBeNull();
});

test('nothing is submitted when the application key cannot be kept', async ({ page }) => {
	const { preview, apply, calls, notice } = await openCancellation(page);
	await preview.click();
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('full', 'QuotaExceededError');
		};
	});
	await apply.click();
	await expect(notice).toContainText('取消を申請していません');
	expect(calls.map((call) => call.path)).toEqual(['/preview']);
});

for (const [name, leave] of [
	['leaving', (page) => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
	['editing the facility', (page) => page.getByLabel('施設ID').pressSequentially('123')],
	['changing the range', (page) => page.getByRole('radio', { name: '決済前の予約' }).check()]
] satisfies [string, (page: Page) => Promise<unknown>][])
	test(`${name} during an application reports an unknown result and keeps the key`, async ({
		page
	}) => {
		const view = await openCancellation(page);
		const { preview, apply, notice } = view;
		const reply = Promise.withResolvers<void>();
		let applications = 0;
		await page.route('**' + cancelBase, async (route) => {
			applications += 1;
			await reply.promise;
			await route.fulfill({ status: 503, json: {} }).catch(() => {});
		});
		await preview.click();
		await expect(apply).toBeEnabled();
		const sent = page.waitForRequest('**' + cancelBase);
		await page.evaluate(() => {
			const button = [...document.querySelectorAll('button')].find(
				(item) => item.textContent?.trim() === '取消を申請'
			)!;
			button.click();
			button.click();
		});
		await sent;
		await leave(page);
		await expect(notice).toContainText('申請結果を確認できていません');
		reply.resolve();
		await expect(apply).toHaveCount(0);
		expect(applications).toBe(1);
		expect(await view.saved()).toMatch(/^v1\./);
	});

test('an offer that does not match the booking is not shown', async ({ page }) => {
	const { preview, apply, replies, notice, calls } = await openCancellation(page);
	replies['/preview'].push({
		json: {
			...refund,
			refundMinor: '3199',
			customerRule: 'at_least_24_hours_before',
			firstUseAt: detail.items[0].startsAt
		}
	});
	await preview.click();
	await expect(notice).toContainText('取消は申請していません');
	await expect(notice).not.toContainText('決済前の予約');
	await expect(apply).toHaveCount(0);
	expect(calls).toHaveLength(1);
});

test('a refused resend still finds an application that was accepted earlier', async ({ page }) => {
	const view = await openCancellation(page);
	const { preview, apply, lookup, resend, replies, calls, notice, show, open } = view;
	replies[''].push('lost', { status: 409 });
	replies['/receipt'].push({ status: 404 });
	await preview.click();
	await apply.click();
	await expect(notice).toContainText('申請結果を確認できていません');
	await show.click();
	await open.click();
	await lookup.click();
	await resend.click();
	await expect(notice).toContainText('取消を受け付けました');
	expect(calls.map((call) => call.path)).toEqual(['/preview', '', '/receipt', '', '/receipt']);
	expect(await view.saved()).toBeNull();
});

for (const [name, reply] of [
	['a session that ended', { status: 401 }],
	['a refused session', { status: 403 }],
	['a rate limit', { status: 429 }],
	['a receipt for other terms', { json: { ...keep, acceptedAt: '2031-01-01T01:07:00.000001Z' } }]
] satisfies [string, Reply][])
	test(`${name} leaves an application unresolved`, async ({ page }) => {
		const view = await openCancellation(page);
		const { preview, apply, notice, calls, replies } = view;
		replies[''].push(reply);
		await preview.click();
		await apply.click();
		await expect(notice).toContainText(/申請結果(は未確認|を確認できていません)/);
		await expect(notice).not.toContainText('受け付けました');
		expect(calls.map((call) => call.path)).toEqual(['/preview', '']);
		expect(await view.saved()).toMatch(/^v1\./);
	});

test('an offer ends when the first visit starts', async ({ page }) => {
	const { preview, apply, replies, notice, panel, calls } = await openCancellation(page);
	replies['/preview'].push({
		json: { ...refund, customerRule: 'before_start', firstUseAt: detail.items[0].startsAt }
	});
	await preview.click();
	await expect(panel).toContainText('2031-05-01 15:00、日本時間）より前に受け付けた場合は、全額');
	await page.clock.setFixedTime(new Date(detail.items[0].startsAt));
	await expect(apply).toHaveCount(0);
	await expect(preview).toHaveCount(0);
	await expect(notice).toContainText('最初の利用開始時刻を過ぎた');
	expect(calls).toHaveLength(1);
});
