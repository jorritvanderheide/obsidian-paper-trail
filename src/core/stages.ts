// Which stage of the workflow a note is waiting at. Pure, so the rules that
// decide what shows up on the homepage are testable and written down once.
//
// This describes state, never a sequence. Nothing here stops a paper going
// straight to written up, because research reading is not a pipeline and a UI
// that pretends otherwise just produces false states.

import type { CachedMetadata } from 'obsidian';
import { isPaper, isRegionStart, REGION_END, REGION_START, regionRange, regionStart } from './paper-note';
import { deferralOf, iconOf, priorityIsOurs, priorityOf, label, landing, offList, recordOf, stateOf, type Outcome, type Progress, type State, type Workflow } from './triage';
import type { Pending } from './pending';

/** Everything the rules need, read from Obsidian's metadata cache. */
export interface NoteState {
	path: string;
	title: string;
	/** Whether the note names a Zotero item, which is what makes it a paper. */
	isPaper: boolean;
	/**
	 * The Zotero item this note is for, or null when it is not a paper.
	 *
	 * Here so the queue can subtract what the vault already has from what Zotero
	 * holds. Without it, working out what is pending would mean reading every
	 * note's frontmatter a second time.
	 */
	key: string | null;
	/** Where the paper is: what it earns, and how far you have got. */
	state: State;
	/** Creation time, so a backlog drains in the order things arrived. */
	created: number;
	/**
	 * What you said when you parked or dropped it, or null.
	 *
	 * The Deferred and Filed rows read it. It is the whole reason the Deferred
	 * list is worth drawing: a deferral is a promise with a condition on it, and
	 * a row saying only the title is a promise with the condition left off. On a
	 * dropped paper it is why you ruled it out, which is what year four asks.
	 */
	reason: string | null;
	/**
	 * When a deferral comes back, as an ISO date, or null.
	 */
	until: string | null;
	/** The Zotero key of the paper a deferral waits for, or null. */
	after: string | null;
	/** Whether you moved it to the top of its section (`reading-priority`). */
	priority: boolean;
	/** Whether `reading-priority` is free for Paper Trail to write, rather than a property of somebody else's. */
	priorityOurs: boolean;
	/**
	 * Whether a deferral has come back: its date has arrived, or the paper it
	 * was waiting for has been read or dropped.
	 *
	 * Worked out across the whole vault by `markDue`, because the second needs
	 * another paper's state. A note read on its own starts not due, which is
	 * what it is until something has looked.
	 */
	due: boolean;
	/**
	 * The `reading-date` property, or null when the note has none.
	 *
	 * Only the settled list reads it. A backlog is ordered by when a paper
	 * arrived, because that is what makes it a queue; a record is ordered by
	 * when you decided, because that is what makes it a record.
	 */
	decided: string | null;
}

/**
 * What a paper is waiting on.
 *
 * Four of them for Keshav's three passes, because his second pass ends in a
 * test rather than a document: "you should be able to summarize the main
 * thrust of the paper, with supporting evidence, to someone else". Reading the
 * paper and being able to say what it argues are halves of one pass, and
 * writing the summary down is this plugin's own addition to it.
 */
export type Task = 'triage' | 'claim' | 'reading' | 'assessment';

/**
 * The order a paper passes through them, which is the order the queue is read
 * downwards. `next` has an order of its own, below.
 *
 * Not ordered by what each one costs, which would put Claim above Reading. The
 * sidebar is read downwards as the shape of the workflow, and a section that
 * comes after Reading in every explanation and before it on screen is a puzzle
 * to solve rather than a list to read.
 *
 * Declaration order on the type above is not it, and cannot be: that order is
 * arbitrary and nothing can depend on it. This is the one that is meant.
 */
const ORDER: readonly Task[] = ['triage', 'reading', 'claim', 'assessment'];

/**
 * The order `next` works in, which is not the order the queue is read in.
 *
 * Two different questions, so two lists. The sections are read downwards as
 * the shape of the workflow, so Triage is first. Walking that order, `next`
 * would offer Triage almost every time, because Triage is normally longer than
 * everything else put together, and a claim you owed from this morning would
 * queue behind four hundred papers you have never opened.
 *
 * Finish what is started. An untriaged paper is stable: it will triage just as
 * well in March. A paper you read yesterday and have not summarised is
 * perishable, and Keshav's test for the second pass, that you can say what it
 * argues, is exactly the thing that decays. So the cheapest work that is also
 * the most urgent comes first, and starting something new comes last.
 */
export const NEXT_ORDER: readonly Task[] = ['claim', 'assessment', 'reading', 'triage'];

/**
 * Whether a row can be moved to the top of its section. Not in Triage, where
 * deciding about a paper takes seconds anyway, and not on a note whose
 * `reading-priority` somebody else wrote.
 */
export function canPrioritise(task: Task, row: Row): boolean {
	return task !== 'triage' && (row.kind === 'pending' || row.note.priorityOurs);
}

/** The other place a paper's work can happen, which a row's menu offers beside its own. */
export type Aside = 'make-note' | 'open-note' | 'open-pdf';

/**
 * What a row's menu offers besides the row's own step: the other half of the
 * paper, for the pass that happens in one place and is helped by the other.
 *
 * A row in Read goes to Zotero, so its menu offers the note, for notes taken
 * while reading. A paper with no note is offered one, written the way Add
 * paper from Zotero writes it, so it decides nothing and stays in Read.
 *
 * A row in a written pass goes to the note, so its menu offers the PDF, for
 * going back to the paper while you write. Not on a note that names no Zotero
 * item, which has no PDF to go to.
 */
export function asideOf(task: Task, row: Row): Aside | null {
	if (task === 'reading') return row.kind === 'pending' ? 'make-note' : 'open-note';
	if ((task === 'claim' || task === 'assessment') && rowKey(row) !== null) return 'open-pdf';
	return null;
}

/**
 * Whether a stage starts folded when the pane opens, until you open it.
 *
 * Triage, unless it is the only stage with papers in it. It is the work that
 * keeps longest, which is why Next offers it last, and often the biggest
 * pile, so drawn open it would take rows from the work that goes stale. It
 * still shows its count. Open when it is all there is, because a new queue
 * whose sources go to Triage first would otherwise be one folded line.
 */
export function startsShut(task: Task, rows: ReadonlyMap<Task, readonly Row[]>): boolean {
	if (task !== 'triage') return false;
	return [...rows].some(([other, list]) => other !== 'triage' && list.length > 0);
}

/**
 * The stage the pane shows alone, at its full height, or null for all of them.
 *
 * The one you asked for, by the line that stands in for the papers a stage
 * has no room for, while it has papers. Finishing its last one gives the pane
 * back to every stage: one empty stage with a way back would be a dead end,
 * and the same stage filling up next week would open on a view you left.
 *
 * Not while the search is open either, typed in or not. A search is for one
 * paper wherever it is, and narrowing it to the stage you happened to be in
 * is a search that fails without saying so.
 */
export function stageAlone(asked: Task | null, searching: boolean, rows: ReadonlyMap<Task, readonly Row[]>): Task | null {
	if (asked === null || searching) return null;
	return (rows.get(asked) ?? []).length > 0 ? asked : null;
}

/**
 * Everything one task is: the section it heads in the queue, and the work it
 * is asking for.
 *
 * One table, because a task and its section are one per one. A separate list
 * of stages would be two words for one idea and two places to add a task to.
 *
 * That they coincide is the point rather than an accident. Reading and the
 * claim are one of Keshav's passes, and still not one section: a section is
 * named for what the papers in it are waiting on, and a paper that has been
 * read and not summarised is not waiting on reading. Sharing one would mean
 * finishing a paper moves nothing, renames nothing and changes no count, so
 * the one action that ends an hour of work would look like it had failed.
 */
export interface TaskDefinition {
	/** Which task this is, so an entry taken out of the table still knows. */
	task: Task;
	/**
	 * The section heading in the queue, as the next thing to do with its papers.
	 *
	 * Verbs, because a section is a to-do list: "Claim" read as a thing you
	 * were claiming, and not as the claim you still had to write. The two written
	 * passes share "Write", because they are the same work under two headings.
	 */
	label: string;
	/** The task as an icon, at the head of its section. */
	stageIcon: string;
	/** What the section is for, as a tooltip on its header. */
	hint: string;
	/** The button that takes you to the work, and the tooltip on its icon. */
	action: string;
	/**
	 * The same action as an icon, for a queue row.
	 *
	 * A row in a sidebar has no width to spare: "Open in Zotero" is a hundred
	 * points of label that cannot shrink. The label survives as the tooltip and
	 * as what a screen reader reads.
	 *
	 * Every task has one, and that is load-bearing rather than tidy. The row
	 * click does the same thing as the button, so the icon is what says in
	 * advance where the click will take you: Zotero from a reading row, a
	 * heading in the note from the two that are written. A task without one
	 * would be a section whose rows went somewhere you had to try them to learn.
	 */
	icon: string;
	/**
	 * A second button, for the three tasks whose end the plugin cannot see.
	 *
	 * Only triage ends by itself, because deciding is the whole of it. Reading
	 * happens in Zotero over days and changes nothing here; a claim and an
	 * assessment are prose you write. Calling a pass finished when anything
	 * appears under its heading would let one character count, so the row would
	 * leave mid-sentence, and a note to yourself under a heading would be taken
	 * for the work. Saying when you are done is one press, and it is a press you
	 * can mean.
	 *
	 * What reading opens is a question rather than a single outcome, because the
	 * end of a second pass has four answers and picking one for the reader would
	 * be the same mistake in a smaller place. The other two are a tick.
	 */
	done?: string;
	/** The `done` button as an icon, for the same reason the action has one. */
	doneIcon?: string;
	/**
	 * Whether the action is worth offering from inside the note it concerns.
	 *
	 * A claim or an assessment is written by typing into the note, so the action
	 * is "open this note", which from inside that note is an offer to do
	 * nothing. The others go somewhere or ask something.
	 */
	inNote: boolean;
	/**
	 * Whether acting on this task shows you, in Obsidian, which paper it was.
	 *
	 * `next` chooses for you, so it says what it picked. That is worth a notice
	 * only where nothing else answers: triage opens a dialog with the title on
	 * it, and a claim or an assessment puts the cursor in the note and names the
	 * work, so a slip announcing the same paper a beat earlier is the second of
	 * two notices for one keypress. Reading is the one that leaves for Zotero,
	 * which may not even be running, so nothing here would say anything at all.
	 */
	announces: boolean;
}

export const TASKS: Record<Task, TaskDefinition> = {
	triage: {
		task: 'triage',
		label: 'Triage',
		stageIcon: 'scan-eye',
		hint: "New in Zotero, and not decided on yet. Twenty seconds on the abstract, or eight minutes if it's worth it.",
		action: 'Triage',
		icon: 'scan-eye',
		inNote: true,
		announces: true,
	},
	reading: {
		task: 'reading',
		label: 'Read',
		stageIcon: 'book-open',
		hint: "Worth an hour of reading, in Zotero, where your annotations go. Tick it off when you're done, and say what came of it.",
		action: 'Open in Zotero',
		icon: 'external-link',
		done: 'Finished reading…',
		doneIcon: 'check',
		inNote: true,
		announces: false,
	},
	// Called the summary wherever you can read it, and the claim in the code and
	// in what is stored (`passes: claim`, `claimHeading`), which is the name it
	// had when those were first written and is not worth a migration.
	claim: {
		task: 'claim',
		label: 'Write summary',
		stageIcon: 'pencil',
		hint: 'Read, but not summarised yet. Write what the paper argues and why, then tick it off.',
		action: 'Write the summary',
		icon: 'pencil',
		done: 'Summary written',
		doneIcon: 'check',
		inNote: false,
		announces: true,
	},
	assessment: {
		task: 'assessment',
		label: 'Write assessment',
		stageIcon: 'book-open-check',
		hint: 'You said this one is worth assessing. Argue with it under the heading, then tick it off.',
		action: 'Write the assessment',
		// The same mark as the claim, because it is the same verb: put the cursor
		// under a heading and write. Which heading is what the section says.
		icon: 'pencil',
		done: 'Assessment written',
		doneIcon: 'check',
		inNote: false,
		announces: true,
	},
};

/** Every section, in the order a paper passes through them. */
export const STAGES: TaskDefinition[] = ORDER.map((task) => TASKS[task]);

/** A deferral, so the Deferred section is named and drawn as the state is. */
const DEFERRED: State = { reading: 'deferred', progress: null };

/**
 * The two sections under the stages, for the papers nothing is outstanding
 * for: what `parked` and `settled` return. Named here with the stages, so all
 * six sections are defined in one place.
 */
export const RESTING: Record<'deferred' | 'filed', { label: string; icon: string; hint: string }> = {
	deferred: {
		label: label(DEFERRED),
		// The same mark the chooser puts on a deferral and the pill shows on the
		// note, so a parked paper looks like itself wherever you meet it.
		icon: iconOf(DEFERRED),
		hint: 'Papers you deferred, each with the condition you gave. Right-click one to pick it back up.',
	},
	filed: {
		label: 'Filed',
		// A box things go into when they are done with, which is what this is.
		// Not a tick: that is one outcome of the three in here.
		icon: 'archive',
		hint: 'Papers with nothing left to do: dropped, read, summarised or assessed.',
	},
};

/**
 * Which sections the queue draws, which is all of them but one.
 *
 * A stage keeps its place when it empties. A section that vanished meant the
 * list moved under the cursor as you worked it, and you could never learn
 * where Read sits; a zero is also worth reading, because "nothing to write
 * up" is different from not being told.
 *
 * A stage the vault does not work is the exception: Triage with triage turned
 * off, Claim where no pass is written, Assessment where only the claim is. A
 * permanent zero teaches nothing and never moves. It comes back the moment
 * something lands in it, which it still can: a note imported from elsewhere
 * with no `reading` on it, one edited by hand, or a paper promoted before
 * assessments were turned off.
 */
export function visibleStages(rows: Map<Task, Row[]>, workflow: Workflow): TaskDefinition[] {
	return STAGES.filter(({ task }) => works(task, workflow) || (rows.get(task) ?? []).length > 0);
}

/** Whether a vault works a stage, rather than a paper merely being able to land in it. */
export function works(task: Task, workflow: Workflow): boolean {
	if (task === 'triage') return workflow.triage;
	if (task === 'claim') return workflow.passes !== 'none';
	if (task === 'assessment') return workflow.passes === 'both';
	return true;
}

/**
 * How many of a set of papers carry a heading, for the setting that names it.
 *
 * Renaming a heading after papers carry it leaves them behind: the old heading
 * is not found any more, so the next time one of those papers needs the
 * section it gets a second heading. Counted against the papers that exist
 * rather than against the template, which never carries either heading.
 */
export function headingCoverage(papers: (CachedMetadata | null)[], heading: string): { found: number; total: number } {
	const wanted = heading.trim().toLowerCase();
	const found = papers.filter((cache) =>
		(cache?.headings ?? []).some((entry) => entry.heading.trim().toLowerCase() === wanted),
	).length;
	return { found, total: papers.length };
}

/** What the summary's heading was called by default before 2.7.0, which notes written then carry. */
export const FORMER_SUMMARY_HEADING = 'Claim';

/**
 * How many papers carry the summary's old heading when none carry the one set
 * now, or zero. A vault set up before 2.7.0 keeps Claim in its settings, but a
 * reinstall or a cleared field brings the new default, and the notes then have
 * a heading the setting no longer names.
 */
export function formerHeadingCount(papers: (CachedMetadata | null)[], heading: string): number {
	if (heading.trim().toLowerCase() === FORMER_SUMMARY_HEADING.toLowerCase()) return 0;
	if (headingCoverage(papers, heading).found > 0) return 0;
	return headingCoverage(papers, FORMER_SUMMARY_HEADING).found;
}

/**
 * What a note is waiting on, or null when nothing is outstanding.
 *
 * Only papers can be outstanding. A note you wrote yourself is finished when
 * you stop typing, and the plugin has no business having an opinion about it.
 */
export function taskOf(note: NoteState, workflow: Workflow): Task | null {
	if (!note.isPaper) return null;

	// A deferral that has come back is outstanding again, in the stage it would
	// return to if you picked it up. Its note still says deferred: coming back is
	// the queue reading a date and another paper, never a write, and the note
	// changes only when you decide something about it.
	if (note.due) return returnsTo(note.state.progress, workflow);
	return taskFor(note.state, workflow);
}

/**
 * The stage a deferral comes back to: Claim if you had read it, and Reading
 * otherwise, which is also where a paper you had summarised goes to be looked
 * at again. Reading too for a read paper where no claim is written, since
 * looking at it again is all there is to do with it.
 */
export function returnsTo(progress: Progress | null, workflow: Workflow): Task {
	return progress === 'read' && workflow.passes !== 'none' ? 'claim' : 'reading';
}

/**
 * Whether a deferred paper has come back.
 *
 * Its date has arrived, or the paper it waits for has been read (any progress
 * at all) or dropped, whichever comes first. Only on that evidence: a paper
 * that has no note yet has not been read, and one that has left Zotero never
 * brings anything back, which is what the date is there to cover.
 *
 * `find` turns a Zotero key into the note for it, so this stays a question
 * about plain data and whoever asks decides how to look notes up.
 */
export function isDue(note: NoteState, today: string, find: (key: string) => NoteState | undefined): boolean {
	if (!note.isPaper || note.state.reading !== 'deferred') return false;
	if (note.until !== null && note.until <= today) return true;
	if (note.after === null) return false;

	const other = find(note.after);
	return other !== undefined && (other.state.reading === 'dropped' || other.state.progress !== null);
}

/** Every note, with the deferrals that have come back marked as due. */
export function markDue(notes: NoteState[], today: string): NoteState[] {
	const byKey = new Map(notes.flatMap((note) => (note.key === null ? [] : [[note.key, note] as const])));
	return notes.map((note) => {
		const due = isDue(note, today, (key) => byKey.get(key));
		return due === note.due ? note : { ...note, due };
	});
}

/**
 * The same question asked of a state on its own.
 *
 * Split out because a decision knows the state it just wrote and has no note
 * to hand: the frontmatter is written, the metadata cache has not caught up,
 * and what the paper is now waiting on decides whether its note is owed a
 * heading. Reading it back off a stale cache would answer for the state before
 * the decision.
 */
export function taskFor(state: State, workflow: Workflow): Task | null {
	const { reading, progress } = state;

	// A missing or unreadable `reading` counts as untriaged rather than as
	// nothing at all. A note brought in from somewhere else, or written before
	// the field existed, has no opinion recorded on it, and an unrecorded
	// opinion is one not yet formed.
	if (reading === 'untriaged') return 'triage';

	// Both ways out. The difference is on the note, where the record needs it,
	// and not in the machine, where a parked paper that kept appearing would not
	// be parked.
	if (offList(reading)) return null;

	// What is left is a paper that earns at least a second pass, so what it is
	// waiting on is simply how far you have got with it.
	if (progress === null) return 'reading';

	// A read paper owes a claim wherever claims are written. Where none are, it
	// is finished, unless you promoted it: that asked this one paper for both
	// passes, and the setting stops the asking, not what was already asked.
	if (progress === 'read') return workflow.passes !== 'none' || reading === 'promoted' ? 'claim' : null;

	// Only a promoted paper is ever asked for a third pass, which is what
	// promoting it meant.
	if (progress === 'summarised' && reading === 'promoted') return 'assessment';
	return null;
}

/**
 * Where a paper came to rest, or null while it is still outstanding.
 *
 * Every one is an answer somebody gave: the ways a paper can be done with you,
 * and the one way you can be done with it.
 *
 * A paper and nothing outstanding is a paper at rest, and there is nothing
 * further to test: `taskOf` sends untriaged to Triage and queued to Reading, so
 * what reaches here is always one of the states a decision can leave behind.
 * Checking the value against that list again would be a second reading of the
 * field, and whenever two readings disagree a settled paper vanishes from both
 * the queue and the record. One reading, in one place, stops that.
 */
export function outcomeOf(note: NoteState, workflow: Workflow): Outcome | null {
	if (!note.isPaper || taskOf(note, workflow) !== null) return null;

	const { reading, progress } = note.state;
	if (offList(reading)) return reading;
	// At rest only where no claim is written, which `taskOf` has just said.
	if (progress === 'read') return 'read';
	return progress === 'assessed' ? 'assessed' : 'summarised';
}

/** A paper nothing is outstanding for, and the decision that put it there. */
export interface Settled {
	note: NoteState;
	reading: Outcome;
}

/**
 * Everything at rest, newest decision first.
 *
 * The one list in the queue that reads backwards, and that is the point. A
 * stage drains oldest first because a backlog is worked from the bottom of the
 * pile; this is the record, and the useful end of a record is the end you just
 * added to. It is also the only evidence that a morning of triage happened at
 * all, since every other section answers by getting shorter.
 *
 * Papers with no `reading-date` sort last rather than being dropped. A note
 * brought in from another vault, or decided before the field existed, is still
 * a decision, and hiding it would make the count disagree with the list.
 */
function atRest(notes: NoteState[], workflow: Workflow): Settled[] {
	return notes
		.flatMap((note) => {
			const reading = outcomeOf(note, workflow);
			return reading === null ? [] : [{ note, reading }];
		})
		.sort((a, b) => (b.note.decided ?? '').localeCompare(a.note.decided ?? '') || b.note.created - a.note.created);
}

/**
 * Everything you are done with.
 *
 * Every outcome but one, because a deferral is not one of them. It is
 * the one decision that is a promise rather than an ending, and filing it
 * with the papers you finished is how the promise goes quiet: the section is
 * shut by default, so a paper you parked until March joins a list you open
 * once a year to admire.
 */
export function settled(notes: NoteState[], workflow: Workflow): Settled[] {
	return atRest(notes, workflow).filter((entry) => entry.reading !== 'deferred');
}

/**
 * Everything you promised to come back to.
 *
 * Its own list, above the record and below the stages, which is exactly what
 * it is: not work outstanding, because you decided it was not, and not
 * finished either. `next` never offers one and the outstanding count never
 * includes one; the section is there so that a standing count of parked
 * papers is in front of you, and the condition you set is on the row.
 */
export function parked(notes: NoteState[], workflow: Workflow): Settled[] {
	return atRest(notes, workflow).filter((entry) => entry.reading === 'deferred');
}

/**
 * A decided paper in words: the state, when it was reached, and what you said
 * at the time. The tooltip on its row in Deferred or Filed.
 *
 * The reason is the point of it on a deferral, where it is the condition the
 * paper is waiting on and the row is otherwise a title you have to open the
 * note to understand. It earns its place on a drop too: why you ruled a paper
 * out is exactly what you will want two years later, and it is the same
 * sentence the record puts in its table.
 */
export function decidedWords(note: Pick<NoteState, 'state' | 'decided' | 'reason'>): string {
	const word = label(note.state);
	const said = note.decided ? `${word} on ${note.decided}` : word;
	return note.reason ? `${said} · ${note.reason}` : said;
}

/**
 * What a paper's status pill says on hover.
 *
 * Where the paper stands, as a decision would put it, unless you gave a reason
 * for the decision. Then it is the same line its row shows, reason included,
 * because the reason is what you would otherwise open the properties to find.
 * Only a deferral and a drop have one: the first is the condition the paper is
 * waiting on, and "Deferred, with the condition on the note" pointed at it
 * without saying it.
 */
export function statusWords(note: Pick<NoteState, 'state' | 'decided' | 'reason'>, workflow: Workflow): string {
	// The landing alone, which opens with the word already: put in front of it
	// as well, the pill said "Summarised. Summarised. Nothing left to do."
	return note.reason ? decidedWords(note) : landing(note.state, workflow);
}

/** Oldest first within each stage, so the pile drains in the order it arrived. */
export function byStage(notes: NoteState[], workflow: Workflow): Map<Task, NoteState[]> {
	const out = new Map<Task, NoteState[]>(ORDER.map((task) => [task, []]));
	for (const note of notes) {
		const stage = taskOf(note, workflow);
		if (stage) out.get(stage)?.push(note);
	}
	for (const list of out.values()) list.sort((a, b) => a.created - b.created);
	return out;
}

/** Whether a line is a markdown heading with this exact text. */
function isHeading(line: string, heading: string): boolean {
	// Without a Windows line ending, which `$` would stop short of.
	const match = /^#{1,6}\s+(.*)$/.exec(line.replace(/\r$/, ''));
	return match !== null && match[1]?.trim().toLowerCase() === heading.trim().toLowerCase();
}

/**
 * The first line that is the heading, outside the annotations: a comment in
 * Zotero can read "## Claim", and what you wrote under it would go at the next
 * sync. -1 when there's none.
 */
function headingIndex(lines: readonly string[], heading: string): number {
	const region = regionRange(lines);
	return lines.findIndex((line, at) => isHeading(line, heading) && (region === null || at < region.start || at > region.end));
}

/**
 * Where a heading the note has not got should be inserted.
 *
 * Above the managed region, because everything from the marker down is the
 * plugin's and the note's own shape belongs above it. Above `precedes` as well
 * when the note has it, so an assessment written before a claim does not leave
 * the claim below it.
 *
 * The end of the note when it has neither, which is a note somebody has taken
 * the region out of. Appending is the one answer that cannot be wrong there.
 */
export function headingSlot(lines: readonly string[], precedes: string | null): number {
	// Above the first opening marker that counts, which is never in a code block.
	const bounds = [
		regionStart(lines),
		precedes === null ? -1 : headingIndex(lines, precedes),
	].filter((at) => at !== -1);

	return bounds.length === 0 ? lines.length : Math.min(...bounds);
}

/** An edit that adds a heading and the room to write under it. */
export interface Insertion {
	/** The line to insert at, at column nothing. */
	at: number;
	text: string;
	/** Lines below `at` the cursor ends on. */
	cursor: number;
}

/**
 * A prompt to write under a heading: its words, and the kind of comment they
 * go in. A plain string is an HTML comment, as prompts were before Obsidian
 * comments were an option.
 */
export interface Prompt {
	words: string;
	style: 'html' | 'obsidian';
}

/**
 * The comment a prompt is written as, with the blank line under it, or nothing
 * for a prompt with no words. One line, as the question is drawn, so the
 * cursor counted below it lands below it; a prompt typed over several lines in
 * the settings would otherwise put the cursor inside the comment. What would
 * end the comment early (`-->`, or `%%`) is broken up. Every `%` with
 * another after it gets a space, so three in a row leave no pair either: a
 * pair left standing would end the comment and open one that runs to the end
 * of the note.
 */
function promptComment(prompt: string | Prompt): string {
	const { words: raw, style } = typeof prompt === 'string' ? { words: prompt, style: 'html' as const } : prompt;
	const words = raw.replace(/\s+/g, ' ').trim();
	if (words === '') return '';
	return style === 'obsidian' ? `%% ${words.replace(/%(?=%)/g, '% ')} %%\n\n` : `<!-- ${words.replace(/-->/g, '-- >')} -->\n\n`;
}

/**
 * The heading, and the blank lines that make it somewhere to write.
 *
 * A paper is made with neither heading in it. In the template, they would put
 * two empty sections in every note ever created, including every paper dropped
 * on its abstract: an outline of work that is never going to happen.
 *
 * So the heading arrives when the paper comes to owe it, and a paper you drop
 * stays three lines long.
 */
export function insertHeading(
	lines: readonly string[],
	heading: string,
	precedes: string | null,
	prompt: string | Prompt = '',
): Insertion {
	const at = headingSlot(lines, precedes);

	// A blank line above it, unless whatever it is going under already ends in
	// one. Three blank lines below: one to separate, one to write on, and one so
	// what you write is not pressed against what follows. With a prompt to
	// write, it goes first, with its own blank line, and the cursor below it.
	const spaced = at > 0 && lines[at - 1]?.trim() !== '';
	const comment = promptComment(prompt);
	return {
		at,
		text: `${spaced ? '\n' : ''}## ${heading.trim()}\n\n${comment}\n\n`,
		cursor: (spaced ? 1 : 0) + 2 + (comment === '' ? 0 : 2),
	};
}

/**
 * What to open up under a heading so there is a line to write on.
 *
 * The line you land on wants a blank line above it and a blank line below it,
 * which is how anyone writes markdown and what the Linter would put back
 * anyway. Only the one above was arranged, so what you typed came out pressed
 * against whatever followed the section: against the next heading in a claim,
 * and against the managed region in an assessment, which is the last heading a
 * paper has.
 *
 * `following` is the lines the note actually has after the heading, up to
 * three, so a heading at the end of a note is short rather than padded.
 * Answers null when the room is already there, which is what makes arriving at
 * the same heading twice cost one edit rather than two.
 */
export interface Room {
	/** Newlines to insert. */
	newlines: number;
	/** How far below the heading to insert them; 0 is the heading's own end. */
	below: number;
}

export function roomUnder(following: readonly string[]): Room | null {
	const blank = (n: number) => n < following.length && following[n]?.trim() === '';

	if (!blank(0)) return { newlines: 3, below: 0 };
	if (!blank(1)) return { newlines: 2, below: 1 };
	if (!blank(2)) return { newlines: 1, below: 2 };
	return null;
}

/**
 * Whether anything has been written under a heading.
 *
 * For the tick that ends a pass, which records that you consider the work
 * done. Nothing at all under the heading is the one case where that is almost
 * certainly not what you meant, and it is the only case this asks about. The
 * tick exists so that nothing calls a pass finished as soon as one character
 * appears under its heading. Reading the prose to decide whether it is good
 * enough would be judging the work from the prose again, which is what the
 * tick replaced. Reading it to notice there is none is a different question.
 *
 * The section ends at the next heading of its own level or higher, or at the
 * managed region, so the annotations below an assessment are not mistaken for
 * the assessment. A deeper heading, like a `###` you put under `## Summary`,
 * is part of the section and counts as written.
 */
export function writtenUnder(lines: readonly string[], heading: string): boolean {
	const at = headingLineIn(lines, heading);
	if (at === null) return false;
	const level = headingLevel(lines[at] ?? '') ?? 1;
	// A prompt written into the note is the plugin's question, not your answer.
	const comment = commentUnder(lines, at);

	for (const [n, line] of lines.entries()) {
		if (n <= at || (comment !== null && n >= comment.start && n <= comment.end)) continue;
		const deeper = headingLevel(line);
		if (isRegionStart(line) || (deeper !== null && deeper <= level)) return false;
		if (line.trim() !== '') return true;
	}
	return false;
}

/**
 * The comment directly under the heading on line `at`, which is how a prompt
 * sits in a paper when **Write prompts into notes** is on, or null.
 *
 * Only a comment that is the first thing under the heading, on lines of its
 * own, with words in it, like a template prompt in Loose Ends. Never one of
 * the region's markers, which are comments too: a marker anywhere in it means
 * it isn't a prompt. An HTML comment, or an Obsidian one between `%%` marks.
 */
function commentUnder(
	lines: readonly string[],
	at: number,
): { start: number; end: number; text: string; style: Prompt['style'] } | null {
	let start = at + 1;
	while (start < lines.length && lines[start]?.trim() === '') start++;
	// Up to three spaces in, like any HTML block: four is an indented code line.
	if (/^ {0,3}%%/.test(lines[start] ?? '')) return obsidianCommentFrom(lines, start);
	if (!/^ {0,3}<!--/.test(lines[start] ?? '')) return null;

	for (let end = start; end < lines.length; end++) {
		const line = (lines[end] ?? '').replace(/\r$/, '');
		if (line.includes(REGION_START) || line.includes(REGION_END)) return null;
		const close = line.indexOf('-->');
		if (close === -1) continue;
		if (line.slice(close + 3).trim() !== '') return null;
		const body = lines.slice(start, end + 1).join('\n');
		const text = body.slice(body.indexOf('<!--') + 4, body.lastIndexOf('-->')).replace(/\s+/g, ' ').trim();
		return text === '' ? null : { start, end, text, style: 'html' };
	}
	return null;
}

/** An Obsidian comment starting on line `start`, up to the `%%` that closes it with nothing after. */
function obsidianCommentFrom(
	lines: readonly string[],
	start: number,
): { start: number; end: number; text: string; style: 'obsidian' } | null {
	for (let end = start; end < lines.length; end++) {
		const line = (lines[end] ?? '').replace(/\r$/, '');
		if (line.includes(REGION_START) || line.includes(REGION_END)) return null;
		// On the first line, the close comes after the opening marks.
		const from = end === start ? line.indexOf('%%') + 2 : 0;
		const close = line.indexOf('%%', from);
		if (close === -1) continue;
		if (line.slice(close + 2).trim() !== '') return null;
		const body = lines.slice(start, end + 1).join('\n');
		const text = body.slice(body.indexOf('%%') + 2, body.lastIndexOf('%%')).replace(/\s+/g, ' ').trim();
		return text === '' ? null : { start, end, text, style: 'obsidian' };
	}
	return null;
}

/** A prompt written into a paper, with what live preview should do with it. */
export interface WrittenPrompt {
	/** The comment's first and last line, counted from zero. */
	start: number;
	end: number;
	/** Its words, as the note has them. */
	text: string;
	/** An HTML comment, which live preview draws, or an Obsidian one, which Obsidian shows as it is. */
	style: Prompt['style'];
	/** Whether anything besides the comment is written under the heading. */
	written: boolean;
	/** Whether the line under it is blank: the line live preview draws the question on. */
	blankAfter: boolean;
	/** Whether the line above it is blank, so hiding it can take that line along. */
	blankBefore: boolean;
}

/**
 * The prompt a paper has as a comment under a heading, or null.
 *
 * Live preview draws it as the question while nothing else is written under
 * the heading and hides it after; source mode shows it as the text it is.
 */
export function writtenPrompt(lines: readonly string[], heading: string): WrittenPrompt | null {
	const at = headingLineIn(lines, heading);
	if (at === null) return null;
	const comment = commentUnder(lines, at);
	if (comment === null) return null;
	return {
		...comment,
		written: writtenUnder(lines, heading),
		blankAfter: comment.end + 1 < lines.length && lines[comment.end + 1]?.trim() === '',
		blankBefore: comment.start - 1 > at && lines[comment.start - 1]?.trim() === '',
	};
}

/** How many `#` a heading line starts with, or null when it is no heading. */
function headingLevel(line: string): number | null {
	return /^(#{1,6})\s/.exec(line)?.[1]?.length ?? null;
}

/**
 * The line to show the question for a pass on, or null when there should be
 * none.
 *
 * The empty line under an empty heading, which is the line the pencil puts
 * the cursor on: under the blank that separates it from the heading when
 * there is one, and directly under the heading when that is all the room
 * there is. Nothing once anything has been written, because a question over
 * its own answer is the fault that took the prompts out of the template.
 *
 * Nothing either when the heading has no empty line under it at all. The
 * question is drawn on a line, not inserted as one, and pressing the pencil
 * makes the room.
 */
export function questionLine(lines: readonly string[], heading: string): number | null {
	const at = headingLineIn(lines, heading);
	// A prompt written into the note is drawn from there instead (`writtenPrompt`).
	if (at === null || writtenUnder(lines, heading) || commentUnder(lines, at) !== null) return null;

	const blank = (n: number) => n < lines.length && lines[n]?.trim() === '';
	if (blank(at + 1) && blank(at + 2)) return at + 2;
	return blank(at + 1) ? at + 1 : null;
}

/**
 * The line a heading is on in a note's text, or null.
 *
 * The text rather than the cache, for anything about to write to the note. The
 * cache is a parse of what was on disk a moment ago, so a heading written by
 * the decision you just made is not in it yet, and asking it where the Claim
 * heading is answers "nowhere" and writes a second one.
 */
export function headingLineIn(lines: readonly string[], heading: string): number | null {
	const at = headingIndex(lines, heading);
	return at === -1 ? null : at;
}

/**
 * The note with the heading it is waiting on, or the note unchanged when it
 * already has one.
 *
 * A paper gets the heading for the pass it owes at the moment it comes to owe
 * it, rather than the first time you go to write under it. The old moment was
 * the safer one and read as a plugin that had not done its half: you open a
 * paper you were told to summarise and there is nowhere to summarise it, until
 * you go back to the queue and press the button that puts the section in.
 *
 * Still one at a time, which is what keeps the original argument intact: the
 * headings left the template because every paper dropped on its abstract
 * carried an outline of work that was never going to happen. A dropped paper
 * is never waiting on a claim, so it never gets the heading, and an assessment
 * arrives only when the claim is ticked off.
 */
export function withHeading(content: string, heading: string, precedes: string | null, prompt: string | Prompt = ''): string {
	const lines = content.split('\n');
	if (headingLineIn(lines, heading) !== null) return content;

	const { at, text } = insertHeading(lines, heading, precedes, prompt);
	const tail = lines.slice(at).join('\n');
	return at === 0 ? text + tail : `${lines.slice(0, at).join('\n')}\n${text}${tail}`;
}

/**
 * What a note looks like to the rules. Reads the cache, decides nothing.
 *
 * Frontmatter only, now that a finished pass says so rather than being read off
 * the prose under a heading. The headings are still where the cursor goes, but
 * nothing about which section a paper sits in depends on what is under them.
 */
export function noteState(
	cache: CachedMetadata | null,
	file: { path: string; basename: string; created: number },
	keyField: string,
): NoteState {
	const frontmatter = cache?.frontmatter;
	const record = recordOf(frontmatter);
	return {
		path: file.path,
		title: typeof frontmatter?.title === 'string' ? frontmatter.title : file.basename,
		isPaper: isPaper(frontmatter, keyField),
		key: isPaper(frontmatter, keyField) ? String(frontmatter[keyField]) : null,
		// Through `stateOf`, so the queue, the record and the pill all read the
		// pair of fields exactly one way.
		state: stateOf(frontmatter),
		created: file.created,
		reason: record.reason,
		...deferralOf(frontmatter),
		priority: priorityOf(frontmatter),
		priorityOurs: priorityIsOurs(frontmatter),
		due: false,
		decided: record.decided,
	};
}

/**
 * One line in the queue: a note the vault holds, or a paper Zotero holds that
 * the vault does not.
 *
 * Two sources rather than one type, because they genuinely are two things. A
 * note has a path, a stage and a claim; a pending paper has an abstract and
 * nothing written down at all. Flattening them into one shape would mean half
 * the fields being null half the time and every reader having to know which
 * half it was looking at.
 */
export type Row = { kind: 'note'; note: NoteState } | { kind: 'pending'; item: Pending };

/** What a row is called, wherever it came from. */
export function rowTitle(row: Row): string {
	return row.kind === 'note' ? row.note.title : row.item.title;
}

/**
 * Whether a row answers what was typed in the pane's search box.
 *
 * Every word has to turn up somewhere, in any order and any case, and an
 * accent is not a difference: someone typing "Helene" is looking for Hélène.
 * Where it looks is the title, and on a paper with a note also the note's file
 * name, which is the citation key when Better BibTeX named it, and the reason
 * you gave for parking or dropping it, which is often all you remember of a
 * paper you ruled out long ago. A paper with no note has only its title.
 *
 * A query with no words in it matches everything, so an empty box filters
 * nothing.
 */
export function matchesQuery(row: Row, query: string): boolean {
	const words = folded(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return true;

	const fields =
		row.kind === 'note'
			? [row.note.title, row.note.path.slice(row.note.path.lastIndexOf('/') + 1).replace(/\.md$/, ''), row.note.reason ?? '']
			: [row.item.title];
	const text = folded(fields.join(' '));
	return words.every((word) => text.includes(word));
}

/** Lower case, with accents taken off, so a search does not have to guess either. */
function folded(text: string): string {
	return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * What a row is asking for.
 *
 * A pending paper is one Zotero holds that the vault has no note for, so what
 * it is asking for is whatever putting it where it came from means. From a
 * source that triages it wants ruling on; from one that does not, that ruling
 * already happened, in the browser, and what it wants is reading.
 *
 * Either way nothing is written until you decide on it, and deciding is what
 * gives it a note.
 */
export function rowTask(row: Row, workflow: Workflow): Task | null {
	if (row.kind !== 'pending') return taskOf(row.note, workflow);
	return row.item.triage ? 'triage' : 'reading';
}

/**
 * The papers a deferral can wait for: the ones still unread, in Triage and
 * Reading, whether they have a note yet or not.
 *
 * Unread is the whole test, and it also keeps waits from going round in a
 * circle. A deferred paper is in neither section until it comes back, so
 * nothing can be told to wait for a paper that is itself still waiting.
 */
export function unread(rows: ReadonlyMap<Task, Row[]>, except: string | null): { key: string; title: string }[] {
	const seen = new Set<string>();
	return (['triage', 'reading'] as const)
		.flatMap((task) => rows.get(task) ?? [])
		.flatMap((row) => {
			const key = rowKey(row);
			if (key === null || key === except || seen.has(key)) return [];
			seen.add(key);
			return [{ key, title: rowTitle(row) }];
		});
}

/** The Zotero item a row is about, which is the one name both kinds share. */
export function rowKey(row: Row): string | null {
	return row.kind === 'note' ? row.note.key : row.item.key;
}

/**
 * The first row that is not the one just ruled on.
 *
 * The skip is not belt and braces. A decision about a paper Zotero holds and
 * the vault does not writes a note, and that note is on disk before Obsidian
 * has read it, so for a moment the paper still looks like it has none and
 * would be offered straight back. Naming the key that was just answered is
 * what keeps triage from handing you the same paper twice.
 */
export function nextAfter(rows: Row[], decided: string | null): Row | null {
	return rows.find((row) => rowKey(row) !== decided) ?? null;
}

/**
 * What Next opens: the top row of the first section in `NEXT_ORDER` whose top
 * row has something to do, with the section it heads and its own task. Null
 * when nothing is left.
 *
 * The row's own task, not the section's: a pending paper in Reading is asking
 * to be read whatever the section it was filed under is called.
 */
export function nextUp(
	rows: ReadonlyMap<Task, Row[]>,
	workflow: Workflow,
): { section: Task; row: Row; task: Task } | null {
	for (const section of NEXT_ORDER) {
		const row = rows.get(section)?.[0];
		const task = row ? rowTask(row, workflow) : null;
		if (row && task) return { section, row, task };
	}
	return null;
}

/**
 * What clicking a queue row does: nothing, open its note, or its task's action.
 * `showing` is whether the row's note is the one in front of you.
 *
 * Mostly the task. Showing you the paper instead, in every section, looks
 * safer: the one gesture you make most would never start a paper's next step.
 * What that misses is that the note is not the paper until some of it has been
 * written. A row in Reading is a paper you have not read, so its note is a
 * title and a link, and being shown it is being shown nothing; the PDF is the
 * paper, and it is in Zotero. A row in Claim is a note with a heading waiting in it, so
 * going to that heading is the same note, scrolled to the part of it the
 * row is about.
 *
 * So the safe click would be safe about the wrong thing, and the section a
 * paper is in is exactly what says where looking at it means going.
 *
 * Triage is the exception, and only for a paper that has a note: there the
 * task is a dialog, and a list that raises one when you click a line in it
 * is a list you stop clicking. A pending paper has no note to show, so
 * clicking it opens the dialog after all, which is the one thing it can
 * do that is not writing a note to answer the question on your behalf.
 *
 * Clicking the row you are already in does nothing. Going somewhere you
 * already are is not a move, and doing it anyway is felt rather than
 * ignored: it takes the cursor off whatever you were typing, puts it back
 * under the heading, and asks the question again. Reading is not covered,
 * because where that row goes is Zotero and having the note in front of
 * you says nothing about whether you want the PDF.
 *
 * The button beside it is not covered either, and that is what it is for:
 * from inside a note scrolled somewhere else, it is how you get back to the
 * heading you owe.
 */
export function rowClick(row: Row, task: Task, showing: boolean): 'nothing' | 'open' | 'act' {
	if (row.kind === 'note' && task !== 'reading' && showing) return 'nothing';
	if (row.kind === 'note' && task === 'triage') return 'open';
	return 'act';
}

/** A pass a paper goes through, as one segment of its row's trail. */
export type Pass = 'reading' | 'claim' | 'assessment';

/** One segment of a row's trail: a pass, and whether it is done, where the paper is, or still to come. */
export interface TrailStep {
	pass: Pass;
	at: 'done' | 'now' | 'left';
}

/**
 * The passes a row's paper goes through, for the trail before its title, or
 * null for a row in Triage.
 *
 * Only passes that are certain. An assessment is on the trail once the paper
 * is promoted, and not before: most papers end at the claim, and a segment for
 * a step a paper may never get would be a status that isn't true. Promoting
 * it later adds the segment at the end, where it moves nothing in front of it.
 *
 * Triage is left out for the same reason the trail exists, comparing rows down
 * a column. Only papers from a source that triages pass through it, so a
 * segment for it would make the first one mean Triage on some rows and Read on
 * the others. It is a gate, deciding whether a paper comes in at all, and its
 * section already says where those papers are.
 */
export function trailOf(row: Row, task: Task, workflow: Workflow): TrailStep[] | null {
	if (task === 'triage') return null;

	const promoted = row.kind === 'note' && row.note.state.reading === 'promoted';
	const passes: Pass[] = ['reading'];
	// The row's own task is always on it, in a vault that has since switched its
	// pass off as much as anywhere: the paper still owes it.
	if (works('claim', workflow) || promoted || task === 'claim' || task === 'assessment') passes.push('claim');
	if (promoted || task === 'assessment') passes.push('assessment');

	const now = passes.indexOf(task);
	return passes.map((pass, index) => ({ pass, at: index < now ? 'done' : index === now ? 'now' : 'left' }));
}

/**
 * Where a paper is, in the queue's words: the section it's in while it waits
 * on something, and how it ended once it doesn't.
 *
 * The badge on a note and the chooser's title say this. It isn't the status
 * tag, which is `label` and stays the stored word. The two used to be one, and
 * the badge then said "Queued" on a paper in Read and "Read" on one in Write
 * claim. Renaming the tag would rename a value in people's vaults, so the badge
 * stopped using it and the tooltip keeps the stored word.
 *
 * A deferral that has come back is in the section it came back to, as its row
 * is, though its note still says deferred.
 */
export function placeWord(state: State, due: boolean, workflow: Workflow): string {
	const task = due ? returnsTo(state.progress, workflow) : taskFor(state, workflow);
	return task === null ? restingWord(state) : TASKS[task].label;
}

/**
 * How a paper ended, for the badge: the stored word, except "Read".
 *
 * A paper filed as read, in a vault that writes no passes, would otherwise wear
 * the name of the section for papers still to read.
 * "Finished reading" says it's done, and is what the tick that filed it said,
 * without the dots. Its tag stays `read`, which is the record.
 */
function restingWord(state: State): string {
	const word = label(state);
	return word === 'Read' ? 'Finished reading' : word;
}

/** What a paper's badge draws: its place and the trail its row has. */
export interface Badge {
	word: string;
	trail: TrailStep[] | null;
}

/** A paper's badge, from its note. */
export function badgeOf(note: NoteState, workflow: Workflow): Badge {
	const task = taskOf(note, workflow);
	const word = placeWord(note.state, note.due, workflow);
	return { word, trail: task === null ? null : trailOf({ kind: 'note', note }, task, workflow) };
}

/** A trail in words, for its tooltip and for a screen reader. */
export function trailWords(trail: TrailStep[]): string {
	const names = (at: TrailStep['at']) =>
		trail
			.filter((step) => step.at === at)
			.map((step) => TASKS[step.pass].label)
			.join(', ');
	const done = names('done');
	const left = names('left');
	return [done ? `Done: ${done}.` : '', `Now: ${names('now')}.`, left ? `Still to come: ${left}.` : 'This is the last step.']
		.filter(Boolean)
		.join(' ');
}

/**
 * When a paper arrived, in epoch milliseconds.
 *
 * Zotero's own `dateAdded` wherever it is known, for a note as much as for a
 * paper with no note yet, because that is the thing both kinds actually share.
 * A note's own creation time is when *you* acted, not when the paper arrived: a
 * paper sitting in Zotero since 2024 whose note you make today would sort as
 * the newest thing in its section when it is the oldest.
 *
 * Falling back to the note's creation time covers a paper outside the
 * collection the queue is scoped to, one that has left Zotero, and a Zotero
 * that is not running. Ordering is then what it always was rather than
 * arbitrary.
 */
function arrivedAt(row: Row, arrived: ReadonlyMap<string, string>): number {
	const stamp = (value: string | undefined): number | null => {
		if (value === undefined) return null;
		const ms = Date.parse(value);
		return Number.isNaN(ms) ? null : ms;
	};

	if (row.kind === 'pending') return stamp(row.item.added) ?? 0;
	return stamp(row.note.key === null ? undefined : arrived.get(row.note.key)) ?? row.note.created;
}

/**
 * Every row, by stage, oldest arrival first.
 *
 * One order for the whole section, and that is the point. Pending papers used
 * to be a block at the front and notes a block behind them, each sorted on a
 * different key, so acting on a row moved it from one block to the other:
 * clicking the oldest paper in Reading wrote its note and sent it to the bottom
 * of the section, having changed nothing about where it sits in the workflow.
 *
 * The block order had a reason, and it was a Triage reason: a note already
 * marked untriaged is one you made a point of keeping. It was applied to
 * whichever section pending papers land in, which without triage is Reading,
 * where it means nothing. Sorting on when the paper arrived says the same thing
 * where it is true and nothing where it is not.
 *
 * Triage goes by source first, in the order of Papers from, and by arrival
 * within each. It is the one section drawn in groups, and Next and the triage
 * dialog take the top row, so they work through the group at the top before
 * the one under it. `source` is `sourceIndex`; a row it doesn't know goes last.
 */
export function rowsByStage(
	notes: NoteState[],
	pending: Pending[],
	workflow: Workflow,
	arrived: ReadonlyMap<string, string> = new Map(),
	source: ReadonlyMap<string, number> = new Map(),
): Map<Task, Row[]> {
	const out = new Map<Task, Row[]>();
	for (const [stage, list] of byStage(notes, workflow)) {
		out.set(
			stage,
			list.map((note) => ({ kind: 'note' as const, note })),
		);
	}

	// A paper Zotero holds that the vault has no note for is asking for whatever
	// the first thing you do with a paper is, which its source decides.
	for (const item of pending) {
		const stage: Task = item.triage ? 'triage' : 'reading';
		out.set(stage, [...(out.get(stage) ?? []), { kind: 'pending' as const, item }]);
	}

	for (const [task, rows] of out) {
		// Triage by source, every other section with the papers you moved to the
		// top first. Triage is decided in seconds, so it has no top to move to.
		const first = (row: Row): number =>
			task === 'triage' ? sourceOf(row, source) ?? Infinity : row.kind === 'note' && row.note.priority ? 0 : 1;
		out.set(
			task,
			[...rows].sort(
				(a, b) =>
					first(a) - first(b) ||
					arrivedAt(a, arrived) - arrivedAt(b, arrived) ||
					rowTitle(a).localeCompare(rowTitle(b)),
			),
		);
	}
	return out;
}

/** Where a row's source is under Papers from, or null for a note outside them all. */
function sourceOf(row: Row, source: ReadonlyMap<string, number>): number | null {
	const key = rowKey(row);
	return key === null ? null : (source.get(key) ?? null);
}

/** Some of Triage's rows, and the source under Papers from they came from, or null for none of them. */
export interface SourceGroup {
	source: number | null;
	rows: Row[];
}

/**
 * Triage's rows a group per source, in the order `rowsByStage` gives them,
 * or null when they all come from one.
 *
 * Only Triage, because that is where a group library or a busy collection
 * sends its volume, and where you go through one source at a time. With one
 * source a group would be a heading saying what the section already does.
 * A note that is in none of them, like one Zotero doesn't have anymore, is a
 * group of its own at the end.
 */
export function bySource(rows: Row[], source: ReadonlyMap<string, number>): SourceGroup[] | null {
	const groups: SourceGroup[] = [];
	for (const row of rows) {
		const index = sourceOf(row, source);
		const last = groups.at(-1);
		if (last && last.source === index) last.rows.push(row);
		else groups.push({ source: index, rows: [row] });
	}
	return groups.length > 1 ? groups : null;
}
