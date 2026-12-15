// Showing one collection: the filter at the top of the queue.
//
// Sources decide what comes into the queue. The filter only narrows what it
// shows, to one Zotero collection and the collections inside it, so you can
// ask what is left for one chapter without changing where papers come from.
// Any collection in a library the queue reads can be picked, whether or not a
// source names it.
//
// Pure: the caller hands over what Zotero said and which papers the sources
// placed.
import { collectionPaths, descendants } from './collections';
import { storedKey } from './zotero';
import { rowKey, type Row, type Settled, type Task } from './stages';
import type { Contents, LibraryChoice, Placed, Source } from './sources';

/** A collection the queue can be narrowed to: its library, and its key in it. */
export type Shown = Pick<Source, 'group' | 'collection'>;

/** A collection the filter offers, and what to call it. */
export interface ShownChoice {
	shown: Shown;
	label: string;
}

/**
 * Every collection in the libraries given, each named by its path from the
 * library down, like "My library / Thesis / Chapter 3".
 */
export function collectionChoices(libraries: LibraryChoice[]): ShownChoice[] {
	return libraries.flatMap(({ group, name, collections }) =>
		collectionPaths(collections).map(({ key, path }) => ({ shown: { group, collection: key }, label: `${name} / ${path}` })),
	);
}

/** What to call the collection the queue is narrowed to, or null when it isn't among those given. */
export function shownLabel(shown: Shown, libraries: LibraryChoice[]): string | null {
	return collectionChoices(libraries).find((choice) => sameShown(choice.shown, shown))?.label ?? null;
}

/** Whether two filters name the same collection. */
export function sameShown(a: Shown, b: Shown): boolean {
	return a.group === b.group && a.collection === b.collection;
}

/**
 * Whether Zotero has said the collection is gone: its library has been read,
 * its collection list has been read, and this one isn't on it. A list not
 * read yet says nothing either way. Without `collectionsRead`, a list with
 * something on it counts as read.
 */
export function isGone(shown: Shown, contents: Contents[]): boolean {
	const library = contents.find((entry) => entry.group === shown.group);
	if (!library) return false;
	const read = library.collectionsRead ?? library.collections.length > 0;
	return read && !library.collections.some((entry) => entry.key === shown.collection);
}

/**
 * The papers in a collection and the collections inside it, by what their
 * note stores under the item key property, or will.
 *
 * A paper the sources keep once for copies in two libraries counts as in the
 * collection when either copy is, the way a note for either copy is its note.
 */
export function shownKeys(shown: Shown, contents: Contents[], placed: Placed[]): Set<string> {
	const library = contents.find((entry) => entry.group === shown.group);
	if (!library) return new Set();

	const scope = new Set([shown.collection, ...descendants(shown.collection, library.collections)]);
	const keys = new Set(
		library.items
			.filter((item) => (item.data.collections ?? []).some((key) => scope.has(key)))
			.map((item) => storedKey({ key: item.key, groupID: shown.group })),
	);
	for (const { ref, copies } of placed) {
		const all = [ref, ...copies];
		if (all.some((key) => keys.has(key))) for (const key of all) keys.add(key);
	}
	return keys;
}

/**
 * The queue with only the papers in `keys`: its rows, what is deferred and
 * what is filed. A note that names no Zotero item is in no collection.
 */
export function narrowQueue<Q extends { rows: Map<Task, Row[]>; waiting: Settled[]; done: Settled[] }>(queue: Q, keys: Set<string>): Q {
	const keep = (key: string | null): boolean => key !== null && keys.has(key);
	return {
		...queue,
		rows: new Map([...queue.rows].map(([task, rows]) => [task, rows.filter((row) => keep(rowKey(row)))])),
		waiting: queue.waiting.filter((entry) => keep(entry.note.key)),
		done: queue.done.filter((entry) => keep(entry.note.key)),
	};
}
