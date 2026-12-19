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
	await expect(confirm).toHaveCount(0);
	await expect(cancel).toHaveCount(0);
	expect(writes()).toBe(0);
});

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
	await expect(page.getByText(/表示できる決済前の予約はありません/)).toBeVisible();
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
	await expect(page.getByText(/取消の結果を確認できません/)).toBeVisible();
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
	await page.getByRole('link', { name: '決済前の予約を確認' }).click();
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
