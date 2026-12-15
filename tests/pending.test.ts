import { describe, expect, it } from 'vitest';
import { pendingOf, pickable } from '../src/core/pending';
import type { ApiItem } from '../src/core/zotero';

const item = (key: string, over: Partial<ApiItem['data']> = {}): ApiItem => ({
	key,
	data: {
		itemType: 'journalArticle',
		title: `Paper ${key}`,
		dateAdded: '2026-01-01T00:00:00Z',
		...over,
	},
});

/** Papers as the sources place them: from your own library, with no triage. */
const pending = (items: ApiItem[], known: string[]) =>
	pendingOf(
		items.map((entry) => ({ item: entry, ref: entry.key, triage: false, source: 0, copies: [] })),
		known,
	);

describe('pendingOf', () => {
	it('offers a paper the vault has no note for', () => {
		expect(pending([item('AAAA1111')], []).map((row) => row.key)).toEqual(['AAAA1111']);
	});

	it('leaves out a paper the vault already has, which is the whole subtraction', () => {
		expect(pending([item('AAAA1111'), item('BBBB2222')], ['AAAA1111']).map((row) => row.key)).toEqual(['BBBB2222']);
	});

	it('writes nothing and needs nothing written: a note is not required to appear', () => {
		// The point of the virtual queue. Four hundred imported records are four
		// hundred rows and zero files.
		expect(pending(Array.from({ length: 400 }, (_, n) => item(`K${n}`)), [])).toHaveLength(400);
	});

	it('drains oldest first, like every other stage', () => {
		const items = [
			item('NEW', { dateAdded: '2026-09-01T00:00:00Z' }),
			item('OLD', { dateAdded: '2025-01-01T00:00:00Z' }),
			item('MID', { dateAdded: '2026-03-01T00:00:00Z' }),
		];
		expect(pending(items, []).map((row) => row.key)).toEqual(['OLD', 'MID', 'NEW']);
	});

	it('carries what the cheap depth of triage shows, so opening one costs no request', () => {
		const items = [
			item('AAAA1111', {
				shortTitle: 'Mending quiet archives',
				title: 'Mending quiet archive practices: a care perspective',
				abstractNote: '  What home means for energy use.  ',
				publicationTitle: 'Buildings and Cities',
				date: '2026-08-11',
			}),
		];
		expect(pending(items, [])[0]).toMatchObject({
			title: 'Mending quiet archives',
			abstract: 'What home means for energy use.',
			venue: 'Buildings and Cities',
			year: 2026,
		});
	});

	it('falls back to the key when an item has no title at all', () => {
		expect(pending([item('AAAA1111', { title: undefined })], [])[0]?.title).toBe('AAAA1111');
	});

	it('reads a missing abstract as nothing rather than as an empty string', () => {
		expect(pending([item('AAAA1111', { abstractNote: '   ' })], [])[0]?.abstract).toBeNull();
	});

	it('knows a paper by what its note will store, and says where it arrives', () => {
		const placed = [{ item: item('AAAA1111'), ref: 'AAAA1111g5', triage: true, source: 0, copies: [] }];
		expect(pendingOf(placed, [])[0]).toMatchObject({ key: 'AAAA1111g5', triage: true });
		expect(pendingOf(placed, ['AAAA1111g5'])).toEqual([]);
	});

	it('counts a note for another copy of the paper as a note for it', () => {
		// The paper is in your library and the lab's, and you wrote your note on
		// your own copy before the lab's list was added.
		const placed = [{ item: item('LABCOPY0'), ref: 'LABCOPY0g5', triage: true, source: 0, copies: ['MINE0000'] }];
		expect(pendingOf(placed, ['MINE0000'])).toEqual([]);
	});

	it('is empty when Zotero has nothing, rather than throwing', () => {
		expect(pending([], [])).toEqual([]);
	});
});

describe('pickable', () => {
	const placed = (entry: ApiItem, over: { ref?: string; triage?: boolean; copies?: string[] } = {}) => ({
		item: entry,
		ref: over.ref ?? entry.key,
		triage: over.triage ?? false,
		source: 0,
		copies: over.copies ?? [],
	});

	it('lists every paper, with the note it already has or none', () => {
		const papers = pickable([placed(item('AAAA1111')), placed(item('BBBB2222'))], new Map([['AAAA1111', 'Literature/a.md']]));
		expect(papers.map((paper) => [paper.key, paper.note])).toEqual([
			['AAAA1111', 'Literature/a.md'],
			['BBBB2222', null],
		]);
	});

	it('puts the paper added last first, since that is usually the one you look for', () => {
		const items = [item('OLD', { dateAdded: '2025-01-01T00:00:00Z' }), item('NEW', { dateAdded: '2026-09-01T00:00:00Z' })];
		expect(pickable(items.map((entry) => placed(entry)), new Map()).map((paper) => paper.key)).toEqual(['NEW', 'OLD']);
	});

	it('finds the note written on another copy of the paper', () => {
		const papers = pickable(
			[placed(item('LABCOPY0'), { ref: 'LABCOPY0g5', copies: ['MINE0000'] })],
			new Map([['MINE0000', 'Literature/mine.md']]),
		);
		expect(papers[0]?.note).toBe('Literature/mine.md');
	});

	it('carries what the list shows and where the paper arrives', () => {
		const entry = item('AAAA1111', {
			date: '2024',
			creators: [
				{ creatorType: 'author', firstName: 'Ada', lastName: 'van der Lind' },
				{ creatorType: 'editor', firstName: 'Ed', lastName: 'Itor' },
			],
		});
		expect(pickable([placed(entry, { triage: true })], new Map())[0]).toMatchObject({
			title: 'Paper AAAA1111',
			authors: ['Ada van der Lind'],
			year: 2024,
			triage: true,
		});
	});

	it('is empty when Zotero has nothing', () => {
		expect(pickable([], new Map())).toEqual([]);
	});
});
