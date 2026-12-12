import { parseDate, parseTime, toCalendarDateTime, today } from '@internationalized/date';
import { z } from 'zod';
import type { components } from '#lib/api/schema.js';

export const kinds = {
	private_sauna: '貸切サウナ',
	shared_sauna: '共用サウナ',
	day_tent: '日帰りテント',
	overnight_tent: '宿泊テント'
} satisfies Record<components['schemas']['ProductKind'], string>;

const zone = 'Asia/Tokyo';
const kind = z.enum(['private_sauna', 'shared_sauna', 'day_tent', 'overnight_tent']);
const date = z.iso.date().refine((s) => !s.startsWith('0000'));
const time = z.iso.time({ precision: -1 });
const facility = z.guid();
const fields = ['facilityID', 'kind', 'date', 'start', 'endDate', 'end', 'people'] as const;
type Field = (typeof fields)[number];

export function readSearch(params: URLSearchParams, defaultFacility?: string) {
	const minDate = today(zone).toString();
	const initialFacility = facility.safeParse(defaultFacility);
	const input = {
		facilityID:
			params.get('facilityID')?.trim().slice(0, 64) ??
			(initialFacility.success ? initialFacility.data : ''),
		kind: params.get('kind') ?? 'private_sauna',
		date: params.get('date') ?? '',
		start: params.get('start') ?? '',
		endDate: params.get('endDate') ?? '',
		end: params.get('end') ?? '',
		people: params.get('people') ?? '1'
	};
	const values = {
		...input,
		kind: kind.safeParse(input.kind).data ?? 'private_sauna',
		date: date.safeParse(input.date).data ?? '',
		start: time.safeParse(input.start).data ?? '',
		endDate: date.safeParse(input.endDate).data ?? '',
		end: time.safeParse(input.end).data ?? '',
		people: /^\d{1,10}$/.test(input.people) ? input.people : ''
	};
	const form = { values, minDate };
	function invalid(field: Field, message: string) {
		return { ...form, issue: { field, message }, query: null };
	}
	if (
		[...params.keys()].some(
			(key) => !fields.some((f) => f === key) || params.getAll(key).length !== 1
		)
	)
		return invalid(
			'facilityID',
			'検索条件の指定が正しくありません。入力内容を確認して再検索してください。'
		);
	const submitted = [...params.keys()].some((key) => key !== 'facilityID');
	if (!submitted && !params.has('facilityID')) return { ...form, issue: null, query: null };
	if (!facility.safeParse(values.facilityID).success || !params.has('facilityID'))
		return invalid('facilityID', '施設の案内に記載された施設IDを入力してください。');
	if (!submitted) return { ...form, issue: null, query: null };
	if (!params.has('kind') || values.kind !== input.kind)
		return invalid('kind', 'ご利用の種類を選択してください。');
	if (!values.date || values.date < minDate)
		return invalid('date', '日本時間の今日以降の日付を指定してください。');
	if (!values.start) return invalid('start', '開始時刻を分単位で指定してください。');
	const overnight = values.kind === 'overnight_tent';
	if (overnight && (!values.endDate || values.endDate <= values.date))
		return invalid('endDate', '宿泊は利用日の翌日以降を出発日に指定してください。');
	if (!values.end) return invalid('end', '終了時刻を分単位で指定してください。');
	if (
		!params.has('people') ||
		!/^[1-9]\d{0,9}$/.test(values.people) ||
		Number(values.people) > 2147483647
	)
		return invalid('people', '人数は1〜2147483647の整数で入力してください。');
	const arrival = parseDate(values.date);
	// The sales day includes the closing boundary at midnight.
	const midnight = !overnight && values.end === '00:00';
	const departure = overnight ? parseDate(values.endDate) : arrival;
	const start = toCalendarDateTime(arrival, parseTime(values.start)).toDate(zone);
	const end = toCalendarDateTime(departure, parseTime(midnight ? '23:59' : values.end)).toDate(
		zone
	);
	if (midnight) end.setUTCMinutes(end.getUTCMinutes() + 1);
	const duration = end.getTime() - start.getTime();
	if (duration <= 0) return invalid('end', '終了時刻は開始時刻より後にしてください。');
	if (duration > 366 * 86400000)
		return invalid('endDate', '利用期間は366日以内で指定してください。');
	return {
		...form,
		issue: null,
		query: {
			facilityID: values.facilityID,
			kind: values.kind,
			people: Number(values.people),
			startsAt: start.toISOString().replace('.000Z', 'Z'),
			endsAt: end.toISOString().replace('.000Z', 'Z')
		}
	};
}
