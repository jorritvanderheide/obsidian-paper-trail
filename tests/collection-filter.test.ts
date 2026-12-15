import { describe, expect, it } from 'vitest';
import { collectionChoices, isGone, narrowQueue, sameShown, shownKeys, shownLabel } from '../src/core/collection-filter';
import type { ApiCollection } from '../src/core/collections';
import type { Contents, LibraryChoice, Placed } from '../src/core/sources';
import type { NoteState, Row, Settled, Task } from '../src/core/stages';
import type { ApiItem } from '../src/core/zotero';

const paper = (key: string, collections: string[] = []): ApiItem => ({
	key,
	data: { itemType: 'journalArticle', title: `Paper ${key}`, collections },
});

const collection = (key: string, parentCollection: string | false = false): ApiCollection => ({
	key,
	data: { name: key, parentCollection },
});

/** A thesis collection with a chapter under it, and a side project beside it. */
const collections = [collection('THESIS00'), collection('CHAPTER1', 'THESIS00'), collection('SIDEPROJ')];
const mine: Contents = {
	group: null,
	collections,
	items: [paper('AAAAAAAA', ['THESIS00']), paper('BBBBBBBB', ['CHAPTER1']), paper('CCCCCCCC', ['SIDEPROJ']), paper('DDDDDDDD')],
};
const libraries: LibraryChoice[] = [
	{ group: null, name: 'My library', collections },
	{ group: 5, name: 'Lab', collections: [collection('READING0')] },
];

const sorted = (keys: Set<string>) => [...keys].sort();

describe('collectionChoices', () => {
	it('offers every collection in every library, named by its path', () => {
		expect(collectionChoices(libraries).map((choice) => choice.label)).toEqual([
			'My library / SIDEPROJ',
			'My library / THESIS00',
			'My library / THESIS00 / CHAPTER1',
			'Lab / READING0',
		]);
	});

	it('offers nothing for a library with no collections', () => {
		expect(collectionChoices([{ group: null, name: 'My library', collections: [] }])).toEqual([]);
	});
});

describe('shownLabel', () => {
	it('names a collection by its path, or not at all once it is gone', () => {
		expect(shownLabel({ group: null, collection: 'CHAPTER1' }, libraries)).toBe('My library / THESIS00 / CHAPTER1');
		expect(shownLabel({ group: null, collection: 'GONE0000' }, libraries)).toBeNull();
	});
});

describe('sameShown', () => {
	it('tells collections apart by library as well as by key', () => {
		expect(sameShown({ group: null, collection: 'X' }, { group: null, collection: 'X' })).toBe(true);
		expect(sameShown({ group: null, collection: 'X' }, { group: 5, collection: 'X' })).toBe(false);
	});
});

describe('isGone', () => {
	it('is gone only when its library has been read and its collections are known', () => {
		expect(isGone({ group: null, collection: 'GONE0000' }, [mine])).toBe(true);
		expect(isGone({ group: null, collection: 'CHAPTER1' }, [mine])).toBe(false);
		// Not read yet, or read as a whole with no collection list: nothing is known.
		expect(isGone({ group: 5, collection: 'READING0' }, [mine])).toBe(false);
		expect(isGone({ group: null, collection: 'CHAPTER1' }, [{ ...mine, collections: [] }])).toBe(false);
	});

	// The library's last collection deleted: its list comes back empty.
	it('is gone when the list was read and came back empty', () => {
		expect(isGone({ group: null, collection: 'CHAPTER1' }, [{ ...mine, collections: [], collectionsRead: true }])).toBe(true);
		expect(isGone({ group: null, collection: 'CHAPTER1' }, [{ ...mine, collections: [], collectionsRead: false }])).toBe(false);
	});
});

describe('shownKeys', () => {
	it('holds the papers in a collection and the collections inside it', () => {
		expect(sorted(shownKeys({ group: null, collection: 'THESIS00' }, [mine], []))).toEqual(['AAAAAAAA', 'BBBBBBBB']);
		expect(sorted(shownKeys({ group: null, collection: 'CHAPTER1' }, [mine], []))).toEqual(['BBBBBBBB']);
	});

	it('is empty for a library that has not been read', () => {
		expect(shownKeys({ group: 5, collection: 'READING0' }, [mine], [])).toEqual(new Set());
	});

	it('names a group paper by the key its note stores', () => {
		const lab: Contents = { group: 5, collections: [collection('READING0')], items: [paper('LABPAPER', ['READING0'])] };
		expect(sorted(shownKeys({ group: 5, collection: 'READING0' }, [mine, lab], []))).toEqual(['LABPAPERg5']);
	});

	// The same paper in a group's collection and in your library, kept once.
	// A note made for your own copy is still in the group's collection.
	it('counts the other copy of a paper the sources keep once', () => {
		const lab: Contents = { group: 5, collections: [collection('READING0')], items: [paper('LABCOPY0', ['READING0'])] };
		const placed: Placed[] = [{ item: paper('LABCOPY0'), ref: 'LABCOPY0g5', triage: true, source: 0, copies: ['MINE0000'] }];
		expect(sorted(shownKeys({ group: 5, collection: 'READING0' }, [lab], placed))).toEqual(['LABCOPY0g5', 'MINE0000']);
	});
});

describe('narrowQueue', () => {
	const note = (key: string | null): NoteState => ({ key, title: key ?? 'no key' }) as NoteState;
	const pending = (key: string): Row => ({ kind: 'pending', item: { key, title: key, abstract: null, venue: null, year: null, added: '', triage: true } });
	const settled = (key: string | null): Settled => ({ note: note(key) }) as Settled;

	it('keeps only the papers in the collection, in every section', () => {
		const queue = {
			rows: new Map<Task, Row[]>([
				['triage', [pending('IN000000'), pending('OUT00000')]],
				['reading', [{ kind: 'note', note: note('IN000001') }, { kind: 'note', note: note(null) }]],
			]),
			waiting: [settled('IN000002'), settled('OUT00001')],
			done: [settled(null), settled('IN000003')],
			extra: 'kept',
		};
		const narrowed = narrowQueue(queue, new Set(['IN000000', 'IN000001', 'IN000002', 'IN000003']));
		expect(narrowed.rows.get('triage')).toHaveLength(1);
		expect(narrowed.rows.get('reading')).toHaveLength(1);
		expect(narrowed.waiting.map((entry) => entry.note.key)).toEqual(['IN000002']);
		expect(narrowed.done.map((entry) => entry.note.key)).toEqual(['IN000003']);
		expect(narrowed.extra).toBe('kept');
	});
});
