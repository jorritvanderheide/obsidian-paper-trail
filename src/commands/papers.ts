// Making a paper's note, and keeping it level with Zotero afterwards.
//
// A note is written by a triage decision, by picking the paper by name with Add
// paper from Zotero, by Make note on a row in Read, or by Move to the top, so
// every file in the vault stands for something somebody did about that paper.
// Picking it is the same act as the connector button: the paper arrives where
// its source sends it, and nothing is decided.
//
// The plugin owns the note from there on, which is what lets it know the shape
// instead of asking: where the claim heading is, which region a sync may
// rewrite, and which frontmatter keys are its own.
import { Notice, TFile, normalizePath } from 'obsidian';
import { PAPER_TEMPLATE } from '../core/templates';
import {
	applyPaperFrontmatter,
	fill,
	isPaper,
	notAPaper,
	managedDiffers,
	paperFrontmatter,
	paperLinks,
	regionBroken,
	replaceRegion,
	renderAnnotations,
} from '../core/paper-note';
import { annotationUrl, inert, itemTitle, noteName, parseItemRef, storesItem, type ApiItem, type ItemRef } from '../core/zotero';
import { applyPriority, arrivalReading, landing, type Reading } from '../core/triage';
import type { Row } from '../core/stages';
import { attachmentAnnotations, changedSince, currentAttachment, itemMetadata, lastContact, SourceError } from '../source';
import { adoptionSummary, planAdoption } from '../core/adoption';
import { pendingRef, type Pending } from '../core/pending';
import { papersInSources, sourcesProblem, vaultNotes } from '../outstanding';
import { refreshLibrary } from '../library';
import { confirmed, suggest } from '../ui/prompt';
import { reveal } from '../ui/reveal';
import { settle } from '../ui/editing';
import { notify, say } from '../ui/notify';
import { statusTagsOf, workflowOf } from '../core/settings';
import { ensureFolder, templateBody } from './seed';
import type { Context } from '../context';

/** Where a new note for this paper would go. */
function notePath(context: Context, item: ApiItem): string {
	return normalizePath(`${context.settings.papersFolder}/${noteName(item)}.md`);
}

/**
 * Write the managed frontmatter. On creation this also stamps the tags and the
 * reading state; on a later sync it must not, because those are answers the
 * user gave and Zotero knows nothing about them.
 */
async function writePaperFrontmatter(
	context: Context,
	file: TFile,
	item: ApiItem,
	ref: ItemRef,
	arriving: Reading | null,
): Promise<void> {
	const managed = paperFrontmatter(item, ref, file.basename);
	await context.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
		applyPaperFrontmatter(frontmatter, managed, arriving, context.settings.keyField, statusTagsOf(context.settings));
	});
}

/**
 * Write the note for a paper, and hand it back.
 *
 * A decision makes one: the first judgement about a paper Zotero holds and the
 * vault has no note for, whether it comes from the triage dialog, the end of a
 * reading or the status chooser. So does picking a paper with Add paper from
 * Zotero, and moving one to the top of its section.
 *
 * `arriving` is the state the paper was in before it had a note, which its
 * source decided: untriaged from one that triages, queued from one that does
 * not. The decision is written over it straight after.
 */
export async function createPaperNote(context: Context, item: ApiItem, ref: ItemRef, arriving: Reading): Promise<TFile> {
	const app = context.app;

	// A note that is already there is the note, not a name collision to fail on.
	// A second decision can reach a pending paper before the queue has noticed
	// the first one's note, from the chooser or the title bar. Checking the
	// key as well as the path is what keeps this from adopting somebody else's
	// note that happens to be called the same thing.
	const path = notePath(context, item);
	const existing = app.vault.getFileByPath(path);
	if (existing instanceof TFile) {
		const frontmatter = app.metadataCache.getFileCache(existing)?.frontmatter;
		if (storesItem(frontmatter?.[context.settings.keyField], ref)) return existing;

		// Something else is already called this. Most likely an empty note made
		// by following a citation to a paper that had none yet, since a citation
		// is a link and Obsidian offers to create what a link points at. Said
		// plainly here, because the alternative is `vault.create` refusing with
		// a message about a file existing and nothing about which paper or why.
		throw new Error(
			`There's already a note at ${path}, and it isn't this paper's.\n` +
				'Rename or move that note, and try again.',
		);
	}

	const attachment = await currentAttachment(ref);

	// A brand new paper usually has no annotations, but one imported with a
	// PDF you had already marked up has all of them, and a note that opens
	// with an empty Annotations section under an annotated paper looks broken.
	const annotations = await attachmentAnnotations(ref, attachment, context.settings.underlines);

	await ensureFolder(app, context.settings.papersFolder);

	const body = fill(await templateBody(app, PAPER_TEMPLATE, context.settings.templateFolder), {
		title: inert(itemTitle(item)),
		links: paperLinks(ref, attachment),
	});

	// Created with an empty frontmatter block rather than none.
	// `processFrontMatter` decides what to replace from the metadata cache,
	// which has not indexed a file this new, and on a file with no block it
	// ate the first two lines: the `# Title` and the blank after it. Given a
	// real block to edit, it edits that.
	//
	// The annotations go in before the file exists rather than through a sync
	// afterwards, for the same reason: a sync reads the note's frontmatter from
	// the cache, finds no Zotero key on a file this new, and quietly does
	// nothing.
	const file = await app.vault.create(path, `---\n---\n${replaceRegion(body, renderAnnotations(annotations))}`);
	await writePaperFrontmatter(context, file, item, ref, arriving);
	// Broken markers in the template make every new note one whose annotations
	// never come in, since a sync leaves broken markers alone. Said here, where
	// the template is the reason, and not on every note's open.
	if (regionBroken(body)) {
		const template = normalizePath(`${context.settings.templateFolder}/${PAPER_TEMPLATE.file}`);
		new Notice(
			`The annotations in ${file.basename} weren't added, because the lines that mark where they go are missing or doubled in your template, ${template}. Keep one <!--paper-trail--> line and one <!--/paper-trail--> line below it there, do the same in this note, and refresh it.`,
		);
	}
	return file;
}

/**
 * Pick a paper from the sources by name, and open its note, writing the note
 * first when it has none.
 *
 * The other way in besides the queue, for the paper you already know you want.
 * No question is asked: the note arrives where the paper's source sends it,
 * the state the queue already showed it in, and every decision stays the
 * queue's and the chooser's to make.
 */
export async function addPaper(context: Context): Promise<void> {
	await refreshLibrary(context.settings.sources);
	const papers = papersInSources(context);
	if (papers.length === 0) {
		const contact = lastContact();
		throw new Error(
			(contact?.reachable === false ? contact.reason : null) ??
				sourcesProblem(context) ??
				'There are no papers in Zotero under Papers from yet. Add one to Zotero, or check Settings → Paper Trail → Papers from.',
		);
	}

	const paper = await suggest(
		context.app,
		papers,
		(entry) => entry.title,
		'Add paper from Zotero',
		(entry) => [entry.authors.join(', '), entry.year, entry.note === null ? null : 'Has a note'].filter((part) => part).join(' · '),
	);
	if (!paper) return;

	await makeNote(context, paper);
}

/**
 * Open a paper's note, writing it first when it has none, and then say where
 * the paper is. A new note arrives in the state its source gives a new paper,
 * which is where the queue already showed it, so nothing is decided.
 *
 * Add paper from Zotero ends here, and so does Make note on a row in Read,
 * which is for the notes you take while you read. Asked again here, because
 * the row may be older than a note written since.
 */
export async function makeNote(context: Context, paper: Pick<Pending, 'key' | 'triage'>): Promise<void> {
	const known = papersInSources(context).find((entry) => entry.key === paper.key)?.note ?? null;
	const existing = known === null ? null : context.app.vault.getFileByPath(known);
	if (existing) {
		await reveal(context.app, existing);
		return;
	}

	const ref = pendingRef(paper);
	const arriving = arrivalReading(paper.triage);
	const file = await createPaperNote(context, await itemMetadata(ref), ref, arriving);
	await reveal(context.app, file);
	say(context, `${file.basename}\n${landing({ reading: arriving, progress: null }, workflowOf(context.settings))}`);
}

/**
 * Refresh a paper's note from Zotero: the managed frontmatter, and the
 * annotations region.
 *
 * Nothing else in the file is read or written. The user's prose, their reading
 * decision and any frontmatter key the plugin does not claim survive untouched,
 * which is the promise `core/paper-note.ts` exists to keep.
 *
 * Both halves are written only when they would actually differ, so a paper
 * nobody has touched in Zotero comes back from a sync with its modified time
 * unchanged. That guard is what makes it safe to do this on every open.
 *
 * Throws on a Zotero it cannot reach. The caller decides whether that is worth
 * saying out loud.
 */
async function syncPaper(context: Context, file: TFile): Promise<void> {
	const app = context.app;
	const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
	const ref = parseItemRef(frontmatter?.[context.settings.keyField]);
	if (!ref) return;

	const item = await itemMetadata(ref);

	const attachment = await currentAttachment(ref);
	const annotations = await attachmentAnnotations(ref, attachment, context.settings.underlines);

	// Everything above asks Zotero and writes nothing; everything below writes.
	// So the flush belongs here rather than at the top. Up there it would be
	// separated from its own writes by three round trips, and a note that went
	// dirty during them would get the write on top of unsaved edits and the
	// "modified externally" notice that says so. The window is not
	// hypothetical, because this sync is started by opening a note and the thing
	// that opens a paper's note is usually about to type in it: finishing a
	// reading reveals the note, which fires this, and then writes the Claim
	// heading into the editor while Zotero is still answering.
	await settle(app, file);

	const managed = paperFrontmatter(item, ref, file.basename);
	if (managedDiffers(frontmatter, managed, context.settings.keyField)) {
		await app.fileManager.processFrontMatter(file, (existing: Record<string, unknown>) => {
			applyPaperFrontmatter(existing, managed, null, context.settings.keyField);
		});
	}

	// Checked against a cached read, written through `process`. The check is what
	// keeps a paper nobody has touched in Zotero from having its modified time
	// moved on every open; `process` is what keeps the write from being an
	// overwrite. `modify` replaces the whole file with a string decided before
	// the call, so a note you were typing into when a sync landed had the sync's
	// idea of the body written over yours, and Obsidian reported the file as
	// modified externally because from the editor's side it was.
	// Read after the flush, or the comparison is against a version of the note
	// that no longer exists and can skip a write that was needed.
	const rendered = renderAnnotations(annotations);
	const body = await app.vault.cachedRead(file);
	if (replaceRegion(body, rendered) === body) return;

	await app.vault.process(file, (current) => replaceRegion(current, rendered));
}

/**
 * The paper's note a command acts on: `target`, or else the open note. Null,
 * after saying why, when there is no note or it isn't a paper's.
 */
export function paperFile(context: Context, target?: TFile): TFile | null {
	const file = target ?? context.app.workspace.getActiveFile();
	if (!file) {
		new Notice("Open a paper's note first.");
		return null;
	}
	if (!isPaper(context.app.metadataCache.getFileCache(file)?.frontmatter, context.settings.keyField)) {
		new Notice(notAPaper(file.basename, context.settings.keyField));
		return null;
	}
	return file;
}

/**
 * Refresh the paper you are looking at, and say what happened.
 *
 * The automatic sync is deliberately silent, which is right when it fires on
 * every note you open and wrong when you asked for it: pressing refresh and
 * getting no answer is indistinguishable from pressing a dead button. So this
 * one reports both ways round, including that Zotero is not running. The
 * quiet setting takes the good news back out, because silence is what it asks
 * for; a failure is said whatever it is set to.
 */
export async function refreshPaper(context: Context, target?: TFile): Promise<void> {
	const file = paperFile(context, target);
	if (!file) return;

	try {
		await syncPaper(context, file);
		// The sync leaves a note with broken markers alone, and silently, since it
		// runs on every open. Asked for, it says why.
		if (regionBroken(await context.app.vault.cachedRead(file))) {
			new Notice(
				`The annotations in ${file.basename} weren't updated, because the lines that mark where they go are missing or doubled. Keep one <!--paper-trail--> line above them and one <!--/paper-trail--> line below, then refresh again.`,
			);
			return;
		}
		say(context, `${file.basename} is up to date with Zotero.`);
	} catch (error) {
		notify(error);
	}
}

/**
 * Papers being synced right now.
 *
 * `file-open` fires on every tab switch, so flicking between two notes can ask
 * for the same paper again while the first request is still out. Two syncs
 * racing on one file is two writers of the same region.
 */
const syncing = new Set<string>();

/**
 * Bring a paper up to date because its note was opened.
 *
 * This is the only thing that refreshes an existing paper, which is the whole
 * point: a sync you have to remember to run is a sync that does not happen, and
 * the note you are looking at is exactly the one whose annotations you want.
 *
 * Failure says nothing. Zotero not being open is the ordinary case, not an
 * error, and a notice on every literature note you opened without it running
 * would be unusable. The note still shows whatever was synced last time, which
 * is the honest thing for it to show.
 */
export async function syncOnOpen(context: Context, file: TFile): Promise<void> {
	if (!isPaper(context.app.metadataCache.getFileCache(file)?.frontmatter, context.settings.keyField)) return;
	if (syncing.has(file.path)) return;

	syncing.add(file.path);
	try {
		await syncPaper(context, file);
	} catch (error) {
		if (!(error instanceof SourceError)) console.error('paper-trail:sync', error);
	} finally {
		syncing.delete(file.path);
	}
}

/**
 * Open the PDF in Zotero at one of the paper's annotations.
 *
 * Asks Zotero which attachment the annotation is on, because the note does not
 * say: the PDF link in its body is yours to edit, and a paper whose PDF was
 * replaced has its annotations on the new one. The Zotero that answers is the
 * one about to open the PDF, so needing it here costs nothing the link would
 * not have needed anyway.
 */
export async function showAnnotation(context: Context, file: TFile, annotationKey: string): Promise<void> {
	const ref = parseItemRef(context.app.metadataCache.getFileCache(file)?.frontmatter?.[context.settings.keyField]);
	if (!ref) return;

	const annotation = await itemMetadata({ key: annotationKey, groupID: ref.groupID });
	const attachment = annotation.data.parentItem;
	if (!attachment) throw new SourceError("Zotero doesn't know which PDF this annotation is on.");
	window.open(annotationUrl(ref, attachment, annotationKey));
}

/**
 * Make literature notes another plugin wrote into paper notes, matched by
 * citation key.
 *
 * Writes the item key property and nothing else, and only after saying what
 * that leads to: the note's first sync replaces the properties Paper Trail
 * owns, and those may hold values somebody chose. The rest arrives through
 * that sync when each note is opened, the same way it does for every paper.
 *
 * Reads whole libraries, whatever collections **Papers from** names, because
 * notes written before you picked a collection are as likely to be outside it
 * as in: your own library, and every group under Papers from, in their order.
 */
export async function adoptNotes(context: Context): Promise<void> {
	const { app } = context;
	const { keyField } = context.settings;
	const libraries = [...new Set([...context.settings.sources.map((source) => source.group), null])];
	const items: ApiItem[] = [];
	for (const group of libraries) {
		try {
			items.push(...(await changedSince(0, group)).items);
		} catch (error) {
			// A group you have left is no reason not to link the rest. Your own
			// library failing is Zotero not being there, which is.
			if (group === null) throw error;
		}
	}

	const notes = vaultNotes(app, context.settings.templateFolder)
		.map((file) => ({
		path: file.path,
		basename: file.basename,
		frontmatter: app.metadataCache.getFileCache(file)?.frontmatter,
	}));
	const plan = planAdoption(notes, items, keyField);
	const summary = adoptionSummary(plan, keyField);

	if (plan.adopt.length === 0) {
		new Notice(summary.join('\n\n'));
		return;
	}

	const n = plan.adopt.length;
	if (!(await confirmed(app, 'Link existing notes to Zotero', summary, `Link ${n} ${n === 1 ? 'note' : 'notes'}`))) return;

	for (const { path, key } of plan.adopt) {
		const file = app.vault.getFileByPath(path);
		if (!file) continue;
		// Checked again inside the write, since the dialog may have been open
		// while the note gained a key some other way.
		await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
			if (frontmatter[keyField] === undefined) frontmatter[keyField] = key;
		});
	}

	say(context, `Linked ${n} ${n === 1 ? 'note' : 'notes'} to Zotero. You'll find them in Triage.`);
}

/**
 * Move a paper to the top of its section, or back into the order of arrival.
 *
 * A paper with no note gets one first, made the way Add paper from Zotero
 * makes it, in the section it was already in, because a note is the only place
 * the priority can live. Wanting to read a paper soon is a decision about it.
 */
export async function setPriority(context: Context, row: Row, first: boolean): Promise<void> {
	let file: TFile | null;
	if (row.kind === 'note') {
		file = context.app.vault.getFileByPath(row.note.path);
	} else {
		const ref = pendingRef(row.item);
		file = await createPaperNote(context, await itemMetadata(ref), ref, arrivalReading(row.item.triage));
	}
	if (!file) return;
	await context.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => applyPriority(frontmatter, first));
}
