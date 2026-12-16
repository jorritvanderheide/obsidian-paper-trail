// What the vault and Zotero between them say is still to be done.
//
// Its own module because two halves of the plugin need it and neither should
// depend on the other: the queue draws it, and triage asks it what to show
// next once a decision has been made.
//
// A paper is a note that names a Zotero item, not a note in a particular
// folder, so keying off the frontmatter rather than the path keeps the rules
// independent of the vault's layout.
import { Notice, TFile, type App, type CachedMetadata } from 'obsidian';
import { inTemplates, isPaper } from './core/paper-note';
import {
	isDue,
	markDue,
	nextAfter,
	noteState,
	parked,
	rowsByStage,
	settled,
	type NoteState,
	type Row,
	type Settled,
	type Task,
} from './core/stages';
import { pendingOf, pickable, type Pickable } from './core/pending';
import { unwrittenPaper } from './core/links';
import { place, sourceIndex, sourceProblem } from './core/sources';
import { storedKey, type ItemRef } from './core/zotero';
import { workflowOf, type Settings } from './core/settings';
import { contents, groups, libraryChoices } from './library';
import { isGone, narrowQueue, shownKeys, shownLabel, type Shown, type ShownChoice } from './core/collection-filter';
import { shownCollection, showCollection } from './filter';
import type { Context } from './context';
import { today } from './today';

/** Every note in the vault but the templates, which are never papers. */
export function vaultNotes(app: App, templateFolder: string): TFile[] {
	return app.vault.getMarkdownFiles().filter((file) => !inTemplates(file.path, templateFolder));
}

/** What Obsidian has read of each paper's note, for counting the headings they carry. */
export function paperCaches(app: App, settings: Pick<Settings, 'templateFolder' | 'keyField'>): (CachedMetadata | null)[] {
	return vaultNotes(app, settings.templateFolder)
		.map((file) => app.metadataCache.getFileCache(file))
		.filter((cache) => isPaper(cache?.frontmatter, settings.keyField));
}

/**
 * One note, as the rules see it on its own.
 *
 * Without the rest of the vault, so it cannot say whether a deferral has come
 * back; `paperNote` can. What it can say, it says for the cost of one lookup,
 * which is what a caller asked once for every block of a rendered note needs.
 */
export function noteOf(context: Context, file: TFile): NoteState {
	return noteState(
		context.app.metadataCache.getFileCache(file),
		{ path: file.path, basename: file.basename, created: file.stat.ctime },
		context.settings.keyField,
	);
}

/** Every note in the vault, each read on its own. Templates are not notes. */
function scan(context: Context): NoteState[] {
	return vaultNotes(context.app, context.settings.templateFolder).map((file) => noteOf(context, file));
}

/**
 * Every note in the vault, as the rules see it: with the deferrals that have
 * come back marked, since that is a question about the vault and not the note.
 */
function collect(context: Context): NoteState[] {
	return markDue(scan(context), today());
}

/**
 * One paper, as the rules see it, for everything that shows one note at a time:
 * its title bar, and whether it opens rendered.
 *
 * Without this those two would read a returned deferral as still parked, while
 * the queue beside them showed it back in Reading. Only a deferral can have come
 * back, and only one waiting for another paper needs the rest of the vault to
 * say so, so the scan is paid for by those alone.
 */
export function paperNote(context: Context, file: TFile): NoteState {
	const note = noteOf(context, file);
	if (note.state.reading !== 'deferred') return note;

	const others = note.after === null ? [] : scan(context);
	const due = isDue(note, today(), (key) => others.find((other) => other.key === key));
	return due ? { ...note, due } : note;
}

export function fileOf(app: App, note: NoteState): TFile | null {
	const file = app.vault.getFileByPath(note.path);
	return file instanceof TFile ? file : null;
}

/**
 * What the queue draws: every row by stage, everything parked, and everything
 * already decided, with which source each paper counts for, by its key.
 *
 * All three are worked out here rather than by the pane because they are one
 * sweep of the vault. Reading every note is the expensive half, and doing it
 * three times to answer three halves of one question would treble the cost of
 * a redraw that already fires on every metadata change.
 */
export function queue(context: Context): {
	notes: NoteState[];
	rows: Map<Task, Row[]>;
	waiting: Settled[];
	done: Settled[];
	source: Map<string, number>;
} {
	const notes = collect(context);
	const workflow = workflowOf(context.settings);
	const libraries = contents();
	const keys = notes.flatMap((note) => (note.key === null ? [] : [note.key]));
	const placed = place(libraries, context.settings.sources, context.settings.subcollections);
	const source = sourceIndex(placed);

	// When Zotero got each paper, so a note and a paper with no note yet can be
	// put in one order. Built from every library that was read rather than only
	// what the sources bring in, so a note for a paper outside them still sorts
	// by when Zotero got it.
	const arrived = new Map(
		libraries.flatMap(({ group, items }) =>
			items.flatMap((item) => (item.data.dateAdded ? [[storedKey({ key: item.key, groupID: group }), item.data.dateAdded] as const] : [])),
		),
	);

	return {
		notes,
		rows: rowsByStage(notes, pendingOf(placed, keys), workflow, arrived, source),
		waiting: parked(notes, workflow),
		done: settled(notes, workflow),
		source,
	};
}

/**
 * The queue as the pane shows it: narrowed to the collection the filter names,
 * if any. `shown` is what to call that collection. One Zotero no longer has
 * clears the filter, and says so here, whichever of Next, the triage dialog or
 * a view noticed first.
 *
 * Next uses this, and so does the triage dialog opened from the pane, so they
 * go through what you see. Opened from a block, the dialog goes through the
 * block's list instead (`Scope`). The papers a deferral can wait for don't:
 * you may wait for one outside it.
 */
export function shownQueue(context: Context): ReturnType<typeof queue> & { shown: string | null } {
	const all = queue(context);
	const shown = shownCollection();
	if (shown === null) return { ...all, shown: null };

	const libraries = contents();
	const label = shownLabel(shown, libraryChoices()) ?? 'A collection';
	if (isGone(shown, libraries)) {
		showCollection(context.app, null);
		new Notice(`The collection you were showing isn't in Zotero anymore, so the queue shows all your papers again.`);
		return { ...all, shown: null };
	}
	return { ...narrowed(context, all, shown), shown: label };
}

/** The queue with only one collection's papers, for a block that names one. */
export function collectionQueue(context: Context, shown: Shown): ReturnType<typeof queue> {
	return narrowed(context, queue(context), shown);
}

function narrowed(context: Context, all: ReturnType<typeof queue>, shown: Shown): ReturnType<typeof queue> {
	const libraries = contents();
	const placed = place(libraries, context.settings.sources, context.settings.subcollections);
	return narrowQueue(all, shownKeys(shown, libraries, placed));
}

/** Why the queue is not showing everything the sources ask for, or null. */
export function sourcesProblem(context: Context): string | null {
	return sourceProblem(context.settings.sources, contents(), groups());
}

/**
 * How many papers the sources bring in, notes or not, for the welcome dialog
 * to say what it found.
 */
export function placedCount(context: Context): number {
	return place(contents(), context.settings.sources, context.settings.subcollections).length;
}

/** Every paper the sources bring in, with the note each has, for picking one by name. */
export function papersInSources(context: Context): Pickable[] {
	const notes = new Map(scan(context).flatMap((note) => (note.key === null ? [] : [[note.key, note.path] as const])));
	return pickable(place(contents(), context.settings.sources, context.settings.subcollections), notes);
}

/**
 * Which list a sitting in the triage dialog goes through: the pane's, as its
 * filter has it, or a block's, which is the whole queue or the one collection
 * the block names. The list you opened it from, so the next paper is the next
 * row you can see.
 */
export type Scope = 'pane' | { only: ShownChoice | null };

/** The next paper waiting to be assessed in a scope, skipping one you have just ruled on. */
export function nextTriage(context: Context, decided: string | null, scope: Scope): Row | null {
	const { rows } = scope === 'pane' ? shownQueue(context) : scope.only === null ? queue(context) : collectionQueue(context, scope.only.shown);
	return nextAfter(rows.get('triage') ?? [], decided);
}

/** Whether a link resolves to a file, so following it opens that file. */
export function resolves(context: Context, linkpath: string, sourcePath: string): boolean {
	return context.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath) !== null;
}

/**
 * The paper a link names by its citation key, when it has no note yet, or null
 * to let the link open as it always has.
 *
 * `linkpath` is the link without its heading, as `parseLinktext` gives it,
 * and is resolved from `sourcePath` the way Obsidian resolves it. What the
 * sources bring in is what was last read from Zotero.
 */
export function linkedPaper(context: Context, linkpath: string, sourcePath: string): ItemRef | null {
	const placed = place(contents(), context.settings.sources, context.settings.subcollections);
	const known = () => scan(context).flatMap((note) => (note.key === null ? [] : [note.key]));
	return unwrittenPaper(linkpath, resolves(context, linkpath, sourcePath), placed, known);
}
