import { describe, expect, it } from 'vitest';
import type { Summary } from './client.js';
import { asksForContact, explanation, isOverdue, refundLabel, statusLabel } from './status.js';

const deadline = '2031-01-01T01:15:00Z';
const before = Date.parse(deadline) - 1;
const item = (
	status: Summary['status'],
	paymentStatus: Summary['paymentStatus'],
	refundStatus: Summary['refundStatus'] = 'none',
	needsReview = false,
	cancelledBy?: Summary['cancelledBy']
) => ({ status, paymentStatus, refundStatus, needsReview, expiresAt: deadline, cancelledBy });

describe('reservation status', () => {
	it.each([
		[item('pending_payment', 'not_started'), '支払い待ち', null, '未確定'],
		[item('pending_payment', 'checkout_started'), '決済手続き中', null, '未確定'],
		[item('processing', 'processing'), '確認中', null, 'もう一度支払わず'],
		[item('processing', 'paid', 'pending'), '確認中', '返金手続き中', '返金の手続き'],
		[item('processing', 'paid', 'failed', true), '確認中', '返金未完了', '返金は完了していません'],
		[item('awaiting_confirmation', 'paid'), '予約確定待ち', null, '確定を待っています'],
		[item('confirmed', 'paid'), '予約確定', null, '予約が確定しています'],
		[item('expired', 'not_started'), '期限切れ', null, '仮押さえの期限'],
		[item('expired', 'expired'), '期限切れ', null, '支払いの期限'],
		[item('expired', 'paid', 'succeeded'), '期限切れ', '返金済み', '返金しました'],
		[item('cancelled', 'not_started'), '取消済み', null, '取り消されました。'],
		[item('cancelled', 'paid', 'not_required'), '取消済み', '返金なし', '返金はありません'],
		[item('cancelled', 'paid', 'pending'), '取消済み', '返金手続き中', '返金の手続き'],
		[item('cancelled', 'paid', 'succeeded'), '取消済み', '返金済み', '返金しました'],
		[item('cancelled', 'paid', 'failed', true), '取消済み', '返金未完了', '返金は完了していません'],
		[item('under_review', 'unknown', 'none', true), '要確認', null, '確認できません']
	] as const)('separates booking, refund and next step (%#)', (value, status, refund, text) => {
		expect(statusLabel(value, before)).toBe(status);
		expect(refundLabel(value)).toBe(refund);
		expect(explanation(value, before)).toContain(text);
	});

	it.each([
		['pending', false, '返金手続き中', '返金の手続きをしています'],
		['pending', true, '返金は未確認', '返金の完了を確認できていません'],
		['succeeded', false, '返金済み', '返金しました'],
		['failed', true, '返金未完了', '返金は完了していません']
	] as const)('explains a cancellation by the facility (%s, %s)', (refund, review, label, text) => {
		const value = item('cancelled', 'paid', refund, review, 'facility');
		expect(statusLabel(value, before)).toBe('施設都合で取消');
		expect(refundLabel(value)).toBe(label);
		expect(explanation(value, before)).toContain('施設の都合により');
		expect(explanation(value, before)).toContain('全額が返金の対象');
		expect(explanation(value, before)).toContain(text);
		expect(explanation(item('cancelled', 'paid', refund, review), before)).not.toContain(
			'施設の都合'
		);
	});

	it('claims a confirmed booking only without a pending review', () => {
		const claim = /予約が確定しています/;
		for (const value of [
			item('confirmed', 'paid', 'none', true),
			item('pending_payment', 'not_started'),
			item('pending_payment', 'checkout_started'),
			item('processing', 'processing'),
			item('awaiting_confirmation', 'paid'),
			item('awaiting_confirmation', 'paid', 'none', true),
			item('expired', 'paid', 'succeeded'),
			item('cancelled', 'paid', 'succeeded'),
			item('under_review', 'unknown', 'none', true)
		])
			expect(explanation(value, before)).not.toMatch(claim);
		expect(explanation(item('confirmed', 'paid'), before)).toMatch(claim);
	});

	it.each([
		[item('confirmed', 'paid', 'none', true), 'ご来店の前に', '確定しています'],
		[item('awaiting_confirmation', 'paid', 'none', true), '確定できていません', '待っています'],
		[item('processing', 'processing', 'none', true), '確認できていません', '時間をおいて'],
		[item('processing', 'paid', 'pending', true), '確認できていません', '手続きをしています'],
		[item('cancelled', 'paid', 'pending', true), '確認できていません', '手続きをしています']
	] as const)('does not promise progress while staff must review (%#)', (value, text, promise) => {
		expect(explanation(value, before)).toContain(text);
		expect(explanation(value, before)).not.toContain(promise);
		if (value.refundStatus === 'pending') expect(refundLabel(value)).toBe('返金は未確認');
	});

	it('never presents what the facility states as a completed refund', () => {
		for (const refundStatus of ['pending', 'failed'] as const)
			for (const refundHandling of ['facility_refund', 'facility_checked'] as const) {
				const handled = { ...item('cancelled', 'paid', refundStatus, true), refundHandling };
				const text = explanation(handled, before) + refundLabel(handled);
				expect(text).not.toMatch(/返金済み|返金しました|返金は完了/);
				expect(text).toContain('施設に');
				expect(asksForContact(handled)).toBe(false);
				expect(asksForContact({ ...handled, refundHandling: undefined })).toBe(true);
			}
	});

	it('warns against a second payment from the moment checkout starts', () => {
		const started = item('pending_payment', 'checkout_started');
		expect(explanation(started, before)).toContain('もう一度支払わず');
	});

	it('does not call a started checkout expired when only the local deadline has passed', () => {
		const now = Date.parse(deadline);
		const unpaid = item('pending_payment', 'not_started');
		const started = item('pending_payment', 'checkout_started');
		expect([isOverdue(unpaid, before), isOverdue(unpaid, now)]).toEqual([false, true]);
		expect(statusLabel(unpaid, now)).toBe('期限切れ');
		expect(statusLabel(started, now)).toBe('確認中');
		expect(explanation(started, now)).toContain('もう一度支払わず');
		expect(isOverdue(item('confirmed', 'paid'), now)).toBe(false);
	});
});
