import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { navigationKeys } from './keyboard';

test.use({ timezoneId: 'America/Los_Angeles' });

const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const entry = `/availability?facilityID=${facilityID}`;
const submit = (page: Page) => page.getByRole('button', { name: '空き状況を検索' });
const results = (page: Page) => page.getByRole('region', { name: '検索結果' });

async function fillDayVisit(page: Page) {
	await page.getByLabel('利用日').fill('2032-12-31');
	await page.getByLabel('開始時刻').fill('23:00');
	await page.getByLabel('終了時刻').fill('00:00');
	await page.getByLabel('人数').fill('3');
}

test('keyboard search through midnight JST shows too few shared seats even with seats left', async ({
	page,
	browserName
}) => {
	const keys = await navigationKeys(page, browserName);
	await page.goto(entry);
	const facility = page.getByLabel('施設ID');
	await expect(facility).toHaveValue(facilityID);
	await facility.press(keys.forward);
	await expect(page.getByRole('radio', { name: '貸切サウナ' })).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByRole('radio', { name: '共用サウナ' })).toBeChecked();
	await expect(page.getByLabel('出発日')).toBeHidden();
	await fillDayVisit(page);
	await page.keyboard.press(keys.forward);
	await expect(submit(page)).toBeFocused();
	await page.keyboard.press(keys.backward);
	await expect(page.getByLabel('人数')).toBeFocused();
	await page.keyboard.press(keys.forward);
	await expect(submit(page)).toBeFocused();
	await page.keyboard.press('Enter');

	const result = results(page);
	await expect(result).toContainText('満席');
	await expect(result).toBeFocused();
	await expect(result).toContainText('残り 2席');
	await expect(result).toContainText('翌日 00:00');
	await expect(result).toContainText('ご希望の人数分の空きがありません');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});

test('overnight search focuses the invalid departure date and accepts a new year checkout in Tokyo', async ({
	page
}) => {
	await page.goto(entry);
	await page.getByRole('radio', { name: '宿泊テント' }).check();
	await page.getByLabel('利用日').fill('2032-12-31');
	await page.getByLabel('開始時刻').fill('15:30');
	const departure = page.getByLabel('出発日');
	await departure.fill('2032-12-31');
	await page.getByLabel('終了時刻').fill('10:15');
	await page.getByLabel('人数').fill('4');
	await submit(page).click();
	await expect(page.getByRole('alert')).toContainText('翌日以降');
	await expect(departure).toBeFocused();
	await expect(departure).toHaveAttribute('aria-invalid', 'true');
	await expect(results(page).getByRole('listitem')).toHaveCount(0);

	await departure.fill('2033-01-01');
	await submit(page).click();
	const result = results(page);
	await expect(result).toContainText('空きあり');
	await expect(result).toContainText('2033-01-01 10:15');
	await expect(result).toContainText('定員 4名');
	await expect(result).toContainText('1泊');
	await expect(result).toContainText('残り 2張');
	await expect(result).toContainText('予約や仮押さえはできません');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('repeating the same day tent search fetches fresh inventory', async ({ page }) => {
	// Give each parallel browser an independent inventory change.
	await page.goto(`/availability?facilityID=${randomUUID()}`);
	await page.getByRole('radio', { name: '日帰りテント' }).check();
	await fillDayVisit(page);
	await submit(page).click();
	const result = results(page);
	await expect(result).toContainText('空きあり');
	const firstURL = page.url();
	await submit(page).click();
	await expect(result).toContainText('満席');
	await expect(result).toContainText('残り 0張');
	await expect(page).toHaveURL(firstURL);
});

test.describe('server-rendered search', () => {
	test.use({ javaScriptEnabled: false });

	test('shows closures, capacity limits and a per-product failure separately without JavaScript', async ({
		page
	}) => {
		await page.goto(entry);
		await fillDayVisit(page);
		await submit(page).click();
		const items = results(page).getByRole('listitem');
		await expect(items).toHaveCount(3);
		await expect(items.filter({ hasText: '川の棟' })).toContainText('休業・受付時間外');
		await expect(items.filter({ hasText: '山の棟' })).toContainText('定員超過');
		await expect(items.filter({ hasText: '森の棟' })).toContainText('取得できません');
		await expect(items.filter({ hasText: '森の棟' })).not.toContainText('残り');
	});
});

test('distinguishes an empty public catalog from a failed request', async ({ page }) => {
	await page.goto('/availability?facilityID=aaaaaaaa-0000-4000-8000-000000000002');
	await fillDayVisit(page);
	await submit(page).click();
	await expect(page.getByRole('status')).toContainText('公開中の商品がありません');
	await page.getByLabel('施設ID').fill('aaaaaaaa-0000-4000-8000-000000000003');
	await submit(page).click();
	await expect(page.getByRole('status')).toContainText('検索できませんでした');
	await expect(page.getByLabel('人数')).toHaveValue('3');
	await expect(results(page)).not.toContainText('満席');
});

test('edits made before hydration keep their values and focus when scripts arrive', async ({
	page
}) => {
	const scripts = Promise.withResolvers<void>();
	await page.route('**/*.js', async (route) => {
		await scripts.promise;
		await route.continue();
	});
	const theme = page.getByRole('button', { name: 'ダークテーマに切り替え' });
	const people = page.getByLabel('人数');
	try {
		await page.goto(
			'/availability?facilityID=aaaaaaaa-0000-4000-8000-000000000002&kind=private_sauna&date=2032-12-30&start=11:00&end=12:00&people=2',
			{ waitUntil: 'commit' }
		);
		await expect(page.getByRole('status')).toContainText('公開中の商品がありません');
		await page.getByLabel('施設ID').fill(facilityID);
		await page.getByRole('radio', { name: '宿泊テント' }).check();
		await page.getByLabel('利用日').fill('2032-12-31');
		await page.getByLabel('開始時刻').fill('15:30');
		await page.getByLabel('出発日').fill('2033-01-01');
		await page.getByLabel('終了時刻').fill('10:15');
		await people.fill('4');
		await expect(theme).toHaveCount(0);
	} finally {
		scripts.resolve();
	}
	await expect(theme).toBeVisible();
	await expect(people).toBeFocused();
	await submit(page).click();
	await expect(results(page)).toContainText('林間テント');
	await expect(results(page)).toContainText('空きあり');
});

test('a half-entered checkout date cannot block a day visit after switching products', async ({
	page
}) => {
	await page.goto('/');
	await page.getByRole('link', { name: '空き状況を調べる' }).click();
	await page.getByLabel('施設ID').fill(facilityID);
	await page.getByRole('radio', { name: '宿泊テント' }).check();
	const checkout = page.getByLabel('出発日');
	await checkout.focus();
	await page.keyboard.type('01');
	await page.getByRole('radio', { name: '共用サウナ' }).check();
	await expect(checkout).toBeHidden();
	await fillDayVisit(page);
	await submit(page).click();
	await expect(results(page)).toContainText('残り 2席');
});
