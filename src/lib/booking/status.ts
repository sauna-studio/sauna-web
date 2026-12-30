import type { Summary } from './client.js';

type State = Pick<
	Summary,
	| 'status'
	| 'paymentStatus'
	| 'refundStatus'
	| 'refundHandling'
	| 'needsReview'
	| 'expiresAt'
	| 'cancelledBy'
>;

const waitForResult =
	'決済の結果を確認しています。もう一度支払わず、時間をおいて再検索してください。';

export function isOverdue(item: State, now: number) {
	return item.status === 'pending_payment' && now >= Date.parse(item.expiresAt);
}

export function statusLabel(item: State, now: number) {
	switch (item.status) {
		case 'pending_payment':
			if (item.paymentStatus === 'checkout_started')
				// Payment may have arrived just before the deadline. Only the API can tell.
				return isOverdue(item, now) ? '確認中' : '決済手続き中';
			return isOverdue(item, now) ? '期限切れ' : '支払い待ち';
		case 'processing':
			return '確認中';
		case 'awaiting_confirmation':
			return '予約確定待ち';
		case 'confirmed':
			return '予約確定';
		case 'expired':
			return '期限切れ';
		case 'cancelled':
			return item.cancelledBy ? '施設都合で取消' : '取消済み';
		case 'under_review':
			return '要確認';
	}
}

/** The facility already looks after a refund that it handles by hand. */
export const asksForContact = ({ needsReview, refundHandling }: State) =>
	needsReview && !refundHandling;

export function refundLabel({ refundStatus, refundHandling, needsReview }: State) {
	// Only the facility states this, so it must not read like a completed refund.
	if (refundHandling)
		return refundHandling === 'facility_refund' ? '施設で返金を手続き' : '施設で確認済み';
	switch (refundStatus) {
		case 'none':
			return null;
		case 'not_required':
			return '返金なし';
		case 'pending':
			// A stopped refund is also reported as pending, together with a review.
			return needsReview ? '返金は未確認' : '返金手続き中';
		case 'succeeded':
			return '返金済み';
		case 'failed':
			return '返金未完了';
	}
}

function refundText({ refundStatus, refundHandling, needsReview }: State) {
	if (refundHandling === 'facility_refund')
		return '施設が返金の手続きを進めました。届くまでに日数がかかることがあります。届いていない場合は、予約IDを添えて施設にご連絡ください。';
	if (refundHandling === 'facility_checked')
		return 'お支払いと返金について、施設での確認が終わりました。ご不明な点は、予約IDを添えて施設にお問い合わせください。';
	switch (refundStatus) {
		case 'none':
			return '';
		case 'not_required':
			return '取消料がかかるため、返金はありません。';
		case 'pending':
			return needsReview ? '返金の完了を確認できていません。' : '返金の手続きをしています。';
		case 'succeeded':
			return '返金しました。';
		case 'failed':
			return '返金は完了していません。';
	}
}

export function explanation(item: State, now: number) {
	const { needsReview } = item;
	switch (item.status) {
		case 'pending_payment':
			if (item.paymentStatus === 'checkout_started')
				return isOverdue(item, now)
					? waitForResult
					: '決済の手続きを始めています。予約は未確定です。支払いが済んでいる場合は、もう一度支払わず、時間をおいて再検索してください。';
			if (isOverdue(item, now))
				return '仮押さえの期限を過ぎました。在庫への反映には時間がかかる場合があります。';
			return needsReview
				? '予約の記録に確認が必要な点があります。予約は未確定です。'
				: '予約は未確定です。';
		case 'processing':
			if (item.refundStatus !== 'none')
				return '期限後に入金があったため、予約は確定していません。' + refundText(item);
			return needsReview ? '決済の結果を確認できていません。予約は未確定です。' : waitForResult;
		case 'awaiting_confirmation':
			return needsReview
				? 'お支払いを確認しましたが、予約を確定できていません。'
				: 'お支払いを確認しました。予約の確定を待っています。';
		case 'confirmed':
			// A dispute, a second payment or a missing allocation can follow the
			// confirmation. Do not send the customer to the facility on this alone.
			return needsReview
				? '予約の確定後に、確認が必要な点が見つかりました。ご来店の前に施設にご確認ください。'
				: 'お支払いと予約が確定しています。';
		case 'expired':
			if (item.refundStatus !== 'none')
				return '期限後に入金があったため、予約は確定していません。' + refundText(item);
			return item.paymentStatus === 'expired'
				? '支払いの期限を過ぎたため、予約は確定していません。'
				: '仮押さえの期限を過ぎました。在庫への反映には時間がかかる場合があります。';
		case 'cancelled':
			return (
				(item.cancelledBy
					? '施設の都合により、この予約は取り消されました。お支払いの全額が返金の対象です。'
					: 'この予約は取り消されました。') + refundText(item)
			);
		case 'under_review':
			return '保存された記録だけでは、予約の状況を確認できません。';
	}
}
