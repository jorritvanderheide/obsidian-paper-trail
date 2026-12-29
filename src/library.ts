// What Zotero holds, kept for as long as a session runs.
//
// The queue needs whole libraries to work out what has no note yet, and a
// library is ten requests for a thousand items. Cheap on localhost, but not
// once per redraw: the queue redraws whenever any note in the vault changes,
// which during a sync is once per file.
//
// So each library is read once and then kept current by asking Zotero only
// what has changed, which is one request that almost always answers with
// nothing. That is what makes it cheap enough to ask every time you come back
// to Obsidian, which is the moment you have just clipped something in the
// browser and want to see it in the queue without asking.
//
// Whole libraries, never one collection. Which papers a source brings in is
// worked out in `core/sources.ts` from what each item says it is filed in, so
// a change of sources needs nothing read again.
//
// Nothing here is written to disk. This caches Zotero's state, never the
// vault's, and the worst a stale copy costs is a paper missing from the queue
// until the next look.
import { allCollections, allGroups, changedSince, libraryState, REFUSED } from './source';
import { shownCollection } from './filter';
import type { ApiCollection } from './core/collections';
import { MY_LIBRARY, type ApiGroup, type Contents, type LibraryChoice, type Source } from './core/sources';
import type { ApiItem } from './core/zotero';

/** One library, as far as it has been read. */
interface Held {
	items: ApiItem[];
	version: number;
	read: boolean;
	collections: ApiCollection[];
	/** The library version the collection list was read at, or null before it was. */
	collectionsAt: number | null;
	/** Whether the collection list has been read at all this session. */
	collectionsRead: boolean;
}

/** Your own library under null, and each group under its id. */
const held = new Map<number | null, Held>();

/** The groups Zotero says you are in, or null before anything has asked. */
let known: ApiGroup[] | null = null;

/** Whether the last look got an answer, or null before the first. */
let reached: boolean | null = null;

/** The look under way, so a second asker waits on it rather than asking again. */
let pending: { asked: string; answer: Promise<boolean> } | null = null;

/**
 * Everything that draws the library and wants to know when it changes.
 *
 * The sidebar and a block in a note both draw from what is held here, so all
 * of them redraw, not only the one that asked. Otherwise, remove a paper in
 * Zotero with both on screen and the sidebar drops it while the block goes on
 * offering it.
 */
const listeners = new Set<() => void>();

/** Be told when the library changes. Returns the way to stop being told. */
export function onLibraryChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** What was last fetched of one library. Empty until something has asked. */
export function library(group: number | null = null): ApiItem[] {
	return held.get(group)?.items ?? [];
}

/** Every library that has been read, as `place` wants them. */
export function contents(): Contents[] {
	return [...held].flatMap(([group, entry]) =>
		entry.read ? [{ group, items: entry.items, collections: entry.collections, collectionsRead: entry.collectionsRead }] : [],
	);
}

/** Every collection in a library, for the source picker. Empty until something has asked. */
export function collections(group: number | null = null): ApiCollection[] {
	return held.get(group)?.collections ?? [];
}

/** The libraries known so far, your own and every group you are in, for naming a source. */
export function libraryChoices(): LibraryChoice[] {
	return [
		{ group: null, name: MY_LIBRARY, collections: collections(null) },
		...(known ?? []).map((group) => ({
			group: group.id,
			name: group.data?.name?.trim() || `Group ${group.id}`,
			collections: collections(group.id),
		})),
	];
}

/** The groups you are in, or null before anything has asked. */
export function groups(): ApiGroup[] | null {
	return known;
}

/** Ask Zotero which groups you are in, for a settings tab that has just opened. */
export async function refreshGroups(): Promise<ApiGroup[]> {
	try {
		known = await allGroups();
	} catch {
		// `source` has already recorded why, and the settings tab says so.
	}
	return known ?? [];
}

/**
 * Whether Zotero has been asked and has answered this session, with a library
 * or with a failure. Before that nothing is known: a queue drawn then would
 * say there are no papers, a moment before it drew them.
 */
export function heard(): boolean {
	return reached !== null;
}

/** Forget everything, so the next look reads every library afresh. */
export function forgetLibrary(): void {
	held.clear();
	known = null;
	reached = null;
}

/**
 * Read a library's collection list again, for a settings tab that has just
 * opened. Held at no version, so the next look reads it again too.
 */
export async function refreshCollections(group: number | null = null): Promise<void> {
	try {
		const entry = entryOf(group);
		entry.collections = await allCollections(group);
		entry.collectionsAt = null;
		entry.collectionsRead = true;
	} catch {
		// `source` has already recorded why, and the settings tab says so.
	}
}

function entryOf(group: number | null): Held {
	let entry = held.get(group);
	if (!entry) {
		entry = { items: [], version: 0, read: false, collections: [], collectionsAt: null, collectionsRead: false };
		held.set(group, entry);
	}
	return entry;
}

/**
 * Bring every library the sources read from up to date, and say whether
 * anything moved.
 *
 * Per library, one request in the usual case and four in the worst. The usual
 * one is what matters, because this is asked every time you come back to
 * Obsidian.
 *
 * Failure leaves the previous answer in place rather than emptying it: Zotero
 * being closed is not evidence that your library is empty, and a queue that
 * collapsed to nothing every time you quit Zotero would be worse than one that
 * is briefly out of date.
 */
export function refreshLibrary(sources: Source[]): Promise<boolean> {
	// Which libraries to read, and in which of them a collection is named, since
	// only those need the collection list.
	const wanted = new Map<number | null, boolean>();
	for (const source of sources) wanted.set(source.group, (wanted.get(source.group) ?? false) || source.collection !== '');
	// The collection the queue is narrowed to needs its library's collection
	// list as well, for the collections inside it.
	const shown = shownCollection();
	if (shown !== null && wanted.has(shown.group)) wanted.set(shown.group, true);

	const asked = JSON.stringify([...wanted]);
	if (pending?.asked === asked) return pending.answer;

	const was = reached;
	const answer = (reached === null ? firstLook(wanted) : lookAll(wanted))
		.then(
			(moved) => {
				reached = true;
				return moved;
			},
			// `source` has already recorded why, and the queue says so. What was
			// held stays held.
			() => {
				reached = false;
				return false;
			},
		)
		.then((moved) => {
			// Told when something moved, and also when Zotero came or went, because
			// that changes what the queue has to say. Telling on "moved" alone meant
			// quitting Zotero with the queue open changed nothing on screen: the
			// failure was recorded and never drawn.
			if (moved || reached !== was) {
				for (const listener of listeners) listener();
			}
			return moved;
		})
		.finally(() => {
			pending = null;
		});

	pending = { asked, answer };
	return answer;
}

/** How long the first look of a session keeps asking a Zotero that doesn't answer, and how often. */
const STARTING = 3000;
const AGAIN = 250;

/**
 * The first look of a session, which gives Zotero a few seconds to turn up.
 *
 * Zotero is often started together with Obsidian and takes a second or two
 * longer to answer. Taking the first refusal for an answer drew "Zotero is not
 * answering" over an empty queue at every start, until something asked again.
 * So a look that fails is repeated for a while, and only then is Zotero not
 * there. Counted in time and not in tries, so that a Zotero that hangs, where
 * each try takes seconds, is not waited for ten times over.
 *
 * A Zotero that says no is there and has answered, so it is not asked again.
 */
async function firstLook(wanted: Map<number | null, boolean>): Promise<boolean> {
	const started = Date.now();
	for (;;) {
		try {
			return await lookAll(wanted);
		} catch (error) {
			const refused = error instanceof Error && error.message === REFUSED;
			if (refused || Date.now() - started >= STARTING) throw error;
			await new Promise((again) => window.setTimeout(again, AGAIN));
		}
	}
}

/**
 * Every library asked for, each on its own.
 *
 * A group you have left is not read at all: it would answer with an error, and
 * `sourceProblem` says so from the list of groups instead. The list is asked
 * for once a session, and again from the settings tab. One library failing
 * leaves the others to be read; only all of them failing is a Zotero that is
 * not there, and that throws.
 */
async function lookAll(wanted: Map<number | null, boolean>): Promise<boolean> {
	if (known === null && [...wanted.keys()].some((group) => group !== null)) known = await allGroups();

	const readable = [...wanted].filter(([group]) => group === null || (known ?? []).some((entry) => entry.id === group));
	if (readable.length === 0) return false;

	const results = await Promise.allSettled(readable.map(([group, scoped]) => look(group, scoped)));
	const answered = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
	if (answered.length === 0) throw (results[0] as PromiseRejectedResult).reason;
	return answered.some(Boolean);
}

/**
 * One library. Throws when Zotero cannot be reached.
 *
 * It opens by asking Zotero what state the library is in rather than what has
 * changed. That answer is two numbers out of the headers of a one-item
 * response, and when both agree with what is held there is nothing to fetch.
 *
 * Both numbers, not just the version. The version catches everything Zotero
 * admits to; the count catches the one thing it might not, which is an item
 * that has gone. Between them this is correct whether or not a deletion moves
 * the library version, which is not a thing to leave resting on a guess.
 */
async function look(group: number | null, scoped: boolean): Promise<boolean> {
	const entry = entryOf(group);
	const state = await libraryState(group);
	let moved = false;

	// The collection list, only where a source names a collection, and again
	// whenever the library has moved: a collection made, renamed or deleted
	// moves the version as an item does. A change to it counts as movement,
	// because it can change which papers a source brings in.
	if (scoped && entry.collectionsAt !== state.version) {
		const before = JSON.stringify(entry.collections);
		entry.collections = await allCollections(group);
		entry.collectionsAt = state.version;
		entry.collectionsRead = true;
		moved = JSON.stringify(entry.collections) !== before;
	}

	if (entry.read && state.version === entry.version && state.total === entry.items.length) return moved;

	// `since: 0` means everything, so a first read and an update are the same
	// call and there is no separate path to get wrong.
	const changes = await changedSince(entry.read ? entry.version : 0, group);
	const before = entry.items.length;

	merge(entry, changes.items);
	entry.version = changes.version;
	entry.read = true;

	// Zotero cannot say what was deleted: the local API has no `/deleted`
	// endpoint, and an item that is gone simply stops being mentioned. So a
	// count that still disagrees once the changes are in means something
	// went, and reading again is the only way to find out which.
	//
	// The count is from before the delta was fetched, so an item added in
	// between reads as a disagreement and buys one wasted re-read. It
	// settles on the next look, which is the right way round: a library
	// briefly re-read costs a moment, and a library quietly holding a paper
	// that no longer exists offers it to you in the queue.
	if (state.total !== entry.items.length) {
		entry.items = (await changedSince(0, group)).items;
	}

	return moved || changes.items.length > 0 || entry.items.length !== before;
}

/** Replace what changed, keep the rest, and do not reorder for the sake of it. */
function merge(entry: Held, changed: ApiItem[]): void {
	if (changed.length === 0) return;

	const byKey = new Map(entry.items.map((item) => [item.key, item]));
	for (const item of changed) byKey.set(item.key, item);
	entry.items = [...byKey.values()];
}
