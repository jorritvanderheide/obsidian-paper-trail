// What a ```paper-trail``` block asks for, from the lines inside it.
//
// One option, `collection:`, naming a Zotero collection by its path, like
// `collection: Thesis / Chapter 3`. That block then shows only that collection,
// whatever the pane's filter is. An empty block is the whole queue, as before.
//
// By name rather than by Zotero's key, because a person writes and reads it.
// The cost is that renaming the collection in Zotero leaves the block asking
// for one that isn't there, which the block says.
//
// Pure: the caller hands over the block's text and what Zotero has.
import { collectionChoices, type ShownChoice } from './collection-filter';
import type { Contents, LibraryChoice } from './sources';

/** What a block's lines ask for: a collection by name, or nothing. */
export type BlockOptions = { collection: string | null } | { problem: string };

/** The example every message about the block gives. */
const EXAMPLE = 'collection: Thesis / Chapter 3';

/** Read a block's lines. Blank lines are fine; anything else has to be an option it knows. */
export function blockOptions(source: string): BlockOptions {
	let collection: string | null = null;
	for (const raw of source.split(/\r?\n/)) {
		const line = raw.trim();
		if (line === '') continue;
		const match = /^([^:]+):(.*)$/.exec(line);
		const name = match?.[1]?.trim().toLowerCase();
		const value = match?.[2]?.trim() ?? '';
		if (name !== 'collection' || value === '') {
			return {
				problem: `This queue block has a line Paper Trail doesn't understand: "${line}". A block can name one collection, like ${EXAMPLE}, or be empty for the whole queue.`,
			};
		}
		collection = value;
	}
	return { collection };
}

/** A path, compared the way people write it: any case, any spaces around the slashes. */
function normal(path: string): string {
	return path
		.split('/')
		.map((part) => part.trim().toLowerCase())
		.join('/');
}

/** The path without the library's name in front. */
function inLibrary(label: string): string {
	return label.slice(label.indexOf(' / ') + 3);
}

/**
 * The collection a block names, from the collections the queue's libraries
 * have. Its path can start with the library's name, like `My library / Thesis`,
 * or leave it out when only one library has a collection by that path.
 *
 * `read` says whether every library's collection list has been read, so a name
 * not found yet is "not known yet" rather than "not there". Null is that wait.
 */
export function findCollection(name: string, choices: ShownChoice[], read: boolean): ShownChoice | { problem: string } | null {
	const wanted = normal(name);
	const full = choices.filter((choice) => normal(choice.label) === wanted);
	const matches = full.length > 0 ? full : choices.filter((choice) => normal(inLibrary(choice.label)) === wanted);
	if (matches.length === 1) return matches[0] ?? null;
	// Two collections with one path in one library, which Zotero allows: no
	// spelling in the block can tell them apart.
	if (new Set(matches.map((choice) => normal(choice.label))).size < matches.length) {
		return {
			problem: `Zotero has more than one collection called "${name}" in the same place. Rename one of them in Zotero, so the block can tell them apart.`,
		};
	}
	if (matches.length > 1) {
		return {
			problem: `More than one library has a collection called "${name}". Put the library's name in front, like ${matches[0]?.label ?? EXAMPLE}.`,
		};
	}
	if (!read) return null;
	return {
		problem: `Zotero has no collection called "${name}" in the libraries under Papers from. Check that the name in this block matches Zotero, with a slash between a collection and the one inside it.`,
	};
}

/**
 * What a block that names a collection shows: the collection, why it can't,
 * or null to wait, until Zotero has sent both the collection lists and the
 * papers of the sources' libraries. `groups` are those libraries, `held`
 * what has been read of them, as `contents` gives it.
 */
export function blockCollection(
	name: string,
	libraries: LibraryChoice[],
	held: Contents[],
	groups: (number | null)[],
): ShownChoice | { problem: string } | null {
	const read = groups.every((group) => held.find((library) => library.group === group)?.collectionsRead === true);
	const found = findCollection(name, collectionChoices(libraries.filter((library) => groups.includes(library.group))), read);
	if (found === null || 'problem' in found) return found;
	// Its papers are picked out of the library's items, so an empty queue
	// before those are read would be a wrong answer, not a short one.
	return held.some((library) => library.group === found.shown.group) ? found : null;
}
