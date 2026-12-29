import { expect, test, type Page } from '@playwright/test';

// Synthetic replies only. The API's own checks are covered in sauna-api.
const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const reservationID = 'bbbbbbbb-0000-4000-8000-000000000001';
const bookings = '/booking/api/facilities/' + facilityID + '/reservations';
const start = new Date('2031-01-01T01:07:00Z');
const reservation = {
	reservationID,
	holdID: 'cccccccc-0000-4000-8000-000000000001',
	facilityID,
	status: 'expired',
	paymentStatus: 'not_started',
	currency: 'JPY',
	totalMinor: '2000',
	createdAt: '2031-01-01T00:30:00Z',
	expiresAt: '2031-01-01T00:45:00Z'
};
const items = [
	{
		productID: 'aaaaaaaa-0000-4000-8000-000000000003',
		productName: '朝のサウナ',
		startsAt: '2031-05-01T06:00:00Z',
		endsAt: '2031-05-01T08:00:00Z',
		quantity: 4,
		unitPriceMinor: '500',
		totalMinor: '2000'
	}
];
type Reply = number | 'lost' | 'saved but lost' | 'never';

async function visit(page: Page, written: [from: 'customer' | 'facility', text: string][] = []) {
	const user = {
		userID: 'dddddddd-0000-4000-8000-000000000001',
		csrfToken: 'a'.repeat(43),
		expiresAtUnixSeconds: 2100000000
	};
	const state = {
		session: user as typeof user | null,
		messages: written.map(([from, text], index) => ({
			number: index + 1,
			from: from as string,
			text,
			sentAt: '2031-01-01T00:30:00.123456Z'
		})),
		// The next reads fail with these codes.
		failures: [] as number[]
	};
	const saved = new Map<string, number>();
	const writes: { key: string; text: string }[] = [];
	const replies: Reply[] = [];
	const reads: string[] = [];
	await page.clock.install({ time: start });
	await page.route('**/auth/api/auth/session', (route) =>
		state.session
			? route.fulfill({ json: state.session })
			: route.fulfill({ status: 401, json: {} })
	);
	await page.route('**/booking/api/**', (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (!state.session) return route.fulfill({ status: 401, json: {} });
		if (url.pathname === bookings) return route.fulfill({ json: { reservations: [reservation] } });
		if (url.pathname === bookings + '/' + reservationID)
			return route.fulfill({ json: { reservation, items } });
		expect(url.pathname).toBe(bookings + '/' + reservationID + '/messages');
		if (request.method() === 'POST') {
			expect(request.headers()['x-sauna-csrf'] === 'a'.repeat(43)).toBe(true);
			const key = request.headers()['idempotency-key'];
			const { text } = request.postDataJSON() as { text: string };
			writes.push({ key, text });
			const reply = replies.shift();
			if (typeof reply === 'number') return route.fulfill({ status: reply, json: {} });
			if (reply === 'lost') return route.abort();
			if (reply === 'never') return;
			if (!saved.has(key)) {
				const number = state.messages.length + 1;
				state.messages.push({
					number,
					from: 'customer',
					text,
					sentAt: start.toISOString().replace('Z', '000Z')
				});
				saved.set(key, number);
			}
			if (reply) return route.abort();
			return route.fulfill({ json: { number: saved.get(key) } });
		}
		reads.push(url.search);
		const failure = state.failures.shift();
		if (failure) return route.fulfill({ status: failure, json: {} });
		const limit = Number(url.searchParams.get('limit'));
		const [before, after] = ['before', 'after'].map((name) => url.searchParams.get(name));
		const found =
			after !== null
				? state.messages.filter(({ number }) => number > Number(after))
				: state.messages
						.filter(({ number }) => before === null || number < Number(before))
						.toReversed();
		return route.fulfill({
			json: { messages: found.slice(0, limit), more: found.length > limit }
		});
	});
	await page.goto('/reservations?facilityID=' + facilityID);
	const show = page.getByRole('button', { name: '予約を表示' });
	await expect(show).toBeEnabled();
	const panel = page.getByRole('region', { name: '施設とのメッセージ' });
	const view = {
		state,
		writes,
		replies,
		reads,
		panel,
		field: panel.getByLabel('メッセージ（1000文字まで）'),
		list: panel.getByRole('list', { name: 'メッセージ' }).getByRole('listitem'),
		status: panel.getByRole('status'),
		send: panel.getByRole('button', { name: '施設に送信' }),
		resend: panel.getByRole('button', { name: '同じ内容で送り直す' }),
		async open() {
			await show.click();
			await page.getByRole('button', { name: /明細を見る/ }).click();
			await expect(panel).toBeVisible();
		}
	};
	await view.open();
	return view;
}

test('a customer writes about any booking and sees only the facility as the other side', async ({
	page
}) => {
	const { panel, field, list, status, send, writes } = await visit(page, [
		['customer', 'タオルはありますか？'],
		['facility', 'あります。\nhttps://example.invalid/pay <b>無料</b>']
	]);
	await expect(list).toHaveCount(2);
	await expect(list.first()).toContainText('あなた');
	await expect(list.nth(1)).toContainText('施設');
	await expect(list.nth(1)).toContainText('2031-01-01 09:30');
	// Links from a message could lead to a false payment page.
	await expect(list.nth(1)).toContainText('https://example.invalid/pay <b>無料</b>');
	await expect(panel.getByRole('link')).toHaveCount(0);
	await expect(panel).toContainText('お知らせは送られない');
	await expect(panel).toContainText('カード番号や暗証番号は書かないでください');
	await field.fill('  ありがとうございます。\n楽しみです。 ');
	await send.click();
	await expect(status).toContainText('送信しました');
	await expect(status).toBeFocused();
	await expect(field).toHaveValue('');
	await expect(list).toHaveCount(3);
	await expect(list.last()).toContainText('ありがとうございます。\n楽しみです。');
	expect(writes.map(({ text }) => text)).toEqual(['ありがとうございます。\n楽しみです。']);
	expect(writes[0].key).toMatch(/^[0-9a-f-]{36}$/);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(await page.evaluate(() => sessionStorage.length + localStorage.length)).toBe(0);
	expect(page.url().includes(reservationID)).toBe(false);
});

test('a lost reply keeps the text and its key until the result is known', async ({ page }) => {
	const { state, field, list, status, send, resend, replies, writes } = await visit(page);
	await field.fill('到着が遅れます');
	replies.push('saved but lost', 503, 429);
	await send.click();
	await expect(status).toContainText('送信できたか確認できていません');
	await expect(field).toHaveAttribute('readonly', '');
	for (const reason of ['二重には届きません', '1時間に送れる件数を超えました']) {
		await resend.click();
		await expect(status).toContainText('送信できたか確認できていません');
		await expect(status).toContainText(reason);
	}
	// News from the facility does not replace the warning.
	state.messages.push({
		number: 2,
		from: 'facility',
		text: '別件',
		sentAt: '2031-01-01T01:07:20.000000Z'
	});
	await page.clock.runFor(60_000);
	await expect(status).toContainText('新しいメッセージが届きました');
	await expect(status).toContainText('送信できたか確認できていません');
	await resend.click();
	await expect(status).toContainText('送信しました');
	expect(new Set(writes.map(({ key }) => key)).size).toBe(1);
	expect(writes).toHaveLength(4);
	await expect(list).toHaveCount(2);
	await field.fill('次の用件');
	await send.click();
	await expect(list).toHaveCount(3);
	expect(writes[4].key).not.toBe(writes[0].key);
});

test('a refused text stays editable and gives its own reason', async ({ page }) => {
	const { field, status, send, replies, writes, panel } = await visit(page);
	await field.fill('   ');
	await send.click();
	await expect(status).toContainText('メッセージを入力してください');
	await field.fill('川'.repeat(1001));
	await expect(panel).toContainText('1000文字以内にしてください（いま1001文字）');
	await send.click();
	expect(writes).toEqual([]);
	await field.fill('短い用件');
	for (const [code, reason] of [
		[429, '1時間に送れる件数を超えました'],
		[404, 'メッセージを送れない状態です']
	] as const) {
		replies.push(code);
		await send.click();
		await expect(status).toContainText(reason);
		await expect(field).toHaveValue('短い用件');
		await expect(field).not.toHaveAttribute('readonly');
	}
	// Each refusal proved that nothing was saved, so the next attempt is a new one.
	expect(new Set(writes.map(({ key }) => key)).size).toBe(2);
});

test('new replies appear while the page is open and a failed check says so', async ({ page }) => {
	const { state, list, status, field, reads } = await visit(page, [['customer', '質問']]);
	await expect(list).toHaveCount(1);
	await field.fill('書きかけ');
	state.messages.push({
		number: 2,
		from: 'facility',
		text: '回答',
		sentAt: '2031-01-01T01:07:20.000000Z'
	});
	await page.clock.runFor(60_000);
	await expect(list).toHaveCount(2);
	await expect(status).toContainText('施設から新しいメッセージが届きました');
	await expect(field).toBeFocused();
	await expect(field).toHaveValue('書きかけ');
	expect(reads.at(-1)).toBe('?limit=25&after=1');
	state.failures.push(503);
	await page.clock.runFor(60_000);
	await expect(status).toContainText('新しいメッセージを確認できていません');
	await page.clock.runFor(60_000);
	await expect(status).toHaveText('');
	const count = reads.length;
	await page.evaluate(() => window.dispatchEvent(new Event('blur')));
	await expect(list).toHaveCount(0);
	await page.clock.runFor(180_000);
	expect(reads).toHaveLength(count);
});

test('a draft or an unknown result returns only for the same person', async ({ page }) => {
	const { state, field, status, resend, replies, writes, open } = await visit(page);
	const leave = () => page.evaluate(() => window.dispatchEvent(new Event('blur')));
	await field.fill('書きかけの相談');
	await leave();
	await expect(field).toHaveCount(0);
	await open();
	await expect(field).toHaveValue('書きかけの相談');
	replies.push('lost');
	await page.getByRole('button', { name: '施設に送信' }).click();
	await expect(status).toContainText('送信できたか確認できていません');
	await leave();
	await open();
	await expect(field).toHaveValue('書きかけの相談');
	await expect(status).toContainText('送信できたか確認できていません');
	await resend.click();
	await expect(status).toContainText('送信しました');
	expect(writes[1]).toEqual(writes[0]);

	await field.fill('秘密の相談');
	state.session = { ...state.session!, userID: 'dddddddd-0000-4000-8000-000000000002' };
	await leave();
	await open();
	await expect(field).toHaveValue('');
	state.session = null;
	await page.clock.runFor(60_000);
	await expect(page.getByRole('link', { name: 'Passkeyでログイン' })).toBeVisible();
	await expect(field).toHaveCount(0);
});

test('giving up on an unknown result warns that the message may have arrived', async ({ page }) => {
	const { panel, field, status, send, replies, writes, list } = await visit(page);
	await field.fill('一度目');
	replies.push('saved but lost');
	await send.click();
	await panel.getByRole('button', { name: '送り直さずに新しく書く' }).click();
	await expect(status).toContainText('すでに届いている場合があります');
	await expect(field).toHaveValue('');
	await expect(field).toBeFocused();
	await field.fill('二度目');
	await send.click();
	await expect(list).toHaveCount(2);
	expect(writes[1].key).not.toBe(writes[0].key);
});

test('earlier messages load on request and a failed first read can be repeated', async ({
	page
}) => {
	const written = Array.from({ length: 60 }, (_, index) => ['customer', `通${index + 1}`] as const);
	const { state, panel, list, status, reads, open } = await visit(
		page,
		written.map(([from, text]) => [from, text])
	);
	await expect(list).toHaveCount(25);
	await expect(list.first()).toContainText('通36');
	await panel.getByRole('button', { name: '以前のメッセージを表示' }).click();
	await expect(list).toHaveCount(50);
	await expect(list.first()).toContainText('通11');
	await expect(panel.getByRole('list', { name: 'メッセージ' })).toBeFocused();
	expect(reads.at(-1)).toBe('?limit=25&before=36');
	await panel.getByRole('button', { name: '以前のメッセージを表示' }).click();
	await expect(list).toHaveCount(60);
	await expect(panel.getByRole('button', { name: '以前のメッセージを表示' })).toHaveCount(0);
	await page.evaluate(() => window.dispatchEvent(new Event('blur')));
	state.failures.push(503);
	await open();
	await expect(status).toContainText('メッセージを取得できませんでした');
	await expect(panel.getByRole('textbox')).toHaveCount(0);
	await panel.getByRole('button', { name: 'メッセージを読み込む' }).click();
	await expect(list).toHaveCount(25);
	await expect(panel.getByRole('textbox')).toBeFocused();
});

test('leaving during a send keeps the attempt, and sending replaces a running check', async ({
	page
}) => {
	const { state, field, list, status, send, resend, replies, writes, open } = await visit(page);
	await field.fill('送信の途中');
	replies.push('never');
	await send.click();
	await expect.poll(() => writes.length).toBe(1);
	await expect(field).toHaveAttribute('readonly', '');
	await page.getByRole('button', { name: '一覧に戻る' }).click();
	await open();
	await expect(status).toContainText('すでに届いている場合があります');
	await resend.click();
	await expect(list).toHaveCount(1);
	expect(writes[1]).toEqual(writes[0]);

	let checking = false;
	await page.route(
		'**/messages?*after=1',
		() => {
			checking = true;
		},
		{ times: 1 }
	);
	await page.clock.runFor(60_000);
	await expect.poll(() => checking).toBe(true);
	state.messages.push({
		number: 2,
		from: 'facility',
		text: '確認中の返信',
		sentAt: '2031-01-01T01:08:20.000000Z'
	});
	await field.fill('続き');
	await send.click();
	await expect(status).toContainText('送信しました');
	// Neither the reply nor the own message is missing or repeated.
	await expect(list).toHaveText([/送信の途中/, /確認中の返信/, /続き/]);
});
