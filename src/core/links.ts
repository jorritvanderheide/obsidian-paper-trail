// Following a link to a paper that has no note yet.
//
// A citation is `[[citekey]]`, and a paper gets its note only when you decide
// something about it, so most citations point at a note that isn't there.
// Clicking one made Obsidian create an empty note in its new-note folder. Once
// the real note was written, two files had the same name and every citation to
// that paper was ambiguous. So a link that names a paper with no note is taken
// to Zotero instead, and nothing is created.
//
// Pure: the caller says whether the link resolves and hands over what the
// sources bring in and what the vault has notes for.
import { pendingRef } from './pending';
import { noteName, type ItemRef } from './zotero';
import type { Placed } from './sources';
import type { Contact } from './connection';

/**
 * The paper an unresolved link names by its citation key, when the sources
 * bring it in and the vault has no note for it. Null leaves the link to
 * Obsidian, which is every other case.
 *
 * - **A link that resolves** opens whatever it resolves to, paper or not.
 * - **The key as the note's name, or as Better BibTeX wrote it.** The name
 *   swaps the characters a note's name can't have for dashes (`smith-2017`
 *   for `smith:2017`), and either spelling counts.
 * - **Without regard to case,** because Obsidian resolves links that way: the
 *   note written for `smith2020` later answers `[[Smith2020]]` too.
 * - **A note for the paper under another name** leaves the link alone. The
 *   paper isn't waiting for a note, and saying so would be wrong. `known` is
 *   what paper notes store under the item key property, read only when a key
 *   matched, since it costs a walk through the vault.
 * - **Two papers with the key**, one in each of two libraries, go to the
 *   first: the one whose key matches in case, then the first source's.
 */
export function unwrittenPaper(target: string, resolves: boolean, placed: Placed[], known: () => Iterable<string>): ItemRef | null {
	const wanted = target.trim();
	if (resolves || wanted === '') return null;

	const named = (entry: Placed): string[] => {
		const key = entry.item.data.citationKey?.trim();
		return key ? [key, noteName(entry.item)] : [];
	};
	const lower = wanted.toLowerCase();
	const matches = placed.filter((entry) => named(entry).some((name) => name.toLowerCase() === lower));
	if (matches.length === 0) return null;

	const have = new Set(known());
	if (matches.some(({ ref, copies }) => have.has(ref) || copies.some((copy) => have.has(copy)))) return null;

	const first = matches.find((entry) => named(entry).includes(wanted)) ?? matches[0];
	return first ? pendingRef({ key: first.ref }) : null;
}

/**
 * What to say when a link couldn't be checked, or null when it could.
 *
 * That is when Zotero didn't answer and nothing was read from it earlier this
 * session. With an earlier read the link was checked against that. Without
 * one the link opens as it always has, which for a paper's key makes the very
 * note this is meant to prevent, so it is said. Once, though: `reported` is
 * true when it was said since Zotero last answered, because with Zotero shut
 * every link to a new note would say the same.
 */
export function uncheckedLink(target: string, contact: Contact, read: boolean, reported: boolean): string | null {
	if (reported || read || contact === null || contact.reachable) return null;
	return `Paper Trail couldn't check whether ${target} is a paper, so the link opened the usual way. ${contact.reason}`;
}
