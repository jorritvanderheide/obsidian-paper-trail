import { describe, expect, it } from 'vitest';
import type { CachedMetadata } from 'obsidian';
import { iconOf, label, PASS_PROGRESS, PASSES, PROGRESS_ORDER, READING_ORDER, type Outcome, type Passes, type Progress, type Reading, type State, type Workflow } from '../src/core/triage';
import {
	byStage,
	bySource,
	decidedWords,
	headingCoverage,
	formerHeadingCount,
	headingLineIn,
	questionLine,
	headingSlot,
	insertHeading,
	isDue,
	markDue,
	matchesQuery,
	nextAfter,
	NEXT_ORDER,
	nextUp,
	noteState,
	parked,
	returnsTo,
	rowsByStage,
	canPrioritise,
	asideOf,
	stageAlone,
	startsShut,
	rowTask,
	rowTitle,
	RESTING,
	rowClick,
	roomUnder,
	settled,
	outcomeOf,
	STAGES,
	statusWords,
	taskFor,
	taskOf,
	unread,
	TASKS,
	trailOf,
	trailWords,
	placeWord,
	badgeOf,
	visibleStages,
	withHeading,
	writtenUnder,
	writtenPrompt,
	type NoteState,
	type Row,
	type Task,
} from '../src/core/stages';

const paper = (over: Partial<NoteState> = {}): NoteState => ({
	path: 'Literature/a.md',
	title: 'A paper',
	isPaper: true,
	key: 'ABCD2345',
	state: { reading: 'untriaged', progress: null },
	created: 0,
	reason: null,
	until: null,
	after: null,
	priority: false,
	priorityOurs: true,
	due: false,
	decided: null,
	...over,
});

const note = (over: Partial<NoteState> = {}): NoteState => ({
	path: 'Notes/a.md',
	title: 'A note',
	isPaper: false,
	key: null,
	state: { reading: 'untriaged', progress: null },
	created: 0,
	reason: null,
	until: null,
	after: null,
	priority: false,
	priorityOurs: true,
	due: false,
	decided: null,
	...over,
});

/** A vault working every stage, which is what the rules were written for. */
const FULL: Workflow = { triage: true, passes: 'both' };

/** Every pass, with triage on or off. */
const wf = (triage: boolean): Workflow => ({ triage, passes: 'both' });

describe('taskOf, papers', () => {
	it('puts a paper with no reading field in triage', () => {
		expect(taskOf(paper(), FULL)).toBe('triage');
	});

	it('puts an explicitly untriaged paper in triage', () => {
		expect(taskOf(paper({ state: { reading: 'untriaged', progress: null } }), FULL)).toBe('triage');
	});

	it('puts a queued paper in reading', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: null } }), FULL)).toBe('reading');
	});

	it('asks a read paper for the claim', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL)).toBe('claim');
	});

	it('is done with a paper once it has been summarised', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'summarised' } }), FULL)).toBeNull();
	});

	it('is done with a dropped paper', () => {
		expect(taskOf(paper({ state: { reading: 'dropped', progress: null } }), FULL)).toBeNull();
	});

	it('takes a deferred paper off the list, which is what deferring it is for', () => {
		expect(taskOf(paper({ state: { reading: 'deferred', progress: null } }), FULL)).toBeNull();
	});

	it('asks a promoted paper for the claim before the third pass', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'read' } }), FULL)).toBe('claim');
	});

	it('sends it on to the assessment once the claim is ticked off', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'summarised' } }), FULL)).toBe('assessment');
	});

	it('is done with a promoted paper once the assessment is ticked off', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'assessed' } }), FULL)).toBeNull();
	});

	// The fork: a paper that was only read stops at the summary, and never gets
	// asked for an assessment it was not promoted to.
	it('never asks a merely read paper for an assessment', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'summarised' } }), FULL)).toBeNull();
	});

	it('reads the old spelling of read as read', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL)).toBe('claim');
	});

});

describe('taskOf, own notes', () => {
	// The queue is papers only. A note you wrote is finished when you stop
	// typing, and the plugin has no business having an opinion about it.
	it('never asks anything of a note that names no Zotero item', () => {
		expect(taskOf(note(), FULL)).toBeNull();
		expect(taskOf(note({ state: { reading: 'queued', progress: null } }), FULL)).toBeNull();
	});
});

describe('byStage', () => {
	it('keeps every stage present, even empty', () => {
		expect([...byStage([], FULL).keys()]).toEqual(['triage', 'reading', 'claim', 'assessment']);
		expect([...byStage([], FULL).values()].every((list) => list.length === 0)).toBe(true);
	});

	it('buckets each note once', () => {
		const notes = [paper(), paper({ state: { reading: 'queued', progress: null } }), note()];
		const result = byStage(notes, FULL);
		expect(result.get('triage')).toHaveLength(1);
		expect(result.get('reading')).toHaveLength(1);
	});
});

describe('ordering', () => {
	it('drains each stage oldest first', () => {
		const notes = [
			paper({ path: 'Literature/new.md', title: 'new', created: 300 }),
			paper({ path: 'Literature/old.md', title: 'old', created: 100 }),
			paper({ path: 'Literature/mid.md', title: 'mid', created: 200 }),
		];
		expect(byStage(notes, FULL).get('triage')?.map((n) => n.title)).toEqual(['old', 'mid', 'new']);
	});
});

// A metadata cache, as Obsidian hands one over. Positions carry more than the
// line, but the line is all these rules read.
const at = (line: number) => ({ start: { line, col: 0, offset: 0 }, end: { line, col: 0, offset: 0 } });
const heading = (text: string, line: number) => ({ heading: text, level: 2, position: at(line) });

/** The one setting a note is read against. */
const KEY_FIELD = 'zotero-key';
const file = { path: 'Literature/a.md', basename: 'a', created: 100 };

/** A paper Zotero holds that the vault has no note for, as a queue row. */
const pendingRow = (key = 'AAAA1111'): Row => ({
	kind: 'pending',
	item: { key, title: key, abstract: null, venue: null, year: null, added: '2026-01-01', triage: false },
});


describe('RESTING', () => {
	it('names and draws Deferred as the state is', () => {
		const deferred: State = { reading: 'deferred', progress: null };
		expect(RESTING.deferred).toMatchObject({ label: label(deferred), icon: iconOf(deferred) });
	});

	// The hint lists what is in Filed. The record below is every outcome but a
	// deferral, so a new outcome doesn't compile until it is added here, and then
	// fails until the hint names it.
	it('names every outcome Filed holds in its hint', () => {
		const filed: Record<Exclude<Outcome, 'deferred'>, true> = { dropped: true, read: true, summarised: true, assessed: true };
		for (const outcome of Object.keys(filed)) expect(RESTING.filed.hint).toContain(outcome);
	});
});

describe('STAGES', () => {
	it('offers from inside a note only the actions that go somewhere else', () => {
		expect(Object.entries(TASKS).filter(([, t]) => t.inNote).map(([name]) => name)).toEqual(['triage', 'reading']);
	});

	it('withholds the two whose action is opening the note you are already in', () => {
		for (const task of ['claim', 'assessment'] as const) expect(TASKS[task].inNote).toBe(false);
	});

	// Named for what it ends, like the other two. "Finished" on its own was the
	// one tick that did not say what it was finishing.
	it('gives reading a way to end, because nothing in the vault records that it happened', () => {
		expect(TASKS.reading.done).toBe('Finished reading…');
	});

	// The two passes that end in prose end when you say so. The plugin used to
	// watch the heading and call a pass finished the moment anything appeared
	// under it, which took one character and left no room to think under a
	// heading without it being taken for the work.
	it('gives both written passes a way to end, because prose does not announce itself', () => {
		expect(TASKS.claim.done).toBe('Summary written');
		expect(TASKS.assessment.done).toBe('Assessment written');
	});

	// Deciding is the whole of triage, so pressing an answer is the end of it.
	it('gives triage none, because the decision is the end', () => {
		expect(Object.entries(TASKS).filter(([, t]) => !t.done).map(([name]) => name)).toEqual(['triage']);
	});

	it('gives every end-button an icon, or a row would lose it and say nothing', () => {
		for (const [name, task] of Object.entries(TASKS)) {
			if (task.done) expect(task.doneIcon, name).toBeTruthy();
		}
	});

	// Clicking a row shows the paper and does nothing else, so the button is the
	// only way the work is reached. A task without one would be a section of the
	// queue you could look at and not act on.
	it('gives every task an icon, because the row click no longer carries the work', () => {
		for (const [name, task] of Object.entries(TASKS)) expect(task.icon, name).toBeTruthy();
	});

	it('keeps the words, which every tooltip still uses', () => {
		for (const task of Object.values(TASKS)) expect(task.action).toBeTruthy();
	});

});

describe('noteState', () => {
	const cache = (frontmatter: Record<string, unknown>) => ({ frontmatter }) as unknown as CachedMetadata;

	it('is a paper when it names a Zotero item', () => {
		expect(noteState(cache({ 'zotero-key': 'ABCD2345' }), file, KEY_FIELD).isPaper).toBe(true);
	});

	it('is not a paper under a different key field', () => {
		expect(noteState(cache({ 'zotero-key': 'ABCD2345' }), file, 'citekey').isPaper).toBe(false);
	});

	it('falls back to the basename when there is no title', () => {
		expect(noteState(cache({}), file, KEY_FIELD).title).toBe('a');
	});

	it('reads a missing or unusable reading field as untriaged', () => {
		expect(noteState(cache({}), file, KEY_FIELD).state).toEqual({ reading: 'untriaged', progress: null });
		expect(noteState(cache({ reading: 42 }), file, KEY_FIELD).state).toEqual({ reading: 'untriaged', progress: null });
	});

	it('survives a note with no frontmatter and no cache', () => {
		expect(noteState(null, file, KEY_FIELD)).toMatchObject({
			isPaper: false,
			state: { reading: 'untriaged', progress: null },
		});
	});
});

/**
 * The union that makes the virtual queue safe: Triage is what Zotero holds and
 * the vault does not, *plus* notes you deliberately put back into it.
 */
describe('rowsByStage', () => {
	const item = (key: string, title: string) => ({ key, title, abstract: null, venue: null, year: null, added: '2026-01-01', triage: true });

	it('puts pending papers into Triage alongside untriaged notes', () => {
		const rows = rowsByStage([paper({ state: { reading: 'untriaged', progress: null }, title: 'a note' })], [item('AAAA1111', 'a pending paper')], wf(true));
		expect(rows.get('triage')?.map(rowTitle).sort()).toEqual(['a note', 'a pending paper']);
	});

	// One order for the section, on when the paper arrived, whichever kind of
	// row it is. Two blocks sorted on different keys meant acting on a row moved
	// it from one to the other.
	it('orders a section by arrival rather than by kind', () => {
		const arrived = new Map([['NOTE0001', '2024-01-01']]);
		const older = paper({ key: 'NOTE0001', title: 'arrived first', created: 9_999_999_999_999 });
		const rows = rowsByStage([older], [item('AAAA1111', 'arrived later')], wf(true), arrived);
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['arrived first', 'arrived later']);
	});

	// The bug this ordering exists for: clicking a pending row writes its note,
	// which used to send it from the front of the section to the bottom.
	it('leaves a row where it was when acting on it gives it a note', () => {
		const arrived = new Map([['AAAA1111', '2024-01-01'], ['BBBB2222', '2025-01-01']]);
		const first = { ...item('AAAA1111', 'first'), added: '2024-01-01' };
		const second = { ...item('BBBB2222', 'second'), added: '2025-01-01' };
		const before = rowsByStage([], [first, second], wf(true), arrived);
		// The same paper a moment later: a note, created now, still first.
		const after = rowsByStage(
			[paper({ key: 'AAAA1111', title: 'first', created: 9_999_999_999_999 })],
			[second],
			wf(true),
			arrived,
		);
		expect(before.get('triage')?.map(rowTitle)).toEqual(['first', 'second']);
		expect(after.get('triage')?.map(rowTitle)).toEqual(['first', 'second']);
	});

	// Zotero closed, or a paper outside the collection the queue is scoped to.
	it('falls back to when the note was made when Zotero knows nothing of it', () => {
		const rows = rowsByStage(
			[paper({ key: 'X', title: 'older note', created: 1 }), paper({ path: 'b.md', key: 'Y', title: 'newer note', created: 2 })],
			[],
			wf(true),
		);
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['older note', 'newer note']);
	});

	it('keeps a note reset to untriaged, which is the way back from any decision', () => {
		// Resetting a paper is the recovery path. If Triage were only what has no
		// note, a reset paper would vanish instead of coming back.
		const rows = rowsByStage([paper({ state: { reading: 'untriaged', progress: null } })], [], wf(true));
		expect(rows.get('triage')).toHaveLength(1);
	});

	it('leaves every other stage to the vault alone', () => {
		const rows = rowsByStage([paper({ state: { reading: 'queued', progress: null } })], [item('AAAA1111', 'pending')], wf(true));
		expect(rows.get('reading')?.map(rowTitle)).toEqual(['A paper']);
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['pending']);
	});

	it('marks which source a row came from, because only one of them has a note', () => {
		const rows = rowsByStage([paper({ state: { reading: 'untriaged', progress: null } })], [item('AAAA1111', 'pending')], wf(true));
		expect(rows.get('triage')?.map((row) => row.kind).sort()).toEqual(['note', 'pending']);
	});

	it('is just the vault when Zotero has told it nothing', () => {
		const rows = rowsByStage([paper({ state: { reading: 'untriaged', progress: null } })], [], wf(true));
		expect(rows.get('triage')?.map((row) => row.kind)).toEqual(['note']);
	});

	// Next and the triage dialog take the top row, so they go through the
	// group at the top before the one under it.
	it('orders Triage by source first, then by arrival, with notes in no source last', () => {
		const source = new Map([['LAB00001', 1], ['MINE0001', 0], ['MINE0002', 0], ['NOTE0001', 1]]);
		const rows = rowsByStage(
			[paper({ key: 'NOTE0001', title: 'lab note', created: 5 }), paper({ path: 'b.md', key: 'GONE0001', title: 'no source', created: 1 })],
			[
				{ ...item('LAB00001', 'lab, oldest'), added: '2020-01-01' },
				{ ...item('MINE0002', 'mine, later'), added: '2025-01-01' },
				{ ...item('MINE0001', 'mine, earlier'), added: '2024-01-01' },
			],
			wf(true),
			new Map([['NOTE0001', '2021-01-01']]),
			source,
		);
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['mine, earlier', 'mine, later', 'lab, oldest', 'lab note', 'no source']);
	});

	it('puts the papers you moved to the top first, then by arrival', () => {
		const rows = rowsByStage(
			[
				paper({ path: 'a.md', key: 'A', title: 'old', created: 1, state: { reading: 'queued', progress: null } }),
				paper({ path: 'b.md', key: 'B', title: 'new, first', created: 3, priority: true, state: { reading: 'queued', progress: null } }),
				paper({ path: 'c.md', key: 'C', title: 'newer, first', created: 4, priority: true, state: { reading: 'queued', progress: null } }),
			],
			[{ ...item('D', 'older pending'), added: '1970-01-01', triage: false }],
			wf(true),
		);
		expect(rows.get('reading')?.map(rowTitle)).toEqual(['new, first', 'newer, first', 'older pending', 'old']);
	});

	it('leaves Triage in the order of its sources, priority or not', () => {
		const rows = rowsByStage(
			[paper({ key: 'A', title: 'first', created: 1 }), paper({ path: 'b.md', key: 'B', title: 'second', created: 2, priority: true })],
			[],
			wf(true),
		);
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['first', 'second']);
	});

	it('orders every other section by arrival alone', () => {
		const source = new Map([['AAAA1111', 1], ['BBBB2222', 0]]);
		const rows = rowsByStage(
			[],
			[
				{ ...item('AAAA1111', 'first'), added: '2024-01-01', triage: false },
				{ ...item('BBBB2222', 'second'), added: '2025-01-01', triage: false },
			],
			wf(true),
			new Map(),
			source,
		);
		expect(rows.get('reading')?.map(rowTitle)).toEqual(['first', 'second']);
	});
});

describe('bySource', () => {
	const pending = (key: string): Row => ({ kind: 'pending', item: { key, title: key, abstract: null, venue: null, year: null, added: '', triage: true } });

	it('is null when every row comes from one source, so Triage draws as before', () => {
		expect(bySource([pending('A'), pending('B')], new Map([['A', 0], ['B', 0]]))).toBeNull();
		expect(bySource([], new Map())).toBeNull();
	});

	it('groups the rows by source, in the order given', () => {
		const groups = bySource([pending('A'), pending('B'), pending('C')], new Map([['A', 0], ['B', 2], ['C', 2]]));
		expect(groups?.map((group) => [group.source, group.rows.map(rowTitle)])).toEqual([
			[0, ['A']],
			[2, ['B', 'C']],
		]);
	});

	it('puts a note in no source in a group of its own', () => {
		const note: Row = { kind: 'note', note: paper({ key: 'GONE0001', title: 'gone' }) };
		expect(bySource([pending('A'), note], new Map([['A', 0]]))?.map((group) => group.source)).toEqual([0, null]);
	});
});

describe('stage icons', () => {
	it('gives every stage one, because a folder with an empty icon slot reads as broken', () => {
		for (const entry of STAGES) expect(entry.stageIcon, entry.task).toBeTruthy();
	});

	it('gives each stage its own, or two sections look like the same section', () => {
		expect(new Set(STAGES.map((entry) => entry.stageIcon)).size).toBe(STAGES.length);
	});
});

describe('what a queued paper still owes', () => {
	it('still tells them apart by the task, which is what the row draws', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: null } }), FULL)).toBe('reading');
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL)).toBe('claim');
	});

	// Each half offers its own icon. The claim's repeats what clicking the row
	// does, which is a rule broken on purpose: without it the two rows are
	// identical, and pressing Finished changes nothing anybody can see.
	it('offers a different icon on each, so the two halves are distinguishable', () => {
		expect(TASKS.reading.icon).toBeTruthy();
		expect(TASKS.claim.icon).toBeTruthy();
		expect(TASKS.claim.icon).not.toBe(TASKS.reading.icon);
	});

	// Letting a claim alone release the paper would file one whose `reading`
	// still says queued, and that field is what the exclusions report is built
	// from. The outcome decision is owed whatever else has been written.
	it('keeps a queued paper even once its claim is written', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: null } }), FULL)).toBe('reading');
	});

	// The tick is what moves it on, and only from a state that owes a pass.
	it('lets a paper go once its pass has been ticked off', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'summarised' } }), FULL)).toBeNull();
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'assessed' } }), FULL)).toBeNull();
	});
});


describe('outcomeOf', () => {
	it('names the state a paper came to rest in', () => {
		expect(outcomeOf(paper({ state: { reading: 'dropped', progress: null } }), FULL)).toBe('dropped');
		expect(outcomeOf(paper({ state: { reading: 'deferred', progress: null } }), FULL)).toBe('deferred');
		expect(outcomeOf(paper({ state: { reading: 'queued', progress: 'summarised' } }), FULL)).toBe('summarised');
		expect(outcomeOf(paper({ state: { reading: 'promoted', progress: 'assessed' } }), FULL)).toBe('assessed');
	});

	it('says nothing about a paper still owing something', () => {
		expect(outcomeOf(paper(), FULL)).toBeNull();
		expect(outcomeOf(paper({ state: { reading: 'untriaged', progress: null } }), FULL)).toBeNull();
		expect(outcomeOf(paper({ state: { reading: 'queued', progress: null } }), FULL)).toBeNull();
		// Finished but the claim is not written: the second pass is not over.
		expect(outcomeOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL)).toBeNull();
		expect(outcomeOf(paper({ state: { reading: 'promoted', progress: 'read' },  }), FULL)).toBeNull();
	});

	// Both of these also make `taskOf` return null, which is why settling is not
	// defined as "nothing outstanding": neither records a decision.
	it('ignores a note that is not a paper', () => {
		expect(outcomeOf(note({ state: { reading: 'dropped', progress: null } }), FULL)).toBeNull();
	});

	it('ignores a paper still waiting to be triaged', () => {
		expect(outcomeOf(paper({ state: { reading: 'untriaged', progress: null } }), FULL)).toBeNull();
	});
});

describe('settled', () => {
	it('reads backwards: newest decision first', () => {
		const notes = [
			paper({ path: 'a.md', title: 'old', state: { reading: 'dropped', progress: null }, decided: '2026-01-01' }),
			paper({ path: 'b.md', title: 'new', state: { reading: 'dropped', progress: null }, decided: '2026-03-01' }),
			// Not a deferral: those have their own list now, above this one.
			paper({ path: 'c.md', title: 'mid', state: { reading: 'queued', progress: 'summarised' }, decided: '2026-02-01' }),
		];
		expect(settled(notes, FULL).map((entry) => entry.note.title)).toEqual(['new', 'mid', 'old']);
	});

	it('keeps an undated decision, at the end', () => {
		const notes = [
			paper({ path: 'a.md', title: 'undated', state: { reading: 'dropped', progress: null } }),
			paper({ path: 'b.md', title: 'dated', state: { reading: 'dropped', progress: null }, decided: '2026-01-01' }),
		];
		expect(settled(notes, FULL).map((entry) => entry.note.title)).toEqual(['dated', 'undated']);
	});

	it('carries the decision alongside the note', () => {
		const assessed = paper({ state: { reading: 'promoted', progress: 'assessed' } });
		expect(settled([assessed], FULL)).toEqual([{ note: assessed, reading: 'assessed' }]);
	});

	it('leaves out everything still outstanding', () => {
		expect(settled([paper(), paper({ state: { reading: 'queued', progress: null } }), note()], FULL)).toEqual([]);
	});
});

describe('matchesQuery', () => {
	const noted = (over: Partial<NoteState> = {}): Row => ({ kind: 'note', note: paper(over) });
	const pending = (title: string): Row => ({
		kind: 'pending',
		item: { key: 'AAAA1111', title, abstract: null, venue: null, year: null, added: '2026-01-01', triage: false },
	});

	it('matches everything when nothing is typed', () => {
		expect(matchesQuery(noted(), '')).toBe(true);
		expect(matchesQuery(noted(), '   ')).toBe(true);
	});

	it('needs every word, in any order and any case', () => {
		const row = noted({ title: 'Small Hours of the Archive' });
		expect(matchesQuery(row, 'archive SMALL')).toBe(true);
		expect(matchesQuery(row, 'small convolution')).toBe(false);
	});

	it('does not care about accents on either side', () => {
		expect(matchesQuery(noted({ title: 'On Hélène Brisk' }), 'helene')).toBe(true);
		expect(matchesQuery(noted({ title: 'On Helene Brisk' }), 'hélène')).toBe(true);
	});

	it('finds a note by its file name, which is the citation key when Better BibTeX named it', () => {
		expect(matchesQuery(noted({ path: 'Literature/lindqvist2025hours.md', title: 'Small Hours' }), 'lindqvist2025')).toBe(true);
		expect(matchesQuery(noted({ path: 'Literature/a.md' }), 'literature')).toBe(false);
	});

	it('finds a note by the reason you gave', () => {
		const row = noted({ state: { reading: 'dropped', progress: null }, reason: 'only simulations, no field data' });
		expect(matchesQuery(row, 'field data')).toBe(true);
	});

	it('looks at the title alone for a paper with no note', () => {
		expect(matchesQuery(pending('Deep residual learning'), 'residual')).toBe(true);
		expect(matchesQuery(pending('Deep residual learning'), 'aaaa1111')).toBe(false);
	});
});

/**
 * The two halves of Keshav's second pass, in two sections.
 *
 * They shared one for a while, on the grounds that they are one pass. The
 * grounds were right and the conclusion was wrong: a section is named for what
 * the paper in it is waiting on, and finishing a paper that stayed put moved
 * nothing, renamed nothing and changed no count.
 */
describe('the second pass, in two sections', () => {
	const queued = (title: string, created: number) => paper({ path: `${title}.md`, title, state: { reading: 'queued', progress: null }, created });
	const owesClaim = (title: string, created: number) =>
		paper({ path: `${title}.md`, title, state: { reading: 'queued', progress: 'read' }, created });

	it('separates the paper still to be read from the one still to be summarised', () => {
		const rows = byStage([queued('read-me', 100), owesClaim('write-me', 300)], FULL);
		expect(rows.get('reading')?.map((n) => n.title)).toEqual(['read-me']);
		expect(rows.get('claim')?.map((n) => n.title)).toEqual(['write-me']);
	});

	// Which is what makes finishing a paper visible: it leaves one count and
	// joins another, in a section with a different name and a different icon.
	it('moves a paper between them when the reading ends', () => {
		expect(taskOf(paper({ state: { reading: 'queued', progress: null } }), FULL)).toBe('reading');
		expect(taskOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL)).toBe('claim');
	});

	it('sends a promoted paper to the claim first, because a third pass argues with a summary', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'read' } }), FULL)).toBe('claim');
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'summarised' } }), FULL)).toBe('assessment');
	});

	it('drains each of them oldest first', () => {
		const rows = byStage([owesClaim('new', 400), owesClaim('old', 100), owesClaim('mid', 200)], FULL);
		expect(rows.get('claim')?.map((n) => n.title)).toEqual(['old', 'mid', 'new']);
	});
});

/**
 * The sidebar is read downwards as the shape of the workflow, so the sections
 * run in the order a paper passes through them. Ordering them by what each one
 * costs put Claim above Reading, which is a better argument than it is a list.
 */
describe('the order of the sections', () => {
	it('runs in the order a paper passes through them', () => {
		expect(STAGES.map((entry) => entry.task)).toEqual(['triage', 'reading', 'claim', 'assessment']);
	});

	it('puts the claim after the reading it belongs to, as every explanation does', () => {
		const order = STAGES.map((entry) => entry.task);
		expect(order.indexOf('reading')).toBeLessThan(order.indexOf('claim'));
	});

	it('names and describes every one of them', () => {
		for (const entry of STAGES) {
			expect(entry.label, entry.task).toBeTruthy();
			expect(entry.hint, entry.task).toBeTruthy();
			expect(entry.stageIcon, entry.task).toBeTruthy();
		}
	});
});

/**
 * What the tick on each written pass records.
 *
 * Where the paper lands afterwards is `landing`, read off the pair, so the
 * message distinguishes a paper that is finished with from one that has just
 * acquired an assessment to write. There is no fixed sentence per pass any
 * more: the one there was congratulated you on being able to summarise a paper,
 * which is not something a tick can know.
 */
describe('PASS_PROGRESS', () => {
	it('records the claim as summarised and the assessment as assessed', () => {
		expect(PASS_PROGRESS).toEqual({ claim: 'summarised', assessment: 'assessed' });
	});

	it('names a step the order knows, or a tick would file a paper nowhere', () => {
		for (const progress of Object.values(PASS_PROGRESS)) expect(PROGRESS_ORDER).toContain(progress);
	});
});

/**
 * A paper Zotero holds that the vault has no note for.
 *
 * What it is asking for depends on what putting it in Zotero meant, which is
 * the one thing the plugin cannot work out, and the answer can differ by where
 * it came from: your own save was a decision, a lab's reading list was not.
 * So it is the paper's source that says, and not the vault.
 */
describe('a pending paper, from a source that triages and one that does not', () => {
	const waiting = (triage: boolean) => ({ key: 'AAAA1111', title: 'pending', abstract: null, venue: null, year: null, added: '2026-01-01', triage });
	const pending = (triage: boolean) => ({ kind: 'pending' as const, item: waiting(triage) });

	it('wants ruling on when its source asks first', () => {
		expect(rowTask(pending(true), wf(true))).toBe('triage');
		expect(rowsByStage([], [waiting(true)], wf(true)).get('triage')).toHaveLength(1);
		expect(rowsByStage([], [waiting(true)], wf(true)).get('reading')).toHaveLength(0);
	});

	// Saving it to Zotero was the first pass: the abstract was on the page and
	// the connector button was the answer.
	it('wants reading when its source does not', () => {
		expect(rowTask(pending(false), wf(true))).toBe('reading');
		expect(rowsByStage([], [waiting(false)], wf(true)).get('reading')).toHaveLength(1);
		expect(rowsByStage([], [waiting(false)], wf(true)).get('triage')).toHaveLength(0);
	});

	it('puts each paper where its own source says, in one queue', () => {
		const lab = { ...waiting(true), key: 'LABPAPER', title: 'from the lab' };
		const mine = { ...waiting(false), key: 'MYPAPER0', title: 'saved myself' };
		const rows = rowsByStage([], [lab, mine], wf(true));
		expect(rows.get('triage')?.map(rowTitle)).toEqual(['from the lab']);
		expect(rows.get('reading')?.map(rowTitle)).toEqual(['saved myself']);
	});

	it('lands beside the notes already in that section', () => {
		for (const triage of [true, false]) {
			const stage = triage ? 'triage' : 'reading';
			const already = paper({ state: { reading: triage ? 'untriaged' : 'queued', progress: null }, created: 1 });
			expect(rowsByStage([already], [waiting(triage)], wf(triage)).get(stage)?.map((row) => row.kind).sort()).toEqual([
				'note',
				'pending',
			]);
		}
	});

	it('says nothing different about a paper that already has a note', () => {
		const note = { kind: 'note' as const, note: paper({ state: { reading: 'queued', progress: null } }) };
		expect(rowTask(note, wf(true))).toBe('reading');
		expect(rowTask(note, wf(false))).toBe('reading');
	});
});

describe('stageAlone', () => {
	const rows = (counts: Partial<Record<string, number>>) =>
		new Map(STAGES.map(({ task }) => [task, Array.from({ length: counts[task] ?? 0 }, () => pendingRow())]));

	it('is no stage until one is asked for', () => {
		expect(stageAlone(null, false, rows({ reading: 9 }))).toBeNull();
	});

	it('is the stage asked for, while it has papers', () => {
		expect(stageAlone('reading', false, rows({ reading: 9, claim: 2 }))).toBe('reading');
	});

	// The last paper of the stage was just finished: an empty pane with a way
	// back would be a dead end.
	it('goes back to every stage when the one asked for empties', () => {
		expect(stageAlone('reading', false, rows({ claim: 2 }))).toBeNull();
	});

	// A search is for one paper, wherever it is.
	it('goes back to every stage while the search is open', () => {
		expect(stageAlone('reading', true, rows({ reading: 9 }))).toBeNull();
	});
});

describe('visibleStages', () => {
	const rows = (counts: Partial<Record<string, number>>) =>
		new Map(STAGES.map(({ task }) => [task, Array.from({ length: counts[task] ?? 0 }, () => pendingRow())]));

	it('keeps an empty stage, so the list does not move under the cursor as you work it', () => {
		expect(visibleStages(rows({}), wf(true)).map((entry) => entry.task)).toEqual(STAGES.map((entry) => entry.task));
	});

	// Not a stage you work, so a permanent zero teaches nothing and never moves.
	it('drops an empty Triage when triage is off', () => {
		expect(visibleStages(rows({}), wf(false)).map((entry) => entry.task)).not.toContain('triage');
	});

	it('brings Triage back the moment something lands in it, even with triage off', () => {
		expect(visibleStages(rows({ triage: 1 }), wf(false)).map((entry) => entry.task)).toContain('triage');
	});

	it('never drops any other stage, however empty', () => {
		const shown = visibleStages(rows({}), wf(false)).map((entry) => entry.task);
		expect(shown).toEqual(['reading', 'claim', 'assessment']);
	});

	const shown = (passes: Passes, counts: Partial<Record<string, number>> = {}) =>
		visibleStages(rows(counts), { triage: false, passes }).map((entry) => entry.task);

	it('drops an empty pass the vault does not write', () => {
		expect(shown('none')).toEqual(['reading']);
		expect(shown('claim')).toEqual(['reading', 'claim']);
		expect(shown('both')).toEqual(['reading', 'claim', 'assessment']);
	});

	// A paper promoted before assessments were switched off still owes one, and
	// a section that stayed hidden would hide it.
	it('brings a pass back the moment something lands in it', () => {
		expect(shown('claim', { assessment: 1 })).toContain('assessment');
		expect(shown('none', { claim: 1 })).toContain('claim');
	});
});

describe('written passes', () => {
	const vault = (passes: Passes): Workflow => ({ triage: false, passes });
	const read = paper({ state: { reading: 'queued', progress: 'read' } });

	it('asks a read paper for a claim wherever claims are written', () => {
		expect(taskOf(read, vault('both'))).toBe('claim');
		expect(taskOf(read, vault('claim'))).toBe('claim');
	});

	// Where nothing is written, reading a paper is the end of it, and the record
	// says so rather than claiming it was summarised.
	it('files a read paper as read where no pass is written', () => {
		expect(taskOf(read, vault('none'))).toBeNull();
		expect(outcomeOf(read, vault('none'))).toBe('read');
		expect(settled([read], vault('none'))).toEqual([{ note: read, reading: 'read' }]);
	});

	// Switching a pass off stops the asking, not what was already asked.
	it('keeps a promoted paper owing both passes whatever the vault writes', () => {
		for (const passes of PASSES) {
			expect(taskOf(paper({ state: { reading: 'promoted', progress: 'read' } }), vault(passes)), passes).toBe('claim');
			expect(taskOf(paper({ state: { reading: 'promoted', progress: 'summarised' } }), vault(passes)), passes).toBe(
				'assessment',
			);
		}
	});

	it('reads every other state the same in every vault', () => {
		const states: State[] = READING_ORDER.flatMap((reading) =>
			[null, ...PROGRESS_ORDER].map((progress) => ({ reading, progress })),
		).filter((state) => !(state.reading === 'queued' && state.progress === 'read'));
		for (const passes of PASSES) {
			for (const state of states) {
				expect(taskFor(state, vault(passes)), `${passes} ${state.reading} ${state.progress}`).toBe(taskFor(state, FULL));
			}
		}
	});

	// Looking at it again is all there is to do with a read paper there.
	it('brings a read deferral back to Reading where no claim is written', () => {
		expect(returnsTo('read', vault('none'))).toBe('reading');
		expect(returnsTo('read', vault('claim'))).toBe('claim');
	});
});

describe('nextAfter', () => {
	const row = (key: string) => pendingRow(key);

	it('offers the first row when nothing has just been ruled on', () => {
		expect(nextAfter([row('AAAA2345'), row('BBBB2345')], null)).toMatchObject({ item: { key: 'AAAA2345' } });
	});

	// The note a decision just wrote is on disk before Obsidian has read it, so
	// without this the paper you just answered is handed straight back.
	it('skips the paper just decided, wherever it sits', () => {
		expect(nextAfter([row('AAAA2345'), row('BBBB2345')], 'AAAA2345')).toMatchObject({ item: { key: 'BBBB2345' } });
	});

	it('answers null when the only row left is the one just decided', () => {
		expect(nextAfter([row('AAAA2345')], 'AAAA2345')).toBeNull();
	});

	it('answers null on an empty stage', () => {
		expect(nextAfter([], null)).toBeNull();
	});
});

describe('nextUp', () => {
	const noteRow = (state: State): Row => ({ kind: 'note', note: paper({ state }) });
	const triaging: Row = {
		kind: 'pending',
		item: { key: 'BBBB2222', title: 'B', abstract: null, venue: null, year: null, added: '2026-01-01', triage: true },
	};

	// A claim you owe from this morning goes before four hundred untriaged papers.
	it('finishes what is started before starting something new', () => {
		const rows = new Map<Task, Row[]>([
			['triage', [triaging]],
			['claim', [noteRow({ reading: 'queued', progress: 'read' })]],
		]);
		expect(nextUp(rows, FULL)).toMatchObject({ section: 'claim', task: 'claim' });
	});

	it('acts on the row, whatever the section it was filed under', () => {
		const rows = new Map<Task, Row[]>([['reading', [triaging]]]);
		expect(nextUp(rows, FULL)).toMatchObject({ section: 'reading', task: 'triage' });
	});

	it('passes over a section whose top row has nothing to do', () => {
		const rows = new Map<Task, Row[]>([
			['claim', [noteRow({ reading: 'dropped', progress: 'read' })]],
			['triage', [triaging]],
		]);
		expect(nextUp(rows, FULL)).toMatchObject({ section: 'triage', task: 'triage' });
	});

	it('answers null when nothing is left', () => {
		expect(nextUp(new Map(), FULL)).toBeNull();
	});
});

describe('rowClick', () => {
	const noteRow = (state: State): Row => ({ kind: 'note', note: paper({ state }) });

	it('does the task of a row whose note you are not in', () => {
		expect(rowClick(noteRow({ reading: 'queued', progress: 'read' }), 'claim', false)).toBe('act');
		expect(rowClick(noteRow({ reading: 'queued', progress: null }), 'reading', false)).toBe('act');
	});

	// A list that raises a dialog when you click a line in it is a list you stop clicking.
	it('opens a note in Triage instead of asking about it', () => {
		expect(rowClick(noteRow({ reading: 'untriaged', progress: null }), 'triage', false)).toBe('open');
	});

	it('triages a paper with no note, which has nothing to open', () => {
		expect(rowClick(pendingRow(), 'triage', false)).toBe('act');
	});

	it('does nothing for the note you are already in', () => {
		expect(rowClick(noteRow({ reading: 'queued', progress: 'read' }), 'claim', true)).toBe('nothing');
		expect(rowClick(noteRow({ reading: 'untriaged', progress: null }), 'triage', true)).toBe('nothing');
	});

	// Having the note open says nothing about whether you want the PDF.
	it('still opens Zotero from the note you are in', () => {
		expect(rowClick(noteRow({ reading: 'queued', progress: null }), 'reading', true)).toBe('act');
	});
});

describe('headingCoverage', () => {
	const withHeadings = (...names: string[]) =>
		({ headings: names.map((name, index) => heading(name, index)) }) as unknown as CachedMetadata;

	it('counts the papers that have the heading', () => {
		const papers = [withHeadings('Claim'), withHeadings('Claim'), withHeadings('Assessment')];
		expect(headingCoverage(papers, 'Claim')).toEqual({ found: 2, total: 3 });
	});

	// The setting is a text box, so what someone types is untrimmed and may be
	// capitalised any way at all. The note is what it is.
	it('matches loosely on case and padding, the way the stage rules do', () => {
		expect(headingCoverage([withHeadings('Claim')], '  claim ')).toEqual({ found: 1, total: 1 });
	});

	it('finds nothing in a paper with no headings, rather than failing', () => {
		expect(headingCoverage([null], 'Claim')).toEqual({ found: 0, total: 1 });
	});

	it('is empty on a vault with no papers, which is what makes the tab say nothing', () => {
		expect(headingCoverage([], 'Claim')).toEqual({ found: 0, total: 0 });
	});
});

describe('formerHeadingCount', () => {
	const withHeadings = (...names: string[]) =>
		({ headings: names.map((name, index) => heading(name, index)) }) as unknown as CachedMetadata;

	// A reinstall brings the new default, Summary, to a vault whose notes say Claim.
	it('counts the papers with Claim when none has the heading set now', () => {
		expect(formerHeadingCount([withHeadings('Claim'), withHeadings('Claim'), null], 'Summary')).toBe(2);
	});

	it('says nothing once any paper has the heading set now', () => {
		expect(formerHeadingCount([withHeadings('Claim'), withHeadings('Summary')], 'Summary')).toBe(0);
	});

	it('says nothing when the setting is Claim, however it is typed', () => {
		expect(formerHeadingCount([withHeadings('Claim')], ' claim ')).toBe(0);
	});
});

/**
 * A paper whose `reading` says something no version of this plugin wrote.
 *
 * It cannot be built as a `NoteState` any more, which is the point of the
 * split: `stateOf` is the only way in and it has nowhere to put a value it does
 * not know. These go through `noteState`, the path a real note takes, and pin
 * that such a paper is still reachable rather than invisible.
 */
describe('a reading value nothing here recognises', () => {
	const odd = (frontmatter: Record<string, unknown>) =>
		noteState({ frontmatter: { 'zotero-key': 'ABCD2345', ...frontmatter } }, file, KEY_FIELD);

	it('goes to Triage, the one place that is neither a stage it earned nor a record', () => {
		expect(taskOf(odd({ reading: 'quued' }), FULL)).toBe('triage');
	});

	it('goes to Triage whatever progress the note claims', () => {
		expect(taskOf(odd({ reading: 'quued', 'reading-progress': 'summarised' }), FULL)).toBe('triage');
	});

	// It is not a decision, so it does not belong in a record of decisions.
	it('is not counted as decided', () => {
		expect(outcomeOf(odd({ reading: 'quued' }), FULL)).toBeNull();
	});

	it('still says nothing about a note that is not a paper', () => {
		expect(taskOf(noteState({ frontmatter: { reading: 'quued' } }, file, KEY_FIELD), FULL)).toBeNull();
	});
});

describe('a promoted paper, through both of the passes it earned', () => {
	it('owes a claim first, because a claim must read above an assessment', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'read' } }), FULL)).toBe('claim');
	});

	it('owes an assessment once the claim is ticked off', () => {
		expect(taskOf(paper({ state: { reading: 'promoted', progress: 'summarised' } }), FULL)).toBe('assessment');
	});

	it('comes to rest as assessed once both are ticked off', () => {
		const done = paper({ state: { reading: 'promoted', progress: 'assessed' } });
		expect(taskOf(done, FULL)).toBeNull();
		expect(outcomeOf(done, FULL)).toBe('assessed');
		expect(settled([done], FULL)).toHaveLength(1);
	});
});

describe('TASKS announces', () => {
	// `next` speaks only for the task that leaves Obsidian, because the other
	// three answer for themselves and a second slip is noise.
	it('is false only for reading, which goes to Zotero', () => {
		expect(Object.values(TASKS).filter((task) => !task.announces).map((task) => task.task)).toEqual(['reading']);
	});
});

/**
 * What `next` works on first, which is not what the pane shows first.
 *
 * The sections are read downwards as the shape of the workflow; `next` answers
 * a different question, and answering it with the same list meant Triage almost
 * every time, because Triage is normally longer than everything else together.
 */
describe('NEXT_ORDER', () => {
	it('finishes what is started before starting something new', () => {
		expect(NEXT_ORDER).toEqual(['claim', 'assessment', 'reading', 'triage']);
	});

	it('holds every task exactly once, or one would be unreachable', () => {
		expect([...NEXT_ORDER].sort()).toEqual(STAGES.map((entry) => entry.task).sort());
	});

	// The perishable work first. A paper you read yesterday and have not
	// summarised is decaying; an untriaged paper will triage just as well in
	// March.
	it('puts the claim first and triage last, which the pane does the other way', () => {
		expect(NEXT_ORDER[0]).toBe('claim');
		expect(NEXT_ORDER[NEXT_ORDER.length - 1]).toBe('triage');
		expect(STAGES[0]?.task).toBe('triage');
	});
});

/**
 * Opening a line to write on under a heading.
 *
 * The line you land on wants a blank above and a blank below. Only the one
 * above was arranged, so what you typed came out pressed against whatever
 * followed the section: the next heading after a claim, and the managed region
 * after an assessment, which is the last heading a paper has.
 */
describe('roomUnder', () => {
	it('opens three lines when something sits straight under the heading', () => {
		expect(roomUnder(['some prose'])).toEqual({ newlines: 3, below: 0 });
	});

	// The shipped template exactly: a blank, then the next thing.
	it('opens two when the blank above is there and the one below is not', () => {
		expect(roomUnder(['', '<!--paper-trail-->'])).toEqual({ newlines: 2, below: 1 });
	});

	it('opens one when only the blank below is missing', () => {
		expect(roomUnder(['', '', '<!--paper-trail-->'])).toEqual({ newlines: 1, below: 2 });
	});

	// Arriving at the same heading twice should cost one edit, not two.
	it('opens nothing when the room is already there', () => {
		expect(roomUnder(['', '', ''])).toBeNull();
		expect(roomUnder(['', '', '', 'later prose'])).toBeNull();
	});

	// A heading at the very end of a note has no lines after it at all, and
	// should end up with exactly the room rather than a tail of blanks.
	it('opens three at the end of a note', () => {
		expect(roomUnder([])).toEqual({ newlines: 3, below: 0 });
	});

	it('counts a line of only spaces as blank, because it reads as one', () => {
		expect(roomUnder(['   ', '\t', ''])).toBeNull();
	});
});

/**
 * Writing a heading the note has not got.
 *
 * A paper is made with neither, so the first time you go to write one it has to
 * be put there. Everything from the region marker down is the plugin's, so the
 * note's own shape goes above it.
 */
describe('headingSlot', () => {
	const note = ['# A paper', '', '[Zotero](x)', '', '<!--paper-trail-->', '## Annotations', '<!--/paper-trail-->'];

	it('puts a heading above the managed region', () => {
		expect(headingSlot(note, null)).toBe(4);
	});


	// A claim must read above an assessment, whichever was written first.
	it('puts a claim above an assessment the note already has', () => {
		const withAssessment = ['# A paper', '', '## Assessment', '', 'it strains here', '', '<!--paper-trail-->'];
		expect(headingSlot(withAssessment, 'Assessment')).toBe(2);
	});

	it('ignores the heading it precedes when the note has not got it', () => {
		expect(headingSlot(note, 'Assessment')).toBe(4);
	});

	it('matches a heading whatever its level, case or padding', () => {
		expect(headingSlot(['#### assessment  ', '<!--paper-trail-->'], 'Assessment')).toBe(0);
	});

	// A note somebody has taken the region out of. Appending cannot be wrong.
	it('goes to the end when there is no region and nothing to precede', () => {
		expect(headingSlot(['# A paper', '', 'my own notes'], null)).toBe(3);
	});
});

describe('insertHeading', () => {
	it('writes the heading with a line to type on under it', () => {
		const { at, text, cursor } = insertHeading(['# A paper', '', '<!--paper-trail-->'], 'Claim', null);
		expect(at).toBe(2);
		expect(text).toBe('## Claim\n\n\n\n');
		expect(cursor).toBe(2);
	});

	// The template leaves a blank line before the region, so nothing is needed.
	it('adds a blank above it only when what it goes under has none', () => {
		expect(insertHeading(['# A paper', '[Zotero](x)', '<!--paper-trail-->'], 'Claim', null).text).toBe(
			'\n## Claim\n\n\n\n',
		);
	});

	it('moves the cursor down with the blank it added', () => {
		expect(insertHeading(['# A paper', '[Zotero](x)', '<!--paper-trail-->'], 'Claim', null).cursor).toBe(3);
	});

	it('writes the heading the setting names, trimmed', () => {
		expect(insertHeading(['<!--paper-trail-->'], '  Argument ', null).text).toContain('## Argument\n');
	});
});

/**
 * The rules asked of a state on its own, which is what a decision has: it
 * wrote the frontmatter and the metadata cache has not caught up.
 */
describe('taskFor', () => {
	it('answers exactly as taskOf does for a paper', () => {
		for (const reading of READING_ORDER) {
			for (const progress of [null, ...PROGRESS_ORDER]) {
				const state = { reading, progress };
				expect(taskFor(state, FULL), `${reading}/${progress}`).toBe(taskOf(paper({ state }), FULL));
			}
		}
	});

	it('knows a paper that has been read owes a claim', () => {
		expect(taskFor({ reading: 'queued', progress: 'read' }, FULL)).toBe('claim');
	});

	it('knows only a promoted paper is ever owed an assessment', () => {
		expect(taskFor({ reading: 'promoted', progress: 'summarised' }, FULL)).toBe('assessment');
		expect(taskFor({ reading: 'queued', progress: 'summarised' }, FULL)).toBeNull();
	});

	// The two headings are written because a paper is waiting on one. A paper
	// nobody is waiting on must not acquire a section for work not asked for.
	it('asks nothing of a paper that has been ruled out', () => {
		expect(taskFor({ reading: 'dropped', progress: null }, FULL)).toBeNull();
		expect(taskFor({ reading: 'deferred', progress: 'read' }, FULL)).toBeNull();
	});
});

describe('headingLineIn', () => {
	it('finds the heading in the note it was handed', () => {
		expect(headingLineIn(['# A paper', '', '## Claim', ''], 'Claim')).toBe(2);
	});

	it('matches the heading loosely, as the setting may be padded or cased', () => {
		expect(headingLineIn(['### claim '], '  Claim')).toBe(0);
	});

	it('is not fooled by the word appearing in prose', () => {
		expect(headingLineIn(['The claim is that', 'Claim'], 'Claim')).toBeNull();
	});

	// A comment in Zotero is written into the annotations, and one can read
	// "## Claim": taken for the note's own heading, what you wrote under it would
	// go at the next sync.
	it('never takes a heading inside the annotations for the note\'s own', () => {
		const lines = ['# A paper', '<!--paper-trail-->', '## Annotations', '> a quote ^zt-A', '', '## Claim', '<!--/paper-trail-->'];
		expect(headingLineIn(lines, 'Claim')).toBeNull();
		expect(withHeading(lines.join('\n'), 'Claim', null)).toContain('## Claim\n\n\n\n<!--paper-trail-->');
		expect(headingLineIn([...lines, '## Claim'], 'Claim')).toBe(7);
	});
});

/**
 * The note as a decision leaves it, which is where the heading now comes from.
 * It used to arrive when you first went to write under it, so a paper you were
 * told to summarise had nowhere to summarise it until you pressed the button
 * in the queue a second time.
 */
describe('withHeading', () => {
	const note = ['# A paper', '', '[Zotero](x)', '', '<!--paper-trail-->', '<!--/paper-trail-->', ''].join('\n');

	it('puts the heading above the region, where a note\'s own shape lives', () => {
		expect(withHeading(note, 'Claim', null)).toBe(
			['# A paper', '', '[Zotero](x)', '', '## Claim', '', '', '', '<!--paper-trail-->', '<!--/paper-trail-->', ''].join(
				'\n',
			),
		);
	});

	// Which is what keeps a decision from moving a modified time for nothing,
	// and what makes writing it on every decision cost nothing after the first.
	it('returns the note untouched when the heading is already there', () => {
		const once = withHeading(note, 'Claim', null);
		expect(withHeading(once, 'Claim', null)).toBe(once);
	});

	it('leaves a line to write on, so arriving at it needs no second edit', () => {
		const lines = withHeading(note, 'Claim', null).split('\n');
		const at = headingLineIn(lines, 'Claim') ?? -1;
		expect(roomUnder(lines.slice(at + 1, at + 4))).toBeNull();
	});

	it('puts a claim above an assessment the note already has', () => {
		const assessed = withHeading(note, 'Assessment', null);
		const lines = withHeading(assessed, 'Claim', 'Assessment').split('\n');
		expect(headingLineIn(lines, 'Claim')).toBeLessThan(headingLineIn(lines, 'Assessment') ?? -1);
	});

	// A note somebody has taken the region out of. Appending is the one answer
	// that cannot be wrong, and losing the heading is not an option.
	it('appends to a note with no region to go above', () => {
		expect(withHeading('# A paper\n', 'Claim', null)).toContain('## Claim');
	});
});

/**
 * The check the tick makes before it records a pass as done. Not whether what
 * you wrote is enough, which is the mistake the tick exists to undo, but
 * whether anything is there at all.
 */
describe('writtenUnder', () => {
	const note = (...body: string[]) => ['# A paper', '', '## Claim', ...body, '<!--paper-trail-->', '<!--/paper-trail-->'];

	it('sees a claim that has been written', () => {
		expect(writtenUnder(note('', 'It argues that x.', ''), 'Claim')).toBe(true);
	});

	// A claim the opening marker got joined onto is still the claim, and the line
	// with it is no place for the next heading.
	it('sees a claim the opening marker was joined onto', () => {
		const joined = ['# A paper', '', '## Claim', '', 'It argues that x.<!--paper-trail-->', '<!--/paper-trail-->'];
		expect(writtenUnder(joined, 'Claim')).toBe(true);
		expect(withHeading(joined.join('\n'), 'Assessment', null)).toContain('## Claim\n\nIt argues that x.<!--paper-trail-->');
	});

	// Which is the whole case it is for: a heading the plugin put in, with the
	// blank lines it put in under it, and nothing typed between them.
	it('sees through the blank lines the heading arrived with', () => {
		expect(writtenUnder(note('', '', ''), 'Claim')).toBe(false);
	});

	// The region opens directly under the last heading a paper has, so an
	// assessment nobody wrote would otherwise be evidenced by the annotations.
	it('does not read the managed region as the work', () => {
		const assessed = ['## Assessment', '', '<!--paper-trail-->', '## Annotations', '', '> a passage'];
		expect(writtenUnder(assessed, 'Assessment')).toBe(false);
	});

	it('stops at the next heading, so a claim is not evidenced by an assessment', () => {
		expect(writtenUnder(['## Claim', '', '## Assessment', 'It strains here.'], 'Claim')).toBe(false);
	});

	it('says no when the note has no such heading', () => {
		expect(writtenUnder(['# A paper', 'Something.'], 'Claim')).toBe(false);
	});

	// A claim you split into parts is still written, and the question above it
	// is no longer asked.
	it('counts a deeper heading as part of the section', () => {
		expect(writtenUnder(note('', '### In short', '', 'It argues that x.', ''), 'Claim')).toBe(true);
		expect(questionLine(note('', '### In short', ''), 'Claim')).toBeNull();
	});

	it('stops at a heading of a higher level, as at one of its own', () => {
		expect(writtenUnder(['### Claim', '', '## Notes', 'Something else.'], 'Claim')).toBe(false);
	});

	it('matches the heading as loosely as everything else does', () => {
		expect(writtenUnder(['### claim ', 'It argues that x.'], 'Claim')).toBe(true);
	});
});

/**
 * A prompt written into the paper, with Write prompts into notes on: put in
 * with its heading, never counted as the work, and found again for live
 * preview to draw or hide.
 */
describe('written prompts', () => {
	const note = ['# A paper', '', '[Zotero](x)', '', '<!--paper-trail-->', '<!--/paper-trail-->', ''].join('\n');

	it('goes in under its heading, with the cursor below it', () => {
		const lines = note.split('\n');
		const { text, cursor } = insertHeading(lines, 'Claim', null, 'What does it argue?');
		expect(text).toBe('## Claim\n\n<!-- What does it argue? -->\n\n\n\n');
		expect(text.split('\n')[cursor]).toBe('');
		expect(text.split('\n')[cursor - 2]).toBe('<!-- What does it argue? -->');
	});

	it('goes in as before when there is no prompt to write', () => {
		expect(insertHeading(note.split('\n'), 'Claim', null, '').text).toBe('## Claim\n\n\n\n');
	});

	// A comment that closed early would leave the rest of the prompt as text.
	it('cannot be closed early by its own words', () => {
		expect(insertHeading([], 'Claim', null, 'A --> B').text).toContain('<!-- A -- > B -->');
	});

	it('is not the work: a section with only the prompt in it is empty', () => {
		const lines = withHeading(note, 'Claim', null, 'What does it argue?').split('\n');
		expect(writtenUnder(lines, 'Claim')).toBe(false);
		expect(writtenPrompt(lines, 'Claim')).toMatchObject({ text: 'What does it argue?', written: false, blankAfter: true });
		// Drawn from the comment, so the question is not drawn a second time.
		expect(questionLine(lines, 'Claim')).toBeNull();
	});

	it('sees what is written under it', () => {
		const lines = ['## Claim', '', '<!-- What does it argue? -->', '', 'It argues that x.', '', '<!--paper-trail-->', '<!--/paper-trail-->'];
		expect(writtenUnder(lines, 'Claim')).toBe(true);
		expect(writtenPrompt(lines, 'Claim')).toEqual({ start: 2, end: 2, text: 'What does it argue?', written: true, blankAfter: true, blankBefore: true , style: 'html' });
	});

	// The region's markers are comments too, and the one thing never to treat
	// as a prompt: hiding one would hide where the annotations start.
	it('is never one of the region markers', () => {
		expect(writtenPrompt(['## Assessment', '', '<!--paper-trail-->', '## Annotations', '<!--/paper-trail-->'], 'Assessment')).toBeNull();
		expect(writtenPrompt(['## Assessment', '<!-- a prompt', '<!--paper-trail--> -->'], 'Assessment')).toBeNull();
	});

	// A prompt typed over several lines in the settings would otherwise put the
	// cursor inside the comment, and what you type into it.
	it('goes in on one line, whatever lines the prompt was typed over', () => {
		const { text, cursor } = insertHeading([], 'Claim', null, 'Line one\n\nLine two');
		const lines = text.split('\n');
		expect(lines[2]).toBe('<!-- Line one Line two -->');
		expect(lines[cursor]).toBe('');
		expect(cursor).toBeGreaterThan(2);
	});

	it('is not an indented code line', () => {
		expect(writtenPrompt(['## Claim', '', '    <!-- code -->', ''], 'Claim')).toBeNull();
		expect(writtenPrompt(['## Claim', '', '   <!-- a prompt -->', ''], 'Claim')).toMatchObject({ text: 'a prompt' });
	});

	it('is the comment as the note has it, words changed or not', () => {
		const lines = ['## Claim', '<!-- My own', '     question -->', 'It argues that x.'];
		expect(writtenPrompt(lines, 'Claim')).toEqual({ start: 1, end: 2, text: 'My own question', written: true, blankAfter: false, blankBefore: false , style: 'html' });
	});
});

/**
 * The two lists under the stages. A deferral is a promise with a condition on
 * it, so it is not filed with the papers you are done with.
 */
describe('parked and settled', () => {
	const at = (reading: Reading, progress: Progress | null, decided: string) =>
		paper({ state: { reading, progress }, decided, title: `${reading} ${decided}` });

	const notes = [
		at('deferred', null, '2026-01-02'),
		at('dropped', null, '2026-01-03'),
		at('queued', 'summarised', '2026-01-04'),
		at('promoted', 'assessed', '2026-01-05'),
		at('deferred', 'read', '2026-01-06'),
	];

	it('keeps every deferral out of the record', () => {
		expect(settled(notes, FULL).map((entry) => entry.reading)).not.toContain('deferred');
	});

	it('holds only deferrals', () => {
		expect(parked(notes, FULL).every((entry) => entry.reading === 'deferred')).toBe(true);
		expect(parked(notes, FULL)).toHaveLength(2);
	});

	// Or a paper would be in one section or in neither, which is the bug that
	// made a settled paper vanish once already.
	it('between them account for every paper at rest, exactly once', () => {
		expect(parked(notes, FULL).length + settled(notes, FULL).length).toBe(notes.length);
	});

	it('reads newest first, like the record it is beside', () => {
		expect(parked(notes, FULL).map((entry) => entry.note.decided)).toEqual(['2026-01-06', '2026-01-02']);
	});

	it('says nothing about a paper still waiting on something', () => {
		expect(parked([at('promoted', 'read', '2026-01-07')], FULL)).toHaveLength(0);
	});
});

describe('decidedWords', () => {
	it('says the state, when it was reached, and why', () => {
		const deferred = paper({ state: { reading: 'deferred', progress: null }, decided: '2026-09-20', reason: 'After my exams' });
		expect(decidedWords(deferred)).toBe('Deferred on 2026-09-20 · After my exams');
	});

	it('leaves out what it was not given', () => {
		expect(decidedWords(paper({ state: { reading: 'queued', progress: 'assessed' }, decided: '2026-09-20' }))).toBe(
			'Assessed on 2026-09-20',
		);
		expect(decidedWords(paper({ state: { reading: 'dropped', progress: null }, reason: 'Off topic' }))).toBe(
			'Dropped · Off topic',
		);
	});
});

describe('statusWords', () => {
	// The condition is the one thing about a deferral the pill cannot show, and
	// the sentence it replaces only said where to go and look for it.
	it('gives a deferral’s condition, in the words its row uses', () => {
		const deferred = paper({ state: { reading: 'deferred', progress: null }, decided: '2026-09-20', reason: 'After my exams' });
		expect(statusWords(deferred, FULL)).toBe(decidedWords(deferred));
		expect(statusWords(deferred, FULL)).toContain('After my exams');
	});

	it('gives why a paper was dropped', () => {
		expect(statusWords(paper({ state: { reading: 'dropped', progress: null }, reason: 'Off topic' }), FULL)).toContain(
			'Off topic',
		);
	});

	it('says where a paper with no reason stands', () => {
		expect(statusWords(paper({ state: { reading: 'queued', progress: null }, decided: '2026-09-20' }), FULL)).toBe(
			'Queued, and waiting to be read.',
		);
	});

	// The landing opens with the word, so putting the word in front said it twice.
	it('says each word once', () => {
		for (const reading of READING_ORDER) {
			for (const progress of [null, ...PROGRESS_ORDER]) {
				const state = { reading, progress };
				const words = statusWords(paper({ state }), FULL);
				expect(words.startsWith(`${label(state)}.`) || words.startsWith(`${label(state)},`), words).toBe(true);
				expect(words.indexOf(label(state), 1), words).toBe(-1);
			}
		}
	});
});

describe('questionLine', () => {
	const note = ['# A paper', '', '[Zotero](x)', '', '<!--paper-trail-->', '<!--/paper-trail-->', ''].join('\n');

	// The one that matters: the question sits on the line you are about to
	// type on, which is the line the pencil leaves the cursor on.
	it('draws on the line the pencil puts the cursor on', () => {
		const lines = withHeading(note, 'Claim', null).split('\n');
		const heading = headingLineIn(lines, 'Claim') ?? -1;
		expect(questionLine(lines, 'Claim')).toBe(heading + 2);
	});

	it('uses the line directly under the heading when that is all the room there is', () => {
		expect(questionLine(['## Claim', '', '<!--paper-trail-->'], 'Claim')).toBe(1);
	});

	// A question over its own answer is what took the prompts out of the
	// template in the first place.
	it('draws nothing once anything is written', () => {
		expect(questionLine(['## Claim', '', 'It argues that x.', ''], 'Claim')).toBeNull();
	});

	it('draws nothing where there is no empty line to draw on', () => {
		expect(questionLine(['## Claim', '<!--paper-trail-->'], 'Claim')).toBeNull();
	});

	it('draws nothing for a heading the note does not have', () => {
		expect(questionLine(['# A paper', ''], 'Claim')).toBeNull();
	});
});

/**
 * A deferral that comes back. The note keeps saying deferred; the queue reads
 * the date and the other paper and puts it back in the stage it returns to.
 */
describe('a deferral coming back', () => {
	const TODAY = '2026-09-24';
	const parkedPaper = (over: Partial<NoteState> = {}) =>
		paper({ path: 'b.md', key: 'BBBB2345', state: { reading: 'deferred', progress: null }, ...over });
	const other = (state: NoteState['state']) => paper({ path: 'a.md', key: 'AAAA2345', state });
	const none = () => undefined;

	it('comes back on its date, and not before', () => {
		expect(isDue(parkedPaper({ until: '2026-09-25' }), TODAY, none)).toBe(false);
		expect(isDue(parkedPaper({ until: '2026-09-24' }), TODAY, none)).toBe(true);
		expect(isDue(parkedPaper({ until: '2026-01-01' }), TODAY, none)).toBe(true);
	});

	it('comes back once the paper it waits for has been read, however far', () => {
		for (const progress of ['read', 'summarised', 'assessed'] as const) {
			const found = other({ reading: 'queued', progress });
			expect(isDue(parkedPaper({ after: 'AAAA2345' }), TODAY, () => found), progress).toBe(true);
		}
	});

	// It will never be read, so there is nothing left to wait for.
	it('comes back when the paper it waits for is dropped', () => {
		const found = other({ reading: 'dropped', progress: null });
		expect(isDue(parkedPaper({ after: 'AAAA2345' }), TODAY, () => found)).toBe(true);
	});

	it('keeps waiting while that paper is unread, parked, or has no note', () => {
		for (const reading of ['untriaged', 'queued', 'deferred'] as const) {
			const found = other({ reading, progress: null });
			expect(isDue(parkedPaper({ after: 'AAAA2345' }), TODAY, () => found), reading).toBe(false);
		}
		expect(isDue(parkedPaper({ after: 'AAAA2345' }), TODAY, none)).toBe(false);
	});

	it('comes back on whichever happens first', () => {
		const unreadOther = other({ reading: 'queued', progress: null });
		expect(isDue(parkedPaper({ until: '2026-01-01', after: 'AAAA2345' }), TODAY, () => unreadOther)).toBe(true);
	});

	// Every 1.0 deferral, and the honest someday.
	it('never comes back with neither', () => {
		expect(isDue(parkedPaper(), TODAY, none)).toBe(false);
	});

	it('only ever brings back a deferral', () => {
		expect(isDue(paper({ state: { reading: 'dropped', progress: null }, until: '2026-01-01' }), TODAY, none)).toBe(false);
	});

	it('returns a paper you had read to Claim, and anything else to Reading', () => {
		expect(returnsTo('read', FULL)).toBe('claim');
		expect(returnsTo(null, FULL)).toBe('reading');
		expect(returnsTo('summarised', FULL)).toBe('reading');
	});

	it('is marked due across the vault, looking the other paper up by its key', () => {
		const read = other({ reading: 'queued', progress: 'read' });
		const waiting = parkedPaper({ after: 'AAAA2345' });
		const marked = markDue([read, waiting], TODAY);
		expect(marked.find((note) => note.path === 'b.md')?.due).toBe(true);
		expect(marked.find((note) => note.path === 'a.md')?.due).toBe(false);
	});

	it('is outstanding again once due, in the stage it returns to', () => {
		expect(taskOf(parkedPaper({ due: true }), FULL)).toBe('reading');
		expect(taskOf(parkedPaper({ due: true, state: { reading: 'deferred', progress: 'read' } }), FULL)).toBe('claim');
		expect(taskOf(parkedPaper(), FULL)).toBeNull();
	});

	// Out of Deferred, and not counted as settled, because it is back.
	it('leaves Deferred and the record once due', () => {
		const back = parkedPaper({ due: true });
		expect(outcomeOf(back, FULL)).toBeNull();
		expect(parked([back], FULL)).toHaveLength(0);
		expect(settled([back], FULL)).toHaveLength(0);
		expect(parked([parkedPaper()], FULL)).toHaveLength(1);
	});

	it('is drawn in its stage like any other paper there', () => {
		const rows = rowsByStage([parkedPaper({ due: true })], [], wf(false));
		expect(rows.get('reading')?.map(rowTitle)).toEqual(['A paper']);
	});
});

describe('unread', () => {
	const pending = (key: string): Row => ({ kind: 'pending', item: { key, title: key, abstract: null, venue: null, year: null, added: '', triage: false } });
	const noted = (key: string, task: 'reading' | 'claim'): Row => ({
		kind: 'note',
		note: paper({ key, title: key, state: { reading: 'queued', progress: task === 'claim' ? 'read' : null } }),
	});

	it('offers what is still unread, with or without a note', () => {
		const rows = new Map([['reading', [pending('PEND2345'), noted('NOTE2345', 'reading')]]]) as Map<Task, Row[]>;
		expect(unread(rows, null).map((entry) => entry.key)).toEqual(['PEND2345', 'NOTE2345']);
	});

	it('leaves out the paper being deferred, and anything already read', () => {
		const rows = new Map<Task, Row[]>([
			['reading', [pending('SELF2345'), pending('PEND2345')]],
			['claim', [noted('READ2345', 'claim')]],
		]);
		expect(unread(rows, 'SELF2345').map((entry) => entry.key)).toEqual(['PEND2345']);
	});
});

describe('trailOf', () => {
	const row = (state: State, over: Partial<NoteState> = {}): Row => ({ kind: 'note', note: paper({ state, ...over }) });
	const shape = (steps: ReturnType<typeof trailOf>) => steps?.map((step) => `${step.pass}:${step.at}`);

	it('draws none for a row in Triage, because triage is a gate and not a pass', () => {
		const triaging: Row = {
			kind: 'pending',
			item: { key: 'AAAA1111', title: 'A', abstract: null, venue: null, year: null, added: '2026-01-01', triage: true },
		};
		expect(trailOf(row({ reading: 'untriaged', progress: null }), 'triage', FULL)).toBeNull();
		expect(trailOf(triaging, 'triage', FULL)).toBeNull();
	});

	it('starts every trail at Read, whether the paper came through triage or not', () => {
		expect(shape(trailOf(pendingRow(), 'reading', FULL))).toEqual(['reading:now', 'claim:left']);
		expect(shape(trailOf(row({ reading: 'queued', progress: null }), 'reading', FULL))).toEqual(['reading:now', 'claim:left']);
	});

	it('marks what is done, where the paper is, and what is left', () => {
		expect(shape(trailOf(row({ reading: 'queued', progress: 'read' }), 'claim', FULL))).toEqual(['reading:done', 'claim:now']);
	});

	it('shows an assessment only once the paper is promoted', () => {
		expect(shape(trailOf(row({ reading: 'promoted', progress: 'read' }), 'claim', FULL))).toEqual([
			'reading:done',
			'claim:now',
			'assessment:left',
		]);
		expect(shape(trailOf(row({ reading: 'promoted', progress: 'summarised' }), 'assessment', FULL))).toEqual([
			'reading:done',
			'claim:done',
			'assessment:now',
		]);
	});

	it('leaves the claim off where no pass is written, unless the paper still owes one', () => {
		const none: Workflow = { triage: false, passes: 'none' };
		expect(shape(trailOf(row({ reading: 'queued', progress: null }), 'reading', none))).toEqual(['reading:now']);
		expect(shape(trailOf(row({ reading: 'promoted', progress: 'read' }), 'claim', none))).toEqual([
			'reading:done',
			'claim:now',
			'assessment:left',
		]);
	});
});

describe('trailWords', () => {
	it('says what is done, what is now and what is left, by the section names', () => {
		expect(
			trailWords([
				{ pass: 'reading', at: 'done' },
				{ pass: 'claim', at: 'now' },
				{ pass: 'assessment', at: 'left' },
			]),
		).toBe('Done: Read. Now: Write summary. Still to come: Write assessment.');
	});

	it('says when the step is the last one', () => {
		expect(trailWords([{ pass: 'reading', at: 'now' }])).toBe('Now: Read. This is the last step.');
	});
});

describe('placeWord', () => {
	const at = (reading: Reading, progress: Progress | null, due = false, workflow: Workflow = FULL) =>
		placeWord({ reading, progress }, due, workflow);

	it('names the section a paper waits in', () => {
		expect(at('untriaged', null)).toBe('Triage');
		expect(at('queued', null)).toBe('Read');
		expect(at('queued', 'read')).toBe('Write summary');
		expect(at('promoted', 'read')).toBe('Write summary');
		expect(at('promoted', 'summarised')).toBe('Write assessment');
	});

	it('says how a paper ended once nothing is left', () => {
		expect(at('queued', 'summarised')).toBe('Summarised');
		expect(at('promoted', 'assessed')).toBe('Assessed');
		expect(at('queued', 'read', false, { triage: false, passes: 'none' })).toBe('Finished reading');
		expect(at('deferred', null)).toBe('Deferred');
		expect(at('dropped', 'read')).toBe('Dropped');
	});

	it('puts a deferral that has come back in the section it came back to', () => {
		expect(at('deferred', null, true)).toBe('Read');
		expect(at('deferred', 'read', true)).toBe('Write summary');
	});

	it('never says the stored word for a paper in a section', () => {
		expect(at('queued', null)).not.toBe(label({ reading: 'queued', progress: null }));
	});
});

describe('badgeOf', () => {
	it('draws a waiting paper with its section and its row\'s trail', () => {
		const badge = badgeOf(paper({ state: { reading: 'queued', progress: 'read' } }), FULL);
		expect(badge).toEqual({
			word: 'Write summary',
			trail: [
				{ pass: 'reading', at: 'done' },
				{ pass: 'claim', at: 'now' },
			],
		});
	});

	it('draws a paper in Triage without a trail', () => {
		expect(badgeOf(paper(), FULL)).toEqual({ word: 'Triage', trail: null });
	});

	it('draws a filed paper with its outcome and no trail', () => {
		const state: State = { reading: 'queued', progress: 'summarised' };
		expect(badgeOf(paper({ state }), FULL)).toEqual({ word: 'Summarised', trail: null });
	});

	it('draws a paper filed as read as finished, so it never looks like the Read section', () => {
		const badge = badgeOf(paper({ state: { reading: 'queued', progress: 'read' } }), { triage: false, passes: 'none' });
		expect(badge).toEqual({ word: 'Finished reading', trail: null });
	});

	it('draws a deferral that has come back in its section', () => {
		const state: State = { reading: 'deferred', progress: 'read' };
		expect(badgeOf(paper({ state, due: true }), FULL)).toEqual({
			word: 'Write summary',
			trail: [
				{ pass: 'reading', at: 'done' },
				{ pass: 'claim', at: 'now' },
			],
		});
	});
});

describe('startsShut', () => {
	const row = (key: string): Row => ({ kind: 'pending', item: { key, title: key, abstract: null, venue: null, year: null, added: '', triage: true } });

	it('folds Triage when another stage has papers waiting', () => {
		const rows = new Map<Task, Row[]>([['triage', [row('A')]], ['reading', [row('B')]]]);
		expect(startsShut('triage', rows)).toBe(true);
	});

	// A new queue whose sources go to Triage first would otherwise be one
	// folded line with nothing else.
	it('leaves Triage open when it is all there is', () => {
		const rows = new Map<Task, Row[]>([['triage', [row('A')]], ['reading', []], ['claim', []]]);
		expect(startsShut('triage', rows)).toBe(false);
	});

	it('never folds another stage', () => {
		const rows = new Map<Task, Row[]>([['triage', [row('A')]], ['reading', [row('B')]], ['claim', [row('C')]]]);
		expect(['reading', 'claim', 'assessment'].map((task) => startsShut(task as Task, rows))).toEqual([false, false, false]);
	});
});

describe('canPrioritise', () => {
	it('offers the top in every section but Triage', () => {
		const row: Row = { kind: 'note', note: paper() };
		expect((['triage', 'reading', 'claim', 'assessment'] as const).map((task) => canPrioritise(task, row))).toEqual([false, true, true, true]);
	});

	it('does not offer it on a note whose reading-priority somebody else wrote', () => {
		expect(canPrioritise('reading', { kind: 'note', note: paper({ priorityOurs: false }) })).toBe(false);
	});
});

describe('asideOf', () => {
	const note: Row = { kind: 'note', note: paper() };
	const pending: Row = { kind: 'pending', item: { key: 'P', title: 'P', abstract: null, venue: null, year: null, added: '', triage: false } };

	it('offers a paper in Read its note, and one without a note a new one', () => {
		expect(asideOf('reading', note)).toBe('open-note');
		expect(asideOf('reading', pending)).toBe('make-note');
	});

	it('offers a paper in a written pass its PDF', () => {
		expect(asideOf('claim', note)).toBe('open-pdf');
		expect(asideOf('assessment', note)).toBe('open-pdf');
	});

	it('offers no PDF on a note that names no Zotero item', () => {
		expect(asideOf('claim', { kind: 'note', note: paper({ key: null }) })).toBeNull();
	});

	it('offers nothing in Triage, where the row already opens the paper', () => {
		expect(asideOf('triage', note)).toBeNull();
		expect(asideOf('triage', pending)).toBeNull();
	});
});

describe('prompts as Obsidian comments', () => {
	const prompt = { words: 'What does it argue?', style: 'obsidian' } as const;

	it('writes the prompt between %% marks, with the cursor below it', () => {
		const { text, cursor } = insertHeading([], 'Claim', null, prompt);
		expect(text).toBe('## Claim\n\n%% What does it argue? %%\n\n\n\n');
		expect(text.split('\n')[cursor]).toBe('');
		expect(cursor).toBe(4);
	});

	it('breaks up %% in the words, which would end the comment', () => {
		expect(insertHeading([], 'Claim', null, { words: 'A %% B', style: 'obsidian' }).text).toContain('%% A % % B %%');
	});

	// Breaking up pairs alone left one standing in three: `5%%%` became
	// `5% %%`, which ended the comment and opened one to the end of the note.
	it('leaves no %% standing in a longer run of them', () => {
		for (const words of ['Is 5%%% ok', 'A %%%% B', '%%%', 'ends in %']) {
			const line = insertHeading([], 'Claim', null, { words, style: 'obsidian' }).text.split('\n').find((l) => l.startsWith('%%')) ?? '';
			expect(line.startsWith('%% ') && line.endsWith(' %%')).toBe(true);
			expect(line.slice(2, -2)).not.toContain('%%');
		}
	});

	it('still writes an HTML comment for a plain string', () => {
		expect(insertHeading([], 'Claim', null, 'Why?').text).toContain('<!-- Why? -->');
	});

	it('finds a %% comment under the heading as the prompt, not as an answer', () => {
		const lines = ['## Claim', '', '%% What does it argue? %%', '', ''];
		expect(writtenPrompt(lines, 'Claim')).toMatchObject({ start: 2, end: 2, text: 'What does it argue?', style: 'obsidian', written: false });
		expect(writtenUnder(lines, 'Claim')).toBe(false);
		// No question is drawn over a prompt already written there.
		expect(questionLine(lines, 'Claim')).toBeNull();
	});

	it('finds one over several lines', () => {
		expect(writtenPrompt(['## Claim', '%% one', 'two %%', ''], 'Claim')).toMatchObject({ start: 1, end: 2, text: 'one two' });
	});

	it('takes text after the comment as written, and an empty comment as no prompt', () => {
		expect(writtenPrompt(['## Claim', '%% a %% and more', ''], 'Claim')).toBeNull();
		expect(writtenPrompt(['## Claim', '%%  %%', ''], 'Claim')).toBeNull();
	});
});
