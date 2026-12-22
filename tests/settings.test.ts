import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CachedMetadata } from 'obsidian';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, firstLoadHeading, headingsOf, loadSettings, promptFor,
	promptToWrite, retireStatusTag, workflowOf } from '../src/core/settings';

describe('loadSettings', () => {
	it('fills in defaults', () => {
		expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
	});

	it('keeps valid data and drops invalid entries', () => {
		expect(loadSettings({ keyField: ' citekey ' }).keyField).toBe('citekey');
	});
});

describe('loadSettings, the address fields', () => {
	it('trims, because a stray space in a folder name is a silent miss', () => {
		expect(loadSettings({ papersFolder: '  Lit  ' }).papersFolder).toBe('Lit');
	});

	it('falls back when a field is blanked, rather than pointing at nothing', () => {
		expect(loadSettings({ papersFolder: '   ', claimHeading: '', assessmentHeading: '  ' })).toMatchObject({
			papersFolder: 'Literature',
			claimHeading: 'Summary',
			assessmentHeading: 'Assessment',
		});
	});

	it('reads from your whole library by default, with no triage, so Zotero\'s save button is the first pass', () => {
		expect(loadSettings(null).sources).toEqual([{ group: null, collection: '', triage: false }]);
	});

	it('includes subcollections by default', () => {
		expect(loadSettings(null).subcollections).toBe(true);
		expect(loadSettings({ subcollections: false }).subcollections).toBe(false);
		expect(loadSettings({ subcollections: 'no' }).subcollections).toBe(true);
	});

	it('includes underlines by default, so every annotation comes through', () => {
		expect(loadSettings(null).underlines).toBe(true);
		expect(loadSettings({ underlines: false }).underlines).toBe(false);
		expect(loadSettings({ underlines: 'no' }).underlines).toBe(true);
	});
});

describe('sources', () => {
	it('keeps what it is given, in order', () => {
		const sources = [
			{ group: 5, collection: 'LABLIST0', triage: true },
			{ group: null, collection: '', triage: false },
		];
		expect(loadSettings({ sources }).sources).toEqual(sources);
	});

	it('keeps an empty list, which is a choice and not a missing value', () => {
		expect(loadSettings({ sources: [] }).sources).toEqual([]);
	});

	it('trims a collection key, and reads anything but true as no triage', () => {
		expect(loadSettings({ sources: [{ group: null, collection: ' THESIS00 ', triage: 'yes' }] }).sources).toEqual([
			{ group: null, collection: 'THESIS00', triage: false },
		]);
	});

	it('drops an entry that names no library it can read', () => {
		const sources = [{ group: 'lab', collection: '' }, { group: -1, collection: '' }, 'THESIS00', null, { group: 5, collection: '' }];
		expect(loadSettings({ sources }).sources).toEqual([{ group: 5, collection: '', triage: false }]);
	});

	it('keeps only the first of two entries for the same place', () => {
		const sources = [
			{ group: null, collection: 'THESIS00', triage: true },
			{ group: null, collection: 'THESIS00', triage: false },
		];
		expect(loadSettings({ sources }).sources).toEqual([{ group: null, collection: 'THESIS00', triage: true }]);
	});
});

/**
 * Version 1 had one collection and one triage switch for the whole vault, and
 * 1.0.0 to 1.7.0 wrote them into people's settings.
 */
describe('migrating from version 1', () => {
	it('turns the collection into the one source', () => {
		expect(loadSettings({ version: 1, collection: 'THESIS00', triage: false }).sources).toEqual([
			{ group: null, collection: 'THESIS00', triage: false },
		]);
	});

	it('turns an empty collection into the whole library', () => {
		expect(loadSettings({ version: 1, collection: '', triage: false }).sources).toEqual([
			{ group: null, collection: '', triage: false },
		]);
	});

	it('carries the triage switch over to that source', () => {
		expect(loadSettings({ version: 1, collection: '', triage: true }).sources[0]?.triage).toBe(true);
		// Anything that is not a boolean was never an answer.
		expect(loadSettings({ version: 1, collection: '', triage: 'yes' }).sources[0]?.triage).toBe(false);
	});

	it('leaves the old keys behind', () => {
		const loaded = loadSettings({ version: 1, collection: 'THESIS00', triage: true }) as unknown as Record<string, unknown>;
		expect('collection' in loaded).toBe(false);
		expect('triage' in loaded).toBe(false);
	});
});

/**
 * `data.json` as released versions saved it, made by each version's own
 * `loadSettings`: 1.0.0 as every install saved it on first load, and 1.3.0 and
 * 1.7.0 with settings changed. 1.0.0 to 1.2.0 saved the same keys, 1.3.0 added
 * `passes`, and 1.6.0 added `underlines`, so 1.4.0 to 1.7.0 look like one of
 * these.
 *
 * Whenever the stored shape changes, add a fixture saved by the last release
 * before the change, named after it, and a test of what it becomes.
 */
describe('settings saved by released versions', () => {
	const saved = (version: string): unknown =>
		JSON.parse(readFileSync(new URL(`./fixtures/settings/${version}.json`, import.meta.url), 'utf8'));

	it('loads 1.0.0, keeping the template folder and heading it was installed with', () => {
		expect(loadSettings(saved('1.0.0'))).toEqual({
			...DEFAULT_SETTINGS,
			// A default changed later reaches only new vaults, since this was saved.
			templateFolder: 'Templates',
			claimHeading: 'Claim',
		});
	});

	it('loads 1.3.0, with what was changed in it', () => {
		expect(loadSettings(saved('1.3.0'))).toEqual({
			...DEFAULT_SETTINGS,
			passes: 'claim',
			papersFolder: 'Papers',
			statusTag: 'status',
			retiredStatusTags: ['literature'],
			// The heading was called Claim then, and the vault keeps it.
			claimHeading: 'Claim',
		});
	});

	it('loads 1.7.0, turning its one collection and triage switch into the one source', () => {
		expect(loadSettings(saved('1.7.0'))).toEqual({
			...DEFAULT_SETTINGS,
			sources: [{ group: null, collection: 'THESIS00', triage: true }],
			underlines: false,
			claimHeading: 'Summary',
			claimPrompt: 'What is the one thing to remember?',
		});
	});

	it('loads each the same again once saved in the current shape', () => {
		for (const version of ['1.0.0', '1.3.0', '1.7.0']) {
			const once = loadSettings(saved(version));
			expect(loadSettings(JSON.parse(JSON.stringify(once)))).toEqual(once);
		}
	});
});

describe('versioning', () => {
	it('stamps the current version on fresh settings', () => {
		expect(loadSettings(null).version).toBe(SETTINGS_VERSION);
	});

	it('stamps it on saved data too, so a file on disk always says what it is', () => {
		expect(loadSettings({ papersFolder: 'Lit' })).toMatchObject({ version: SETTINGS_VERSION, papersFolder: 'Lit' });
	});
});

/**
 * The settings tab writes values back through `loadSettings`, so anything the
 * loader coerces or rejects is coerced or rejected on the way in too. These
 * pin the cases a text box can produce.
 */
describe('a value written back is a value the loader would accept', () => {
	it('falls back rather than storing a port that is not a number', () => {
		// Stored verbatim, every request goes to a malformed URL and reports
		// itself as "could not reach Zotero", which blames the wrong thing.
	});

	it('trims a folder someone typed with a trailing space', () => {
		expect(loadSettings({ papersFolder: 'Literature ' }).papersFolder).toBe('Literature');
	});

	it('is idempotent, so writing settings back repeatedly cannot drift', () => {
		const once = loadSettings({ papersFolder: ' Papers ' });
		expect(loadSettings(once)).toEqual(once);
	});
});

/**
 * The two settings that are preferences rather than addresses. Both are named
 * as exceptions where they are declared, so a third should have to argue.
 */
describe('the toggles', () => {
	it('shows the status pill unless you say otherwise', () => {
		expect(loadSettings(null).statusPill).toBe(true);
		expect(loadSettings({ statusPill: false }).statusPill).toBe(false);
	});

	it('takes only a boolean as an answer, on either of them', () => {
		expect(loadSettings({ statusPill: 'no' }).statusPill).toBe(true);
	});
});

describe('written passes', () => {
	it('writes both passes unless you say otherwise, which is the workflow as it was', () => {
		expect(loadSettings(null).passes).toBe('both');
	});

	it('keeps each of the three', () => {
		for (const passes of ['none', 'claim', 'both'] as const) expect(loadSettings({ passes }).passes).toBe(passes);
	});

	// A value no version wrote is not an answer, and the one it falls back to is
	// the one that switches nothing off.
	it('falls back to both for anything else', () => {
		expect(loadSettings({ passes: 'assessment' }).passes).toBe('both');
		expect(loadSettings({ passes: 2 }).passes).toBe('both');
	});

	it('hands the rules both switches together', () => {
		expect(workflowOf(loadSettings({ version: 1, triage: true, passes: 'none' }))).toEqual({ triage: true, passes: 'none' });
	});

	it('works triage when any source triages, and not when none does', () => {
		const sources = (...triage: boolean[]) => triage.map((flag, n) => ({ group: null, collection: `COLL000${n}`, triage: flag }));
		expect(workflowOf({ sources: sources(false, true), passes: 'both' }).triage).toBe(true);
		expect(workflowOf({ sources: sources(false, false), passes: 'both' }).triage).toBe(false);
		expect(workflowOf({ sources: [], passes: 'both' }).triage).toBe(false);
	});
});

describe('headingsOf', () => {
	const settings = { claimHeading: 'Claim', assessmentHeading: 'Assessment' };

	it('puts a claim above the assessment', () => {
		expect(headingsOf(settings, 'claim')).toEqual({ heading: 'Claim', precedes: 'Assessment' });
	});

	it('puts an assessment where it falls', () => {
		expect(headingsOf(settings, 'assessment')).toEqual({ heading: 'Assessment', precedes: null });
	});
});

/**
 * The plugin remembering what it wrote, so a renamed namespace can be taken
 * back out. Not a thing anyone sets: it is written when the setting changes.
 */
describe('retireStatusTag', () => {
	const at = (statusTag: string, retiredStatusTags: string[] = []) =>
		loadSettings({ ...DEFAULT_SETTINGS, statusTag, retiredStatusTags });

	it('retires the namespace being left behind', () => {
		expect(retireStatusTag(at('literature'), 'status')).toEqual(['literature']);
	});

	it('retires it when the setting is cleared, which is when it matters most', () => {
		expect(retireStatusTag(at('literature'), '')).toEqual(['literature']);
	});

	it('keeps the ones retired earlier, because a paper may still carry any of them', () => {
		expect(retireStatusTag(at('reading', ['literature']), 'status')).toEqual(['literature', 'reading']);
	});

	// Those tags are wanted again, not owed a removal.
	it('un-retires a namespace you go back to', () => {
		expect(retireStatusTag(at('status', ['literature']), 'literature')).toEqual(['status']);
	});

	it('retires nothing when the setting was empty to begin with', () => {
		expect(retireStatusTag(at(''), 'status')).toEqual([]);
	});

	it('ignores the padding a text box leaves on what was typed', () => {
		expect(retireStatusTag(at('literature'), '  literature  ')).toEqual([]);
	});
});

describe('the retired list as it is loaded', () => {
	it('defaults to nothing', () => {
		expect(loadSettings(null).retiredStatusTags).toEqual([]);
	});

	it('drops blanks, duplicates and anything that is not a string', () => {
		const saved = { retiredStatusTags: ['status', ' status ', '', 42, null, 'literature'] };
		expect(loadSettings(saved).retiredStatusTags).toEqual(['literature', 'status']);
	});

	it('survives a saved value of the wrong shape entirely', () => {
		expect(loadSettings({ retiredStatusTags: 'status' }).retiredStatusTags).toEqual([]);
	});
});

describe('quieter notifications', () => {
	it('is off, so the plugin answers until you ask it not to', () => {
		expect(loadSettings(null).quietNotices).toBe(false);
	});

	it('takes the toggle', () => {
		expect(loadSettings({ quietNotices: true }).quietNotices).toBe(true);
	});

	it('ignores a saved value of the wrong shape', () => {
		expect(loadSettings({ quietNotices: 'yes' }).quietNotices).toBe(false);
	});
});

/**
 * The two questions drawn under an empty heading. A setting because they are
 * the words under a heading whose name already is one, and empty because
 * somebody who knows what goes there should be able to stop being asked.
 */
describe('the prompts', () => {
	it('asks a question under each written pass by default', () => {
		expect(DEFAULT_SETTINGS.claimPrompt).toBeTruthy();
		expect(DEFAULT_SETTINGS.assessmentPrompt).toBeTruthy();
	});

	it('keeps the relation question, which is what the claim prompt is for', () => {
		expect(DEFAULT_SETTINGS.claimPrompt).toContain('agree or disagree with');
	});

	// Unlike the headings, where a blank falls back to the default: a blank
	// heading is a mistake, and a blank prompt is an answer.
	it('keeps an empty prompt empty, because that is how you turn it off', () => {
		const loaded = loadSettings({ claimPrompt: '', assessmentPrompt: '   ' });
		expect(loaded.claimPrompt).toBe('');
		expect(loaded.assessmentPrompt).toBe('');
	});

	it('falls back to the default when nothing was saved', () => {
		expect(loadSettings({}).claimPrompt).toBe(DEFAULT_SETTINGS.claimPrompt);
		expect(loadSettings({}).promptsInNotes).toBe(false);
		expect(loadSettings({ promptsInNotes: 'yes' }).promptsInNotes).toBe(false);
		expect(loadSettings({ promptsInNotes: true }).promptsInNotes).toBe(true);
		// Off is how prompts were written before the setting was there.
		expect(loadSettings({}).promptsAsComments).toBe(false);
		expect(loadSettings({ promptsAsComments: 1 }).promptsAsComments).toBe(false);
		expect(loadSettings({ promptsAsComments: true }).promptsAsComments).toBe(true);
		expect(promptFor({ ...DEFAULT_SETTINGS, promptsInNotes: true, promptsAsComments: true }, 'claim')).toEqual({ words: DEFAULT_SETTINGS.claimPrompt, style: 'obsidian' });
		expect(promptFor(DEFAULT_SETTINGS, 'claim')).toEqual({ words: '', style: 'html' });
		// Nothing goes into a note unless prompts are written into notes.
		expect(promptToWrite({ ...DEFAULT_SETTINGS }, 'claim')).toBe('');
		expect(promptToWrite({ ...DEFAULT_SETTINGS, promptsInNotes: true }, 'assessment')).toBe(DEFAULT_SETTINGS.assessmentPrompt);
	});

	it('trims what was typed', () => {
		expect(loadSettings({ claimPrompt: '  What is it for?  ' }).claimPrompt).toBe('What is it for?');
	});

	// Settings are saved whole, so every vault from before the rewording holds
	// the old defaults without anyone having chosen them.
	it('reads the defaults saved by 1.0.0 to 1.4.1 as the current ones', () => {
		const loaded = loadSettings({
			claimPrompt:
				'What does this paper argue, and what does it sit with or against? One or two sentences of your own; Insert citation makes the link.',
			assessmentPrompt: 'Where does it strain? What is it assuming? What is the evidence actually doing?',
		});
		expect(loaded.claimPrompt).toBe(DEFAULT_SETTINGS.claimPrompt);
		expect(loaded.assessmentPrompt).toBe(DEFAULT_SETTINGS.assessmentPrompt);
	});

	it('keeps a prompt somebody wrote, even one close to an old default', () => {
		const own = 'What does this paper argue, and what does it sit with or against?';
		expect(loadSettings({ claimPrompt: own }).claimPrompt).toBe(own);
	});
});

/**
 * The settings text box reports every keystroke. Retiring against the value
 * one keystroke back put every prefix of a new name on the list, and the list
 * is what gets stripped from a paper at its next decision.
 */
describe('retireStatusTag, typed a keystroke at a time', () => {
	const type = (from: string, to: string) => {
		const start = { ...DEFAULT_SETTINGS, statusTag: from, retiredStatusTags: [] };
		let retired: string[] = [];
		for (let n = 1; n <= to.length; n++) retired = retireStatusTag(start, to.slice(0, n));
		return retired;
	};

	it('retires nothing when a name is typed into an empty box', () => {
		expect(type('', 'status')).toEqual([]);
	});

	// `stat` is a perfectly good namespace for somebody's own tags.
	it('retires only the old name, never a prefix of the new one', () => {
		expect(type('literature', 'status')).toEqual(['literature']);
	});
});

describe('firstLoadHeading', () => {
	const withHeadings = (...names: string[]) =>
		({ headings: names.map((heading) => ({ heading, level: 2, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } } })) }) as unknown as CachedMetadata;

	// A second device, or a reinstall, on a vault set up before 2.7.0.
	it('keeps Claim when the notes use it and none use Summary', () => {
		expect(firstLoadHeading([withHeadings('Claim'), null], 'Summary')).toBe('Claim');
	});

	it('keeps Summary in a new vault, and in one whose notes use it', () => {
		expect(firstLoadHeading([], 'Summary')).toBe('Summary');
		expect(firstLoadHeading([withHeadings('Claim'), withHeadings('Summary')], 'Summary')).toBe('Summary');
	});

	it('never changes a name somebody typed', () => {
		expect(firstLoadHeading([withHeadings('Claim')], 'Gist')).toBe('Gist');
	});
});
