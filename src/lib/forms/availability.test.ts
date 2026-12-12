import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import { readSearch } from './availability.js';

const facilityID = 'abcdef01-cdef-1234-abcd-abcdef012345';
const day = {
	facilityID,
	kind: 'private_sauna',
	date: '2032-02-29',
	start: '00:00',
	end: '01:00',
	people: '2'
};
const stay = {
	...day,
	kind: 'overnight_tent',
	start: '15:00',
	endDate: '2032-03-01',
	end: '10:00'
};

describe('search form in Japan time', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2031-12-31T15:00:00Z'));
	});
	afterEach(() => {
		vi.useRealTimers();
	});
	test('facility links and local settings prefill the form without searching', () => {
		expect(readSearch(new URLSearchParams(), facilityID)).toMatchObject({
			minDate: '2032-01-01',
			values: { facilityID },
			issue: null,
			query: null
		});
		expect(readSearch(new URLSearchParams({ facilityID }), 'invalid')).toMatchObject({
			values: { facilityID },
			issue: null,
			query: null
		});
		expect(readSearch(new URLSearchParams(), 'invalid').values.facilityID).toBe('');
	});
	test('the Japanese date determines the UTC day and exact minute for day visits', () => {
		expect(readSearch(new URLSearchParams(day)).query).toEqual({
			facilityID,
			kind: day.kind,
			startsAt: '2032-02-28T15:00:00Z',
			endsAt: '2032-02-28T16:00:00Z',
			people: 2
		});
	});
	test('midnight closing belongs to the following calendar day, independent of stale overnight dates', () => {
		const query = readSearch(
			new URLSearchParams({ ...day, start: '23:30', end: '00:00', endDate: '2033-12-31' })
		).query;
		expect(query).toMatchObject({
			startsAt: '2032-02-29T14:30:00Z',
			endsAt: '2032-02-29T15:00:00Z'
		});
	});
	test('an overnight stay uses its actual departure date and honors 366 days inclusively', () => {
		expect(readSearch(new URLSearchParams(stay)).query).toMatchObject({
			startsAt: '2032-02-29T06:00:00Z',
			endsAt: '2032-03-01T01:00:00Z'
		});
		expect(
			readSearch(new URLSearchParams({ ...stay, endDate: '2033-03-01', end: '15:00' })).query
		).not.toBeNull();
		expect(
			readSearch(new URLSearchParams({ ...stay, endDate: '2033-03-01', end: '15:01' })).issue?.field
		).toBe('endDate');
	});
	test.each([
		{ facilityID: '../staff' },
		{ date: '2031-12-31' },
		{ date: '2032-02-30' },
		{ date: '0000-01-01' },
		{ kind: 'draft' },
		{ start: '12:34:00' },
		{ start: '03:00' },
		{ end: '24:00' },
		{ end: '23:60' },
		{ end: '00:10Z' },
		{ people: '1e1' },
		{ people: '0' },
		{ people: '2.5' },
		{ people: '2147483648' },
		{ kind: 'overnight_tent' },
		{ kind: 'overnight_tent', endDate: day.date },
		{ kind: 'overnight_tent', endDate: '2032-02-28' },
		{ published: 'false' }
	])('rejects invalid search %j', (overrides) => {
		const search = new URLSearchParams(day);
		for (const [field, value] of Object.entries(overrides)) search.set(field, value);
		const result = readSearch(search);
		expect(result.query).toBeNull();
		expect(result.issue).not.toBeNull();
	});
	test.each(Object.keys(day))('refuses missing and duplicate %s', (key) => {
		const search = new URLSearchParams(day);
		search.append(key, '');
		expect(readSearch(search).query).toBeNull();
		search.delete(key);
		expect(readSearch(search, facilityID).query).toBeNull();
	});
});

test('the last four-digit Japanese date still ends within a four-digit UTC year', () => {
	const result = readSearch(
		new URLSearchParams({ ...day, date: '9999-12-31', start: '23:59', end: '00:00' })
	);
	expect(result.query?.endsAt).toBe('9999-12-31T15:00:00Z');
});
