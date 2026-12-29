// What is outstanding, drawn once and shown in two places: a sidebar you can
// leave open, and the ```paper-trail``` block if you would rather have it on a
// note of your own.
//
// The sidebar is there because a block shows the queue only while you look at
// the note holding it, which is the wrong half of the day. It is the same list,
// always to hand.
//
// Rendering only. What is outstanding comes from outstanding.ts and acting on
// a row lives in commands/workflow.ts, so a row does the same thing whether it
// was clicked here, clicked in a note, or reached by `next`.
//
// Derived, never authoritative: everything is read from the metadata cache and
// every write goes through the same commands the palette uses. If this and a
// note disagree, the note is right.
import { ItemView, Menu, Notice, SearchComponent, debounce, setIcon, type App, type WorkspaceLeaf } from 'obsidian';
import {
	bySource,
	decidedWords,
	matchesQuery,
	rowTask,
	rowTitle,
	canPrioritise,
	asideOf,
	stageAlone,
	startsShut,
	type NoteState,
	RESTING,
	rowClick,
	TASKS,
	trailOf,
	trailWords,
	visibleStages,
	type Row,
	type Settled,
	type SourceGroup,
	type Task,
	type TaskDefinition,
	type TrailStep,
} from '../core/stages';
import { DEFAULT_ROWS, fit, fitGroups, groupedLines, rowsLeft, type Group } from '../core/fit';
import { act, finish, next, openInZotero, openNote } from '../commands/workflow';
import { makeNote, setPriority } from '../commands/papers';
import { iconOf } from '../core/triage';
import { collectionQueue, queue, shownQueue, sourcesProblem, type Scope } from '../outstanding';
import { collectionChoices, type ShownChoice } from '../core/collection-filter';
import { onShownChanged, showCollection, shownCollection } from '../filter';
import { WhileWriting } from './editing';
import { attempt, say } from './notify';
import { paperMenu } from './paper-menu';
import { suggest } from './prompt';
import { lastContact } from '../source';
import { contents, heard, libraryChoices, onLibraryChange, refreshCollections, refreshLibrary } from '../library';
import { canRemove, sameSource, sourceName, withTriage, type Source } from '../core/sources';
import { workflowOf } from '../core/settings';
import { onSettingsChanged, settingsChanged, type Context } from '../context';
import { today } from '../today';

export const QUEUE_VIEW = 'paper-trail-queue';

/**
 * Draw the whole queue into an element, replacing whatever was there.
 *
 * A free function rather than a method, because two very different hosts need
 * it: a `MarkdownRenderChild` living inside someone's note, and an `ItemView`
 * living in the sidebar. Neither wants to inherit from the other.
 *
 * A block that names a collection hands it over as `only`, and it is kept on
 * the element, so a fold or a more link that redraws from the element alone
 * still draws that collection. No block follows the pane's filter: it shows
 * what its note says, the whole queue or its one collection, so a dashboard
 * doesn't change under you when you pick a collection in the pane.
 */
export function renderQueue(root: HTMLElement, context: Context, only?: ShownChoice): void {
	if (only !== undefined) fixed.set(root, only);
	// Nothing before Zotero's first answer of the session. A queue that comes
	// back with the workspace is opened before anything has been asked, and
	// drawn then it said "No papers yet." for a moment at every start. Whoever
	// draws a queue has asked Zotero and redraws on the answer, which comes
	// when Zotero is not there too.
	if (!heard()) return;
	const own = fixed.get(root);

	// Which host this is, for the handful of things that differ. A pane has a
	// height to fill and controls to carry; a block is a view on somebody's note.
	const sidebar = inSidebar(root);

	const { notes, rows: all, waiting: allWaiting, done: allDone, source, shown } = own
		? { ...collectionQueue(context, own.shown), shown: own.label }
		: sidebar
			? shownQueue(context)
			: { ...queue(context), shown: null };

	// The search box outlives the redraw, because typing in it is what asks for
	// one. Drawing a new box each time would drop the cursor after every word.
	const box = sidebar ? root.querySelector<HTMLElement>('.paper-trail-search') : null;
	const typing = box?.contains(root.doc.activeElement) ?? false;
	box?.detach();

	// So does how far a stage with the pane to itself was scrolled. Ticking off
	// a paper halfway down thirty redraws the pane, and a list that jumped back
	// to its top each time could only be worked from the top.
	const scrolled = root.querySelector<HTMLElement>('.paper-trail-stages')?.scrollTop ?? 0;
	const was = root.dataset.alone;
	// And whether the keyboard was in the pane, on the row or the button about
	// to be thrown away. Escape is one of the two ways back, and it only
	// reaches a pane that still has something focused in it.
	const held = sidebar && !typing && root.contains(root.doc.activeElement);

	root.empty();
	root.addClass('paper-trail');
	// The day this was drawn, because a deferral comes back on a date and nothing
	// else happens at midnight to say so. Both hosts compare it when you come back
	// to Obsidian and redraw on a new day.
	root.dataset.day = today();
	root.toggleClass('paper-trail-block', !sidebar);
	offline(root, context);

	// A search narrows what is drawn and nothing else. `next` and the count on
	// its button still answer for the whole queue, and a section with nothing
	// that matches stays where it is, at zero, so the pane keeps its shape.
	const searching = sidebar && query !== null && query.trim() !== '';
	const matching = <T>(list: T[], row: (entry: T) => Row): T[] =>
		searching ? list.filter((entry) => matchesQuery(row(entry), query ?? '')) : list;
	const buckets = new Map([...all].map(([task, rows]) => [task, matching(rows, (row) => row)]));
	const waiting = matching(allWaiting, (entry) => ({ kind: 'note', note: entry.note }));
	const done = matching(allDone, (entry) => ({ kind: 'note', note: entry.note }));

	const visible = visibleStages(all, workflowOf(context.settings));
	const empty = [...all.values()].every((list) => list.length === 0);

	// The pane only, which has a height to give one stage. Settled here on
	// every draw, so a stage that emptied or a search that opened has already
	// given the pane back by the time anything is drawn.
	if (sidebar) alone = stageAlone(alone, query !== null, all);
	const lone = sidebar ? alone : null;

	// The pane only. A block is a view of the queue on a note of your own, and a
	// row of controls at the top of somebody's writing is the plugin making
	// itself at home: the pane is where it lives, and the palette has Next in it
	// for anywhere else. The list still acts, because the rows still do.
	if (sidebar) toolbar(root, context, all, buckets, visible, searching || lone !== null, box, typing);
	if (sidebar && shown !== null) shownLine(root, context, shown);

	// The tree inside the scroller, rather than the scroller itself, and it is
	// stretched to the pane's full height. That is what lets the record below
	// take the slack with an auto margin: with room it sits on the floor of the
	// pane, and without it it simply scrolls along at the end of the list.
	//
	// Not a flex column on the scroller directly, which would look equivalent
	// and is the classic way to lose: flex children shrink by default, so an
	// overflowing list would squash its own rows instead of scrolling.
	const files = root.createDiv({ cls: 'nav-files-container paper-trail-stages' });
	const tree = files.createDiv({ cls: 'paper-trail-tree' });

	// Two different empties. A vault that has dealt with everything needs telling
	// it is done; a vault that has never seen a paper needs telling where papers
	// come from, because nothing here is how you add one.
	//
	// Every paper Zotero holds that the vault has no note for is in here
	// somewhere, so reaching this with an empty vault means Zotero itself is
	// empty or unreachable. The banner above has already said which.
	//
	// Inside the tree rather than straight onto the pane, so the sections drawn
	// under it stay in the container everything else is styled and measured in.
	//
	// A search that finds nothing is a third, and it says so in the same place
	// rather than as four sections at zero, which would read as an empty queue.
	const found = [...buckets.values(), waiting, done].some((list) => list.length > 0);
	if (empty || (searching && !found)) {
		const started = notes.some((note) => note.isPaper);
		tree.createDiv({
			cls: 'pane-empty',
			text:
				searching && !found
					? 'No papers match.'
					: shown !== null
						? 'Nothing left to do in this collection.'
						: started
							? 'Nothing left to do.'
							: "No papers yet. Add some to Zotero, and they'll show up here.",
		});
		if (sidebar) foot(tree, context, waiting, done, searching);
		root.style.setProperty('--paper-trail-clearance', `${clearance(root, files)}px`);
		highlight(root, context.app);
		return;
	}

	const open: { task: Task; rows: Row[]; children: HTMLElement; groups: SourceGroup[] | null }[] = [];
	for (const definition of visible) {
		if (lone !== null && definition.task !== lone) continue;
		const rows = buckets.get(definition.task) ?? [];
		const children = section(tree, context, definition, rows, all, searching, lone !== null);
		const groups = definition.task === 'triage' ? bySource(rows, source) : null;
		if (children) open.push({ task: definition.task, rows, children, groups });
	}

	// Drawn before the rows are counted, and it has to be: their headings take
	// height the list has to share, so measuring without them would promise
	// room the record is standing in. Not under a stage that has the pane to
	// itself, which is what the whole height means.
	if (sidebar && lone === null) foot(tree, context, waiting, done, searching);

	// Now that every header is in place and no row is, what is left of the
	// container is exactly what the rows have to share. The record's own rows
	// are not counted against it: opening it is asking to read the record, and
	// the list scrolls.
	root.style.setProperty('--paper-trail-clearance', `${clearance(root, files)}px`);

	// Grouped Triage asks for a line per group as well, and only for the rows of
	// the groups that are open.
	const wanted = open.map((entry) => (entry.groups ? groupedLines(sizes(entry.groups, context.settings.sources, searching)) : entry.rows.length));
	const budget = capacity(root, files);
	const shares = fit(wanted, budget);
	open.forEach((entry, index) => {
		// An opened section ignores the budget. You asked to see all of them, and
		// the container scrolls; overruling that to keep the pane tidy would be
		// answering a question nobody asked. So does a search, for the same
		// reason: a match behind "3 more" is a search that failed.
		//
		// Opened means two things. In the pane it is the stage that has the pane
		// to itself; in a block, which has no height to give, it is a stage whose
		// papers were all asked for in place.
		const whole = searching || (sidebar ? lone === entry.task : expanded.has(entry.task));
		const shown = whole ? entry.rows.length : (shares[index] ?? DEFAULT_ROWS);
		if (entry.groups) groupRows(entry.children, context, entry.groups, budget === null ? null : shown, searching, whole);
		else sectionRows(entry.children, context, entry.task, entry.rows, shown);
	});

	// The same stage as the last draw is still where you were in it. Going in
	// or coming back starts at the top.
	root.dataset.alone = lone ?? '';
	if (lone !== null && was === lone) files.scrollTop = scrolled;
	// The keyboard goes to the way back, without scrolling to it: the heading
	// is already in view, stuck to the top.
	if (lone !== null && held) root.querySelector<HTMLElement>('.paper-trail-heading')?.focus({ preventScroll: true });

	highlight(root, context.app);
}

/**
 * The strip of buttons above the list.
 *
 * Icons only, in `nav-buttons-container`, which is the file explorer's own
 * markup and where a theme expects to find a pane's controls. No count in
 * words: every section header has its own, and the total is on the Next
 * button, where you get it by reaching for the thing it would have made you
 * reach for anyway.
 */
function toolbar(
	root: HTMLElement,
	context: Context,
	all: Map<Task, Row[]>,
	buckets: Map<Task, Row[]>,
	visible: TaskDefinition[],
	/** Whether the sections are drawn without a fold, so there is nothing to fold or open. */
	fixed: boolean,
	box: HTMLElement | null,
	typing: boolean,
): void {
	const header = root.createDiv({ cls: 'nav-header' });
	const buttons = header.createDiv({ cls: 'nav-buttons-container' });

	// The thing the pane is for, beyond reading it: one key, no choice about
	// which pile to work first. Counted before any search, because that is what
	// `next` will offer from.
	const outstanding = [...all.values()].reduce((sum, list) => sum + list.length, 0);
	iconButton(buttons, 'arrow-right', `Next · ${outstanding} to do`, () => attempt(next(context), 'next'), 'nav-action-button');

	// Zotero is asked whenever you come back to Obsidian, which covers almost
	// everything: you went to Zotero to add the paper. It does not cover Zotero
	// coming back after being shut, or a window you never left. Pressing this
	// answers, because a refresh you asked for and got silence from is
	// indistinguishable from a dead button, unless you have asked for quiet.
	iconButton(
		buttons,
		'refresh-cw',
		'Check Zotero for new papers',
		() => void recheck(root, context),
		'nav-action-button',
	);

	// A box that opens under the buttons rather than one that is always there,
	// which is what Backlinks does with its own. Always there, it would take a
	// row from a list whose length is measured in rows, for something you reach
	// for now and then. Before the fold button, which goes while a search is on,
	// so the button you just pressed does not move out from under you.
	iconButton(
		buttons,
		'search',
		query === null ? 'Search papers' : 'Close search',
		() => {
			query = query === null ? '' : null;
			renderQueue(paneOf(root), context);
		},
		`nav-action-button${query === null ? '' : ' is-active'}`,
	);

	// One collection at a time, like a chapter's. Highlighted while it is on,
	// and the line under the buttons says which.
	const showing = shownCollection() !== null;
	iconButton(
		buttons,
		'list-filter',
		showing ? 'Show another collection, or all papers' : 'Show one collection',
		() => void pickCollection(context),
		`nav-action-button${showing ? ' is-active' : ''}`,
	);

	// Only where there is something to fold. Four sections is few enough that
	// this is a convenience rather than a necessity, but it is the affordance
	// every other tree in the app has, and its absence is what you notice.
	//
	// Not during a search, which opens every section that has a match, or
	// around a stage that has the pane to itself, which doesn't fold.
	const foldable = visible.filter(({ task }) => (buckets.get(task) ?? []).length > 0);
	if (foldable.length > 0 && !fixed) {
		const anyOpen = foldable.some(({ task }) => !isFolded(task, all));
		iconButton(
			buttons,
			anyOpen ? 'chevrons-down-up' : 'chevrons-up-down',
			anyOpen ? 'Collapse all' : 'Expand all',
			() => {
				collapsed.clear();
				if (anyOpen) for (const { task } of foldable) collapsed.add(task);
				else for (const { task } of foldable) opened.add(task);
				renderQueue(paneOf(root), context);
			},
			'nav-action-button',
		);
	}

	if (query !== null) searchBox(header, context, box, typing);
}

/**
 * The box a search is typed into, under the buttons.
 *
 * Obsidian's own search field, so it has the theme's look and its clear
 * button without either being made here. The box from the last draw is handed
 * back when there was one, with the cursor put back in it if that is where it
 * was; only opening the search makes a new one.
 *
 * Escape shuts it, which is also what clears it: a search is something you do
 * to find one paper, not a view of the queue to leave standing.
 */
function searchBox(header: HTMLElement, context: Context, kept: HTMLElement | null, typing: boolean): void {
	if (kept) {
		header.appendChild(kept);
		if (typing) kept.querySelector('input')?.focus();
		return;
	}

	const box = header.createDiv({ cls: 'paper-trail-search' });
	const search = new SearchComponent(box).setPlaceholder('Search papers…');

	// A redraw reads every note in the vault, so it waits for a pause in the
	// typing rather than following each key. Not while a word is still being
	// composed in an input method either, which a redraw would cut short. And
	// not at all once the box is gone, which Escape may have done in the pause.
	let composing = false;
	const redraw = debounce(
		() => {
			if (box.isConnected && !composing) renderQueue(paneOf(box), context);
		},
		150,
		true,
	);
	search.onChange((value) => {
		query = value;
		redraw();
	});
	search.inputEl.addEventListener('compositionstart', () => (composing = true));
	search.inputEl.addEventListener('compositionend', () => {
		composing = false;
		redraw();
	});
	search.inputEl.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		query = null;
		renderQueue(paneOf(box), context);
	});
	search.inputEl.focus();
}

/**
 * Pick the collection to show, from every collection in the libraries the
 * queue reads. Their collection lists are asked for first, since a library
 * read as a whole hasn't needed them until now.
 */
async function pickCollection(context: Context): Promise<void> {
	// Only the libraries the sources read now: one whose source was taken off
	// is still held, but no longer kept current.
	const read = contents()
		.map((library) => library.group)
		.filter((group) => context.settings.sources.some((source) => source.group === group));
	await Promise.all(read.map((group) => refreshCollections(group)));
	const contact = lastContact();
	if (contact !== null && !contact.reachable) {
		new Notice(contact.reason);
		return;
	}
	const choices = collectionChoices(libraryChoices().filter((library) => read.includes(library.group)));
	if (choices.length === 0) {
		new Notice("Zotero doesn't have any collections in the libraries the queue reads. Make one in Zotero, then try again.");
		return;
	}

	const all: ShownChoice = { shown: { group: null, collection: '' }, label: 'All papers' };
	const offered = shownCollection() === null ? choices : [all, ...choices];
	const picked = await suggest(context.app, offered, (choice) => choice.label, 'A collection to show, with the collections in it');
	if (!picked) return;
	showCollection(context.app, picked === all ? null : picked.shown);
	// Its library's collection list is now kept current, for the collections inside it.
	void refreshLibrary(context.settings.sources);
}

/**
 * The line saying the pane is narrowed, with the way back. The pane only: a
 * block that names its collection is narrowed by its own note, which is
 * where you'd look to see which one.
 */
function shownLine(root: HTMLElement, context: Context, label: string): void {
	const line = root.createDiv({ cls: 'paper-trail-shown' });
	line.createDiv({ cls: 'paper-trail-shown-label', text: `Only papers in ${label}` });
	line.createEl('button', { text: 'Show all' }).addEventListener('click', () => showCollection(context.app, null));
}

/** The collection each block that names one shows, by the element it draws into. */
const fixed = new WeakMap<HTMLElement, ShownChoice>();

/** The list a row is in, which a triage sitting started from it goes on through. */
function scopeOf(el: HTMLElement): Scope {
	const root = paneOf(el);
	return inSidebar(root) ? 'pane' : { only: fixed.get(root) ?? null };
}

/**
 * A block that can't show its queue yet, or at all, says why in its place: a
 * line it doesn't understand, a collection Zotero doesn't have, or a wait for
 * Zotero's collection list.
 */
export function renderBlockMessage(root: HTMLElement, text: string, problem: boolean): void {
	fixed.delete(root);
	root.empty();
	root.addClass('paper-trail', 'paper-trail-block');
	if (problem) root.createDiv({ cls: 'paper-trail-offline' }).createDiv({ cls: 'paper-trail-offline-reason', text });
	else root.createDiv({ cls: 'pane-empty', text });
}

/** Ask Zotero now, and say what it said: always when it is not there, and what it found unless told to be quiet. */
async function recheck(root: HTMLElement, context: Context): Promise<void> {
	const moved = await refreshLibrary(context.settings.sources);
	renderQueue(paneOf(root), context);

	const contact = lastContact();
	if (contact !== null && !contact.reachable) new Notice(contact.reason);
	else say(context, moved ? 'Zotero had something new.' : 'Nothing new in Zotero.');
}

/**
 * How far the status bar reaches over the foot of the list.
 *
 * Obsidian floats it at `position: fixed; bottom: 0; right: 0` and adds no
 * clearance for it anywhere, so every pane in the right sidebar runs underneath
 * it. For most that is invisible, because their content scrolls past and only
 * the last row is ever under there. The record is pinned to the floor of this
 * one, so it lives there.
 *
 * Measured rather than assumed, which is the whole point. A theme that hides
 * the bar, floats it somewhere else, or sets `--status-bar-position` so it sits
 * in the layout instead of over it, answers zero here and gets no padding: a
 * gap held open for something that is not there would be worse than the overlap
 * it was meant to fix.
 *
 * What the list already keeps clear counts towards it, so this asks for the
 * shortfall and not for the whole height. Both numbers come from boxes that do
 * not move when the answer is applied, or applying it would change the question.
 */
function clearance(root: HTMLElement, files: HTMLElement): number {
	if (!inSidebar(root)) return 0;

	const bar = root.doc.querySelector<HTMLElement>('.status-bar');
	if (!bar?.isShown()) return 0;

	const over = bar.getBoundingClientRect();
	const list = files.getBoundingClientRect();
	// Beside rather than on top of it, or above its foot entirely: nothing to do.
	if (over.top >= list.bottom || over.right <= list.left || over.left >= list.right) return 0;

	const already = Number.parseFloat(getComputedStyle(files).paddingBottom) || 0;
	return Math.max(0, Math.round(list.bottom - over.top - already));
}

/**
 * How many rows the sections have between them, or null when there is nothing
 * to measure.
 *
 * Null in two cases, and both want the fixed cap. A block in a note is as tall
 * as whatever it holds, so there is no space to fill and filling it would mean
 * pouring four hundred papers onto somebody's dashboard. A sidebar that has not
 * been laid out yet reports nothing, which is the first draw when the pane is
 * opening; the redraw a moment later measures properly.
 *
 * Everything is measured here and counted in `rowsLeft`: the list's own
 * padding, the room kept for the status bar, and every heading that is drawn
 * with the gaps around it, folded and empty ones too.
 *
 * A row's height comes from a heading rather than a constant. They are the
 * same `tree-item-self` markup, and styles.css gives a heading a row's line
 * height, so a theme that gives rows more air gives it to both, and nothing
 * here has to know what a row is worth. The margin under it is a row's too.
 */
function capacity(root: HTMLElement, files: HTMLElement): number | null {
	if (!inSidebar(root)) return null;

	const px = (value: string): number => Number.parseFloat(value) || 0;
	const headings = Array.from(files.querySelectorAll<HTMLElement>('.paper-trail-heading'));
	const first = headings[0];
	if (!first) return null;

	const row = first.offsetHeight + px(getComputedStyle(first).marginBottom);

	const taken = headings.map((el) => {
		const style = getComputedStyle(el);
		return el.offsetHeight + px(style.marginTop) + px(style.marginBottom);
	});
	const list = getComputedStyle(files);
	const tree = files.querySelector<HTMLElement>('.paper-trail-tree');
	const padding = px(list.paddingTop) + px(list.paddingBottom) + (tree ? px(getComputedStyle(tree).paddingBottom) : 0);

	return rowsLeft(files.clientHeight, padding, taken, row);
}

/**
 * Say when the list cannot be trusted, and only then.
 *
 * Silence means working, which is the right default for something that is true
 * almost always: a banner saying "connected" every time you glance at the queue
 * would be noise you learn to stop reading, and then miss on the day it
 * changes. Triage is read from Zotero entirely, so with Zotero closed the queue
 * is not short, it is wrong, and that is worth a line. This is the one place
 * that explains a plugin which has apparently stopped doing anything.
 *
 * Two things can make it wrong and they share a box, because from here they are
 * the same news: what you are looking at is not what you asked for. Zotero
 * being unreachable comes first, since a scope cannot be checked against a
 * Zotero that is not talking and reporting both would be reporting one twice.
 */
function offline(root: HTMLElement, context: Context): void {
	const contact = lastContact();
	const reason = contact !== null && !contact.reachable ? contact.reason : sourcesProblem(context);
	if (reason === null) return;

	// Said once. The sidebar always says it; a block in a note says it only when
	// the sidebar is not there to, so a dashboard with the block on it and the
	// pane open beside it does not carry the same warning twice.
	//
	// It is the block that yields rather than the pane, because the pane is the
	// one that is always about this and the block is a guest on somebody's note.
	if (!inSidebar(root) && sidebarShowing(context.app)) return;

	const box = root.createDiv({ cls: 'paper-trail-offline' });
	box.createDiv({ cls: 'paper-trail-offline-reason', text: reason });
	// The same icon the note title bar uses to refresh from Zotero, because it
	// is the same gesture: go and ask Zotero again. The reason beside it is
	// already carrying the words, so the button does not need to repeat them.
	iconButton(box, 'refresh-cw', 'Try again', () => {
		void refreshLibrary(context.settings.sources).then(() => renderQueue(root, context));
	});
}

/** Whether this is the sidebar's own copy of the queue, rather than a block in a note. */
function inSidebar(root: HTMLElement): boolean {
	return root.closest(`.workspace-leaf-content[data-type='${QUEUE_VIEW}']`) !== null;
}

/**
 * Whether the sidebar is on screen right now.
 *
 * `isShown` rather than "a leaf of this type exists", and the difference is the
 * whole point: a queue in a collapsed sidebar, or on a tab behind the file
 * explorer, is a leaf that exists and a pane nobody can read. Counting those as
 * showing would hide the warning in the block and leave it nowhere.
 */
function sidebarShowing(app: App): boolean {
	return app.workspace.getLeavesOfType(QUEUE_VIEW).some((leaf) => leaf.view.containerEl.isShown());
}

/**
 * Which sections have been opened out, for as long as the pane stays open.
 *
 * Cleared when the sidebar opens, because an expansion is a thing you did to
 * find one paper rather than a preference, and a queue that came back showing
 * four hundred rows would have given up the cap that makes it readable.
 */
const expanded = new Set<Task>();

/**
 * Which sections have been folded away, for as long as the pane stays open.
 *
 * Session-scoped like `expanded`, and for the same reason turned round: a
 * stage you collapsed because you are not reading today is not a standing
 * instruction to hide it, and the queue's whole job is saying what is
 * outstanding. It comes back open, and folding it again is one click.
 *
 * Triage is the exception, and `startsShut` says when. `opened` holds a stage
 * that is open, by starting that way or because you opened it, for as long as
 * the pane stays open.
 */
const collapsed = new Set<Task>();
const opened = new Set<Task>();

/**
 * The stage the pane shows alone, at its full height, or null for all of
 * them. `stageAlone` says when it still stands.
 *
 * The pane's answer to a stage with more papers than it has room for, where a
 * block's is `expanded`. Opening them in place made the pane one long list
 * with no way back but folding, and pushed the other stages out of sight.
 * Session-scoped like the folds, and cleared with them when the pane opens.
 */
let alone: Task | null = null;

/** Give the pane back to every stage, and the keyboard to the heading it left. */
function showAll(pane: HTMLElement, context: Context): void {
	const left = alone;
	alone = null;
	renderQueue(pane, context);
	if (left !== null) pane.querySelector<HTMLElement>(`[data-task='${left}'] > .paper-trail-heading`)?.focus();
}

/**
 * Whether a stage is folded now: by you, or by starting that way.
 *
 * How a stage starts is settled the first time the queue has papers to show,
 * and kept, so Triage doesn't fold itself while you work through it, or open
 * itself because you finished the last claim. Not before that: the first draw
 * is often from an empty library still waiting for Zotero.
 */
function isFolded(task: Task, rows: ReadonlyMap<Task, readonly Row[]>): boolean {
	if (!collapsed.has(task) && !opened.has(task) && [...rows.values()].some((list) => list.length > 0)) {
		(startsShut(task, rows) ? collapsed : opened).add(task);
	}
	return collapsed.has(task);
}

/** Fold a stage, or open it, whichever it isn't now. */
function refold(task: Task, rows: ReadonlyMap<Task, readonly Row[]>): void {
	if (isFolded(task, rows)) {
		collapsed.delete(task);
		opened.add(task);
	} else {
		collapsed.add(task);
	}
}

/**
 * What the pane is being searched for, or null when the search box is shut.
 *
 * Session-scoped like the folds, and cleared with them when the pane opens: a
 * search is how you find one paper, and a queue that came back narrowed to
 * whatever you last looked for would be hiding the rest of it.
 */
let query: string | null = null;

/**
 * The element the whole queue was drawn into.
 *
 * Redrawing from a section would nest a second copy of the queue inside the
 * first, and both the fold and the more link redraw.
 */
function paneOf(el: HTMLElement): HTMLElement {
	return el.closest<HTMLElement>('.paper-trail') ?? el;
}

/**
 * A button in this pane: an icon, labelled for the tooltip and for a screen
 * reader. Used by a row's actions and by the offline banner's retry.
 *
 * `clickable-icon` is Obsidian's own class for exactly this, so the button
 * picks up the hover, focus and theme treatment every other icon button in the
 * app has rather than an approximation of it made here.
 */
function iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void, extra = ''): void {
	const button = parent.createEl('button', {
		cls: `clickable-icon ${extra}`.trim(),
		attr: { 'aria-label': label },
	});
	setIcon(button, icon);
	button.addEventListener('click', (event) => {
		// A row is clickable too, and its click means "open this". Without this
		// a button would fire its own action and the row's underneath it.
		event.stopPropagation();
		onClick();
	});
}

/**
 * One row of the tree, in Obsidian's own nav markup.
 *
 * The classes are not decoration. A sidebar that styles itself independently
 * looks like a guest in the pane next to the file explorer, and matching by
 * copying font sizes only matches the theme you happened to test. Emitting
 * `tree-item` means the indentation, the type scale, the hover and the active
 * colour all arrive from whatever theme is installed, and keep arriving when it
 * changes.
 */
function treeRow(
	parent: HTMLElement,
	text: string,
	onClick: () => void,
	icon?: string,
	trail: TrailStep[] | null = null,
): HTMLElement {
	const item = parent.createDiv({ cls: 'tree-item nav-file' });
	const self = item.createDiv({
		cls: 'tree-item-self nav-file-title is-clickable',
		attr: { tabindex: '0' },
	});
	// Before the title, in the row's own padding, so the title stays in line
	// with the rows around it.
	if (icon) setIcon(self.createDiv({ cls: 'tree-item-icon paper-trail-decided-icon' }), icon);
	trailCell(self, trail);
	self.createDiv({
		cls: 'tree-item-inner nav-file-title-content',
		text,
	});

	// The whole row, not just the words, which is how every other nav item in
	// the app behaves. `tabindex` and the key handler are what the anchor this
	// replaced gave for free: a row a keyboard cannot reach is not a row.
	self.addEventListener('click', onClick);
	self.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		onClick();
	});
	return self;
}

/**
 * The trail before a row's title: one short bar per pass, filled for done,
 * outlined for where the paper is, and dim for what's still to come.
 *
 * Drawn on every row, empty where there's no trail (Triage, the more link,
 * Deferred and Filed), so every title starts on one column and a trail is
 * read by position down the list. Its words are its tooltip.
 */
function trailCell(self: HTMLElement, trail: TrailStep[] | null): void {
	if (trail === null) return;
	const cell = self.createDiv({ cls: 'paper-trail-trail' });
	if (trail.length === 0) return;
	// An image with a label, which is how a screen reader is told what a row of
	// bars means. A plain div's label is ignored.
	cell.setAttribute('role', 'img');
	cell.setAttribute('aria-label', trailWords(trail));
	for (const step of trail) cell.createDiv({ cls: `paper-trail-step is-${step.at}` });
}

/**
 * Mark the row for the note you are looking at.
 *
 * `is-active` is the class the file explorer puts on the file you have open, so
 * the pane picks up whatever the theme already does for it and a paper is
 * marked here the same way it would be there.
 *
 * Kept off the redraw path on purpose. Following the cursor is a class on one
 * row; a redraw reads every note in the vault and rebuilds the tree, which is a
 * great deal of work to move a highlight, and it would throw away the scroll
 * position every time you changed tab.
 */
/**
 * Whether a row is the note you are already looking at.
 *
 * The same question `highlight` asks to mark a row active, and deliberately
 * the same answer: the row wearing the active colour is exactly the row whose
 * click does nothing. `getActiveFile` rather than the active view, because
 * clicking in this pane is what moves focus into it, and the file you were
 * last reading is the one that question is about.
 */
function showing(app: App, note: NoteState): boolean {
	return app.workspace.getActiveFile()?.path === note.path;
}

function highlight(root: HTMLElement, app: App): void {
	const active = app.workspace.getActiveFile()?.path ?? null;
	for (const row of Array.from(root.querySelectorAll<HTMLElement>('.tree-item-self[data-path]'))) {
		row.toggleClass('is-active', row.dataset.path === active);
	}
}

/** What a folding section of the tree needs to draw itself. */
interface Folder {
	label: string;
	/** The section's own mark, on the column every other section's sits on. */
	icon: string;
	hint: string;
	count: number;
	open: boolean;
	/** How it folds, or nothing to draw it open with no fold at all, which is what a search does. */
	toggle?: () => void;
	/**
	 * The way back from a section that has the pane to itself. Its header is
	 * what you click, as with a fold, but it never folds and says so by having
	 * no arrow after its name.
	 */
	back?: () => void;
	/** What a right-click on its header offers, if anything. */
	menu?: (event: MouseEvent, header: HTMLElement) => void;
	/**
	 * A section at the top of the tree, headed by a label rather than a row:
	 * the stages and the record. The groups inside Triage are folders in it.
	 */
	heading?: boolean;
}

/**
 * One folding section, in Obsidian's own nav markup.
 *
 * Shared by the stages and the two sections under them: the chevron, the flair
 * count, the click and keydown pair, and dropping the children rather than
 * hiding them. Two copies of markup this fiddly drift apart on the first change.
 *
 * Hands back the element to draw rows into, or null when there are none to
 * draw: a section that is empty, or one that is shut.
 */
function folder(root: HTMLElement, { label, icon, hint, count, open, toggle, back, menu, heading }: Folder): HTMLElement | null {
	// An empty section cannot be folded: there is nothing behind the chevron,
	// and offering one would be a control that does nothing.
	const empty = count === 0;
	const click = back ?? toggle;
	const fixed = empty || click === undefined;
	const shut = !fixed && !back && !open;

	// A section is a folder and its papers are the files in it, which is what
	// the nav classes mean. The count goes in the flair slot, where the file
	// explorer already puts a number beside a folder.
	const el = root.createDiv({
		cls: `tree-item nav-folder${shut ? ' is-collapsed' : ''}${empty ? ' paper-trail-stage-empty' : ''}`,
	});
	const header = el.createDiv({
		cls: `tree-item-self nav-folder-title${fixed ? '' : ' is-clickable'}${fixed || back ? '' : ' mod-collapsible'}${heading ? ' paper-trail-heading' : ''}`,
		attr: fixed ? { 'aria-label': hint } : { 'aria-label': hint, tabindex: '0' },
	});

	// One mark, and it stays, with no chevron swapped in on hover. The icon is
	// how you find a section without reading it, and the one under the cursor is
	// the one you are about to act on, so a swap would make the row you point at
	// the one that stops saying what it is.
	setIcon(header.createDiv({ cls: 'tree-item-icon paper-trail-stage-icon' }), icon);
	header.createDiv({ cls: 'tree-item-inner nav-folder-title-content', text: label });
	header.createDiv({ cls: 'tree-item-flair-outer' }).createSpan({ cls: 'tree-item-flair', text: String(count) });
	if (menu) header.addEventListener('contextmenu', (event) => menu(event, header));

	if (empty) return null;
	if (click === undefined) return el.createDiv({ cls: 'tree-item-children nav-folder-children' });

	// The count stays visible while folded, which is the point of folding one:
	// a section you are not working today should say how much it is holding
	// without spending the rows to do it.
	header.addEventListener('click', click);
	header.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		click();
	});

	// Obsidian styles `is-collapsed` but does not hide anything with it: the
	// file explorer drops the children instead. So does this.
	if (shut) return null;

	return el.createDiv({ cls: 'tree-item-children nav-folder-children' });
}

/**
 * A section's header, and the empty box its rows will go in.
 *
 * Drawn before any row is, because that is what makes the pane measurable: the
 * scrolling container is sized by the pane rather than by its contents, so with
 * every header in place and no rows at all, the height left over is exactly the
 * height the rows have to share.
 */
function section(
	root: HTMLElement,
	context: Context,
	{ task, stageIcon, label, hint }: TaskDefinition,
	rows: Row[],
	all: ReadonlyMap<Task, readonly Row[]>,
	searching: boolean,
	lone: boolean,
): HTMLElement | null {
	// With the pane to itself, the stage's own mark gives its place to the way
	// back: there is no other stage to tell it from, and the arrow sits where
	// the eye already goes to see which stage this is.
	const children = lone
		? folder(root, {
				heading: true,
				label,
				icon: 'arrow-left',
				hint: 'Back to all stages',
				count: rows.length,
				open: true,
				back: () => showAll(paneOf(root), context),
			})
		: folder(root, {
				heading: true,
				label,
				icon: stageIcon,
				hint,
				count: rows.length,
				open: !isFolded(task, all),
				// A search that finds a paper and leaves it behind a fold has not found it.
				toggle: searching
					? undefined
					: () => {
							refold(task, all);
							renderQueue(paneOf(root), context);
						},
			});
	// Which stage this is, for whoever has to find its heading again.
	root.lastElementChild?.setAttribute('data-task', task);
	return children;
}


/**
 * Which source groups under Triage have been folded, by `foldKey`, for as long
 * as the pane stays open. Session-scoped like `collapsed`, for the same reason.
 */
const shutSources = new Set<string>();

/** The source a group came from, or null for the notes in none of them. */
function sourceOf(group: SourceGroup, sources: Source[]): Source | null {
	return group.source === null ? null : (sources[group.source] ?? null);
}

/** A source group's name in `shutSources`: where it is, so it survives the list being reordered. */
function foldKey(source: Source | null): string {
	return source === null ? 'none' : `${source.group ?? 'mine'}/${source.collection}`;
}

function isShut(group: SourceGroup, sources: Source[]): boolean {
	return shutSources.has(foldKey(sourceOf(group, sources)));
}

/** Each group's size and whether it's open, for `fit`. A search opens them all. */
function sizes(groups: SourceGroup[], sources: Source[], searching: boolean): Group[] {
	return groups.map((group) => ({ count: group.rows.length, open: searching || !isShut(group, sources) }));
}

/**
 * Triage, a folding group per source, in the order of Papers from, with the
 * rows `fitGroups` gives each. An opened section shows every row, as it does
 * without groups.
 */
function groupRows(
	children: HTMLElement,
	context: Context,
	groups: SourceGroup[],
	shown: number | null,
	searching: boolean,
	all: boolean,
): void {
	const sources = context.settings.sources;
	const libraries = libraryChoices();
	const shares = all ? groups.map((group) => group.rows.length) : fitGroups(sizes(groups, sources, searching), shown);

	for (const [n, group] of groups.entries()) {
		const source = sourceOf(group, sources);
		const index = group.source;
		const name = source ? sourceName(source, libraries) : 'Other papers';
		const key = foldKey(source);
		const rows = folder(children, {
			label: name,
			icon: !source ? 'file-question' : source.collection ? 'folder' : source.group === null ? 'library' : 'users',
			hint: source
				? `Papers from ${name}. Right-click to change where its new papers go.`
				: "Papers with a note that Paper Trail can't match to a source under Papers from. Zotero may not have sent their library yet, or they aren't in any of your sources.",
			count: group.rows.length,
			open: !shutSources.has(key),
			toggle: searching
				? undefined
				: () => {
						if (shutSources.has(key)) shutSources.delete(key);
						else shutSources.add(key);
						renderQueue(paneOf(children), context);
					},
			menu: source && index !== null ? (event, header) => sourceMenu(context, source, header, event) : undefined,
		});
		if (!rows) continue;
		sectionRows(rows, context, 'triage', group.rows, shares[n] ?? DEFAULT_ROWS);
	}
}

/**
 * What a right-click on a source group offers: where its new papers go, and
 * taking it off the list.
 *
 * The settings stay where a source is stored and added. These two are here
 * because you decide them while you're going through the source's papers.
 * Switching moves only the papers you haven't decided on, since a decision is
 * in the paper's note. Taking a source off loses nothing: a paper with a note
 * stays, and adding the source again brings the rest back (`canRemove`).
 *
 * Found again by where it is rather than by its place in the list, which the
 * settings or another view may have changed since this was drawn.
 */
function sourceMenu(context: Context, drawn: Source, header: HTMLElement, event: MouseEvent): void {
	const sources = context.settings.sources;
	const index = sources.findIndex((entry) => sameSource(entry, drawn));
	const source = sources[index];
	if (!source) return;
	event.preventDefault();
	const name = sourceName(source, libraryChoices());
	const save = async (next: Source[]): Promise<void> => {
		context.settings.sources = next;
		await context.saveSettings();
		settingsChanged(context.app);
	};

	const menu = new Menu();
	for (const triage of [true, false]) {
		menu.addItem((item) =>
			item
				.setTitle(triage ? 'Triage first' : 'Straight to Read')
				.setChecked(source.triage === triage)
				.onClick(() => {
					if (source.triage === triage) return;
					attempt(save(withTriage(sources, index, triage)), 'source-triage');
				}),
		);
	}
	if (canRemove(sources)) {
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle('Stop taking papers from here')
				.setIcon('x')
				.onClick(() => {
					attempt(
						save(sources.filter((_, n) => n !== index)).then(() =>
							say(context, `Papers no longer come from ${name}. Papers that have a note stay. To bring the rest back, add it again under Settings → Paper Trail → Papers from.`),
						),
						'source-remove',
					);
				}),
		);
	}

	if (event.clientX === 0 && event.clientY === 0) {
		const box = header.getBoundingClientRect();
		menu.showAtPosition({ x: box.left, y: box.bottom });
	} else {
		menu.showAtMouseEvent(event);
	}
}

/** The papers themselves, once it is known how many of them there is room for. */
function sectionRows(
	children: HTMLElement,
	context: Context,
	stage: Task,
	rows: Row[],
	shown: number,
): void {
	for (const entry of rows.slice(0, shown)) {
		// The task is the row's, not the section's. A pending paper sits in the
		// section the triage setting sends it to, and what it is asking for is what
		// putting it in Zotero meant, which is not always what the section is named
		// for.
		const task = rowTask(entry, workflowOf(context.settings));
		if (!task) continue;
		const { action, icon, done, doneIcon } = TASKS[task];

		// A deferral that has come back is marked before its title with the icon
		// its row in Deferred has. Not after: a long title is cut short with an
		// ellipsis, and the mark went with it. Before costs nothing, because a
		// row's icon hangs in the row's own padding and the title stays in line
		// with the rows around it.
		const returned = entry.kind === 'note' && entry.note.due;
		const row = treeRow(
			children,
			rowTitle(entry),
			() => {
				const click = rowClick(entry, task, entry.kind === 'note' && showing(context.app, entry.note));
				if (click === 'open' && entry.kind === 'note') void openNote(context.app, entry.note);
				else if (click === 'act') attempt(act(context, task, entry, scopeOf(children)), task);
			},
			returned ? iconOf(entry.note.state) : undefined,
			trailOf(entry, task, workflowOf(context.settings)) ?? [],
		);

		if (entry.kind === 'note') row.dataset.path = entry.note.path;

		// The condition you set is the tooltip, since it is why the paper is here.
		if (returned) {
			row.addClass('paper-trail-returned');
			row.setAttribute('aria-label', backState(entry.note));
		}

		// Overruling the workflow, on every row rather than only on a filed one.
		row.addEventListener('contextmenu', (event) => rowMenu(context, entry, row, event));

		// At the trailing edge, on the same line as the title.
		const actions = row.createDiv({ cls: 'paper-trail-workflow-actions' });
		// The task's own end first, where it is reachable: a row you are
		// coming back to is more often finished than started again.
		if (done && doneIcon) {
			iconButton(actions, doneIcon, done, () => attempt(finish(context, task, entry), task), 'paper-trail-done');
		}
		// The same thing the row click does, and kept for that reason rather than in
		// spite of it: it is what says in advance where the click goes, and the
		// sections differ, so a row that gave no sign would have to be tried to be
		// known. It also still acts on the row you are already in, where the click
		// does nothing: from further down a note, it is the way back to the heading.
		iconButton(actions, icon, action, () => attempt(act(context, task, entry, scopeOf(children)), task), 'paper-trail-go');
	}

	// The count is honest even when the list is not, because a backlog you
	// cannot see is the thing that stops the queue being worth reading. It also
	// opens, for the paper that is outside what fits and reachable otherwise
	// only by whatever `next` happens to offer.
	//
	// It never says "1 more". This line is a row's height, so hiding one
	// paper behind it costs exactly what showing the paper would and tells you
	// less; `fit` counts that cost, so the last row is always given away.
	//
	// In the pane it gives the stage the whole height, and its heading the way
	// back. A block has no height to give, so there the rest opens in place.
	if (rows.length > shown) {
		treeRow(
			children,
			`${rows.length - shown} more`,
			() => {
				const pane = paneOf(children);
				if (inSidebar(pane)) alone = stage;
				else expanded.add(stage);
				renderQueue(pane, context);
			},
			undefined,
			[],
		).addClass('paper-trail-more');
	}
}

/**
 * Whether each of the two resting sections is open, for as long as the pane
 * stays open.
 *
 * Both shut by default, and that is the whole reason they are allowed to be
 * here. The pane's job is saying what is outstanding, and a list of work that
 * is not opening itself would be taking rows from the backlog to show you
 * something with nothing to do about it. Closed, each costs one line and
 * answers the question it is there for: whether any of this is getting
 * anywhere, and how much you have promised yourself you would come back to.
 */
let openWaiting = false;
let openDecided = false;

/**
 * The two sections under the stages.
 *
 * In the pane only. A block is a guest on somebody's note and carries what is
 * outstanding, which these two are not by definition. Filed is also uncapped
 * on purpose, which is right in a pane that scrolls and wrong in a note, where
 * opening it would push the note's own writing down by every paper you have
 * ever finished; and the open state is shared, so opening it in the pane would
 * open it there too. Anyone who works from a block alone still has the pane a
 * click away, and Export excluded papers lists every deferral with its
 * condition.
 *
 * Deferred above Filed, because between them they are the two halves of "not
 * outstanding" and only one of them is over. A deferral is a promise with a
 * condition attached, which is what the plugin insists on before it will write
 * one; filing it with the papers you finished is how that promise goes quiet.
 * Its own row means a standing count of what you have parked is always in
 * front of you, and the condition you set is on each row.
 *
 * Neither is counted in "N outstanding" and neither is ever offered by `next`.
 * A parked paper is parked, and a section that fed back into the queue would
 * be overruling the decision you made.
 *
 * One box, which is the hook the auto margin hangs on. Inside the list rather
 * than under it: two scrolling boxes in one pane means a wheel that stops
 * working halfway down for no reason you can see.
 */
function foot(root: HTMLElement, context: Context, waiting: Settled[], done: Settled[], searching: boolean): void {
	const box = root.createDiv({ cls: 'paper-trail-decided' });

	// Shut by default is for a list you are glancing at. A search is looking for
	// one paper, and the one you ruled out years ago is in here if anywhere, so
	// both open while it is on and go back to how you left them after.
	resting(box, context, waiting, {
		...RESTING.deferred,
		open: openWaiting,
		toggle: searching
			? undefined
			: () => {
					openWaiting = !openWaiting;
					renderQueue(paneOf(root), context);
				},
	});

	resting(box, context, done, {
		...RESTING.filed,
		open: openDecided,
		toggle: searching
			? undefined
			: () => {
					openDecided = !openDecided;
					renderQueue(paneOf(root), context);
				},
	});
}

/**
 * One of the two sections of papers nothing is outstanding for.
 *
 * Drawn at zero, dimmed, exactly like a stage. The pane should be the same
 * shape every time you look at it, and a dimmed row teaches where a section
 * will be.
 *
 * Every paper in it, uncapped. A cap would hide the oldest decisions, which
 * are the ones worth the most: the reason to keep a record is the paper you
 * ruled out long enough ago to have forgotten ruling on.
 */
function resting(
	box: HTMLElement,
	context: Context,
	rows: Settled[],
	spec: Omit<Folder, 'count'>,
): void {
	const children = folder(box, { ...spec, count: rows.length, heading: true });
	if (!children) return;

	for (const entry of rows) {
		// Nothing to do for the one you are already reading, and here that is the
		// whole of it: these rows have no button and no second place to go.
		const row = treeRow(
			children,
			entry.note.title,
			() => {
				if (!showing(context.app, entry.note)) void openNote(context.app, entry.note);
			},
			undefined,
			[],
		);
		// No icon of its own, which on Deferred repeated the header's clock down
		// the list. On Filed the icon was the one thing telling a dropped paper
		// from an assessed one at a glance, and that is given up on purpose: the
		// outcome and its reason are in the tooltip, which a screen reader reads.
		row.dataset.path = entry.note.path;
		row.setAttribute('aria-label', decidedWords(entry.note));
		row.addEventListener('contextmenu', (event) => rowMenu(context, { kind: 'note', note: entry.note }, row, event));
	}
}

/** What a returned row is, in words: that it is back, and why it was away. */
function backState(note: NoteState): string {
	const why = note.reason ? `: ${note.reason}` : '';
	const when = note.decided ? ` · deferred ${note.decided}` : '';
	return `Back from Deferred${why}${when}`;
}

/**
 * A row's right-click menu: the paper's menu from `paper-menu.ts`, which is its
 * row's own steps and the statuses that would move it, the same one its note
 * has in the file explorer.
 *
 * On every row, not just a filed one. Reaching a paper's states only from
 * inside its note is a long way round for a list whose whole subject is what
 * state things are in.
 *
 * Right-click rather than another icon. A row's trailing edge already carries
 * the one or two things the paper is actually waiting for, and hanging a third
 * button on every row for the occasion you overrule the workflow would pay in
 * every row for a few of them. Reconsidering is not rare enough to leave out,
 * though: a deferral is a promise to come back and this is where it resurfaces,
 * and a paper dropped on its abstract is exactly the one a citation sends you
 * back to two years later.
 *
 * No heading naming the paper's state over them. A line you cannot press
 * spends itself saying what you already knew: you right-clicked that row. The
 * words are on the row, as the label a screen reader reads.
 *
 * Not drag and drop, which the shape of the workflow will not support. Claim
 * and Assessment are not states you can put a paper into: they mean the reading
 * is finished and the heading is still empty, so dropping a paper on Assessment
 * would land it in Claim whenever the claim is unwritten, and dropping one on
 * Claim would land it in Filed whenever the claim is written. A target that
 * takes the paper somewhere other than where you dropped it is worse than a
 * menu that names each state, which is what this is.
 */
function rowMenu(context: Context, row: Row, el: HTMLElement, event: MouseEvent): void {
	// A paper that has no note yet is offered the statuses as well, and gets one
	// written by the decision, exactly as it would from the chooser.
	const menu = new Menu();
	if (!paperMenu(menu, context, row, scopeOf(el))) return;
	event.preventDefault();

	// What a row offers that its note in the file explorer doesn't: the other
	// half of the paper, its note or its PDF, and where it sits in the queue.
	const task = rowTask(row, workflowOf(context.settings));
	const aside = task ? asideOf(task, row) : null;
	if (aside === 'make-note' && row.kind === 'pending') {
		menu.addItem((item) =>
			item
				.setTitle('Make note')
				.setIcon('file-plus')
				.onClick(() => attempt(makeNote(context, row.item), 'note')),
		);
	} else if (aside === 'open-note' && row.kind === 'note') {
		menu.addItem((item) =>
			item
				.setTitle('Open note')
				.setIcon('file-text')
				.onClick(() => attempt(openNote(context.app, row.note), 'note')),
		);
	} else if (aside === 'open-pdf' && row.kind === 'note') {
		menu.addItem((item) =>
			item
				.setTitle('Open in Zotero')
				.setIcon('external-link')
				.onClick(() => attempt(openInZotero(context, row.note), 'zotero')),
		);
	}
	if (task && canPrioritise(task, row)) {
		const first = row.kind === 'note' && row.note.priority;
		menu.addItem((item) =>
			item
				.setTitle(first ? 'Move back into order' : 'Move to the top')
				.setIcon(first ? 'arrow-down' : 'arrow-up')
				.onClick(() => attempt(setPriority(context, row, !first), 'priority')),
		);
	}

	// The context-menu key raises this event too, and arrives with no pointer to
	// anchor to. Without this the menu would open in the corner of the screen
	// for anyone not using a mouse.
	if (event.clientX === 0 && event.clientY === 0) {
		const box = el.getBoundingClientRect();
		menu.showAtPosition({ x: box.left, y: box.bottom });
	} else {
		menu.showAtMouseEvent(event);
	}
}

/**
 * The sidebar. Same list as the block, but it does not depend on you being on
 * the note that happens to carry one.
 */
export class QueueView extends ItemView {
	constructor(
		leaf: WorkspaceLeaf,
		private readonly context: Context,
	) {
		super(leaf);
	}

	getViewType(): string {
		return QUEUE_VIEW;
	}

	getDisplayText(): string {
		return 'Reading queue';
	}

	/**
	 * The plugin's own mark, shared with the ribbon so the tab and the button
	 * that opens it are recognisably the same thing.
	 *
	 * A stack of papers, which is what the queue holds. Not a checklist, which
	 * promises a pipeline this is not, and not a stamp: at ribbon size its handle
	 * and base reduce to a blob, and a stamp means approved, which is one outcome
	 * of several.
	 */
	getIcon(): string {
		return 'file-stack';
	}

	/** The filter goes with the pane, so Next can't follow one nobody can see. */
	async onClose(): Promise<void> {
		showCollection(this.app, null);
	}

	/**
	 * Drawing reads every note in the vault, which is cheap once and wasteful a
	 * hundred times in a row. One save fires one event, but a sync or a git pull
	 * fires one per file, and coalescing those is the difference between a
	 * redraw and a freeze.
	 */
	private readonly redraw = debounce(() => renderQueue(this.contentEl, this.context), 200, true);

	/**
	 * The redraw a note's own change asks for, held while you are writing it.
	 *
	 * Typing in a paper changes the metadata cache, and the queue redraws on every
	 * change: it reads every note in the vault and rebuilds the tree, mid-sentence,
	 * for a keystroke that moves no row. This holds it until you leave the note.
	 */
	private readonly writing = new WhileWriting(this.app, () => this.redraw());

	/** Redraw after a resize, once the dragging has stopped rather than during it. */
	private readonly refit = debounce(() => renderQueue(this.contentEl, this.context), 250, false);

	/**
	 * Ask Zotero what has changed. The redraw, if one is due, comes from
	 * `onLibraryChange`, which tells every view drawing the library and not only
	 * the one that asked.
	 *
	 * Coalesced because the events that call it arrive in bursts.
	 */
	private readonly catchUp = debounce(() => void refreshLibrary(this.context.settings.sources), 300, true);

	async onOpen(): Promise<void> {
		expanded.clear();
		collapsed.clear();
		opened.clear();
		shutSources.clear();
		showCollection(this.app, null);
		openWaiting = false;
		openDecided = false;
		query = null;
		alone = null;
		renderQueue(this.contentEl, this.context);

		// Escape is the other way back from a stage that has the pane to itself.
		this.registerDomEvent(this.contentEl, 'keydown', (event) => {
			if (event.key !== 'Escape' || event.defaultPrevented || alone === null) return;
			event.preventDefault();
			showAll(this.contentEl, this.context);
		});

		// Draw first from what is already known, then ask Zotero, which redraws if
		// the answer changed anything. Triage comes entirely from Zotero, so
		// waiting for the request before showing anything would mean an empty pane
		// every time this opens. The first open of a session is the exception:
		// nothing is known yet, `renderQueue` has drawn nothing, and the answer
		// is drawn the moment it comes.
		this.register(
			onLibraryChange(() => {
				if (this.contentEl.hasChildNodes()) this.redraw();
				else renderQueue(this.contentEl, this.context);
			}),
		);
		void refreshLibrary(this.context.settings.sources);

		// A note's own change waits while you are the one writing it. Everything
		// else lands at once: a deletion, a rename, or a paper arriving from a
		// sync has nothing to do with the sentence you are in the middle of.
		this.registerEvent(this.app.metadataCache.on('changed', (file) => this.writing.changed(file)));
		this.registerEvent(this.app.vault.on('delete', this.redraw));
		this.registerEvent(this.app.vault.on('rename', this.redraw));
		this.registerEvent(onSettingsChanged(this.app, this.redraw));
		this.registerEvent(onShownChanged(this.app, this.redraw));

		// Leaving the note is what lets the held change land, and clicking this
		// pane counts as leaving. The same two events move the highlight, which
		// is a class on one row rather than a reason to draw the pane again.
		const left = () => {
			this.writing.flush();
			highlight(this.contentEl, this.app);
		};
		this.registerEvent(this.app.workspace.on('active-leaf-change', left));
		this.registerEvent(this.app.workspace.on('file-open', left));

		// Coming back to Obsidian is the moment you have just saved something in
		// the browser, so it is the moment worth asking. Asking costs one request
		// that almost always answers with nothing, which is the only reason it
		// can be hung on something this frequent.
		this.registerDomEvent(window, 'focus', () => {
			this.catchUp();
			// And on another day than the pane was drawn on, a deferral may be due.
			if (this.contentEl.dataset.day !== today()) this.redraw();
		});

		// How many rows fit is measured from the pane, so a pane that changed
		// size is a pane holding the wrong number of them. Debounced harder than
		// the rest: dragging a sidebar edge is one gesture and hundreds of
		// events, and each redraw reads every note in the vault.
		this.registerEvent(this.app.workspace.on('resize', this.refit));

		// A theme change can hide the status bar, move it, or put it back in the
		// layout, and the room kept clear for it is measured rather than assumed.
		// Nothing else here cares, but nothing else here is cheap to be wrong
		// about: a gap held open for a bar that has gone stays until something
		// else happens to redraw.
		this.registerEvent(this.app.workspace.on('css-change', this.refit));
	}
}

/**
 * Show the sidebar, reusing the leaf it is already in.
 *
 * Called on load exactly once, on the first load after installing, and never
 * again. A plugin that takes sidebar space every time you start Obsidian has
 * decided something about someone else's workspace that was not its to decide;
 * one that never shows you where it lives has left you a ribbon icon and a
 * guess. Once is the difference. Close it and it stays closed, and the block
 * exists for people who would rather it lived in a note.
 */
export async function openQueue(app: App): Promise<void> {
	const existing = app.workspace.getLeavesOfType(QUEUE_VIEW)[0];
	const leaf = existing ?? app.workspace.getRightLeaf(false);
	if (!leaf) return;

	if (!existing) await leaf.setViewState({ type: QUEUE_VIEW, active: true });
	await app.workspace.revealLeaf(leaf);
}
