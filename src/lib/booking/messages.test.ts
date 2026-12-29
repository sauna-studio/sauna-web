import { describe, expect, it } from 'vitest';
import { matchesRange, messagePageSchema, messageText } from './messages.js';

const page = (...numbers: number[]) => ({ messages: numbers.map((number) => ({ number })) });

describe('messages about a booking', () => {
	it('accepts only pages without gaps in the requested direction', () => {
		expect(matchesRange(page(9, 8, 7), {})).toBe(true);
		expect(matchesRange(page(), {})).toBe(true);
		expect(matchesRange(page(4, 3), { before: 5 })).toBe(true);
		expect(matchesRange(page(6, 7), { after: 5 })).toBe(true);
		expect(matchesRange(page(1), { after: 0 })).toBe(true);
		for (const [numbers, range] of [
			[[7, 8], {}],
			[[9, 7], {}],
			[[3, 2], { before: 5 }],
			[[5, 4], { before: 5 }],
			[[7, 8], { after: 5 }],
			[[7, 6], { after: 5 }],
			[[6, 6], { after: 5 }]
		] as const)
			expect(matchesRange(page(...numbers), range)).toBe(false);
	});

	it('prepares the text like the API and explains what it would refuse', () => {
		expect(messageText('  一行目\r\n二行目\t終わり\n')).toEqual({ text: '一行目\n二行目 終わり' });
		expect(messageText('👨‍👩‍👧')).toEqual({ text: '👨‍👩‍👧' });
		// Counted as code points, not as UTF-16 units.
		expect(messageText('𠮷'.repeat(1000))).toEqual({ text: '𠮷'.repeat(1000) });
		expect(messageText('𠮷'.repeat(1001))).toMatchObject({ count: 1001 });
		for (const text of ['', ' \n ', '\u3000', '\u200b\u200d', '\u2800'])
			expect(messageText(text)).toMatchObject({ problem: 'メッセージを入力してください。' });
		for (const text of ['a\u0000b', 'a\rb', 'a\u202eb', 'a\u2028b', 'a\ud800b'])
			expect(messageText(text)).toMatchObject({ problem: expect.stringContaining('使えない文字') });
	});

	it('rejects replies that would name somebody at the facility', () => {
		const message = {
			number: 1,
			from: 'facility',
			text: 'はい',
			sentAt: '2031-01-01T00:00:00.000001Z'
		};
		expect(messagePageSchema.safeParse({ messages: [message], more: false }).success).toBe(true);
		for (const extra of [{ senderID: 'x' }, { senderName: '佐藤' }])
			expect(
				messagePageSchema.safeParse({ messages: [{ ...message, ...extra }], more: false }).success
			).toBe(false);
	});
});
