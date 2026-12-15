import { describe, expect, it, vi } from 'vitest';
import { uncheckedLink, unwrittenPaper } from '../src/core/links';
import type { Placed } from '../src/core/sources';
import type { ApiItem } from '../src/core/zotero';

const item = (key: string, citationKey?: string): ApiItem => ({
	key,
	data: { itemType: 'journalArticle', title: `Paper ${key}`, ...(citationKey === undefined ? {} : { citationKey }) },
});

/** A paper as the sources place it, from your own library unless a ref says otherwise. */
const placed = (entry: ApiItem, ref = entry.key, copies: string[] = []): Placed => ({ item: entry, ref, triage: false, source: 0, copies });

const none = () => [];

describe('unwrittenPaper', () => {
	it('takes an unresolved link to a paper with no note to that paper', () => {
		expect(unwrittenPaper('smith2020', false, [placed(item('AAAA2222', 'smith2020'))], none)).toEqual({
			key: 'AAAA2222',
			groupID: null,
		});
	});

	it('leaves a link that resolves alone, whatever it names', () => {
		expect(unwrittenPaper('smith2020', true, [placed(item('AAAA2222', 'smith2020'))], none)).toBeNull();
	});

	it('leaves a link alone when no paper has that citation key', () => {
		expect(unwrittenPaper('A new idea', false, [placed(item('AAAA2222', 'smith2020'))], none)).toBeNull();
	});

	it('never matches a paper without a citation key, whatever its note would be called', () => {
		// Without Better BibTeX a note is named for author, title and year, which
		// nobody cites by.
		const paper = item('AAAA2222');
		expect(unwrittenPaper('unknown-paper-aaaa2222', false, [placed(paper)], none)).toBeNull();
		expect(unwrittenPaper('AAAA2222', false, [placed(paper)], none)).toBeNull();
	});

	it('leaves an empty link alone', () => {
		expect(unwrittenPaper('  ', false, [placed(item('AAAA2222', ''))], none)).toBeNull();
	});

	it('matches the key as the note is named and as Better BibTeX wrote it', () => {
		const paper = [placed(item('AAAA2222', 'smith:2017'))];
		expect(unwrittenPaper('smith-2017', false, paper, none)?.key).toBe('AAAA2222');
		expect(unwrittenPaper('smith:2017', false, paper, none)?.key).toBe('AAAA2222');
	});

	it('matches without regard to case, the way Obsidian resolves a link', () => {
		expect(unwrittenPaper('Smith2020', false, [placed(item('AAAA2222', 'smith2020'))], none)?.key).toBe('AAAA2222');
	});

	it('leaves the link alone when the paper has a note under another name', () => {
		expect(unwrittenPaper('smith2020', false, [placed(item('AAAA2222', 'smith2020'))], () => ['AAAA2222'])).toBeNull();
	});

	it('counts a note for the same paper in another library as its note', () => {
		const paper = placed(item('AAAA2222', 'smith2020'), 'AAAA2222', ['BBBB3333g5']);
		expect(unwrittenPaper('smith2020', false, [paper], () => ['BBBB3333g5'])).toBeNull();
	});

	it('does not walk the vault for a link that names no paper', () => {
		const known = vi.fn(() => []);
		unwrittenPaper('A new idea', false, [placed(item('AAAA2222', 'smith2020'))], known);
		unwrittenPaper('smith2020', true, [placed(item('AAAA2222', 'smith2020'))], known);
		expect(known).not.toHaveBeenCalled();
	});

	it('keeps the group of a paper in a group library', () => {
		expect(unwrittenPaper('smith2020', false, [placed(item('AAAA2222', 'smith2020'), 'AAAA2222g5')], none)).toEqual({
			key: 'AAAA2222',
			groupID: 5,
		});
	});

	it('picks the paper whose key matches in case, then the first one', () => {
		const lower = placed(item('AAAA2222', 'smith2020'));
		const upper = placed(item('BBBB3333', 'Smith2020'), 'BBBB3333g5');
		expect(unwrittenPaper('Smith2020', false, [lower, upper], none)?.key).toBe('BBBB3333');
		expect(unwrittenPaper('SMITH2020', false, [lower, upper], none)?.key).toBe('AAAA2222');
	});
});

describe('uncheckedLink', () => {
	const down = { reachable: false as const, reason: 'Zotero is not answering. Is it running?' };

	it('says why when Zotero did not answer and nothing was read before', () => {
		expect(uncheckedLink('smith2020', down, false, false)).toBe(
			"Paper Trail couldn't check whether smith2020 is a paper, so the link opened the usual way. Zotero is not answering. Is it running?",
		);
	});

	// An earlier read is what the link was checked against, so there is nothing to report.
	it('says nothing when something was read earlier this session', () => {
		expect(uncheckedLink('smith2020', down, true, false)).toBeNull();
	});

	it('says nothing when Zotero answered', () => {
		expect(uncheckedLink('smith2020', { reachable: true }, false, false)).toBeNull();
		expect(uncheckedLink('smith2020', null, false, false)).toBeNull();
	});

	// With Zotero shut, every link to a new note would say the same thing.
	it('says nothing again until Zotero has answered in between', () => {
		expect(uncheckedLink('smith2020', down, false, true)).toBeNull();
	});
});
