// The reading state at the top of a rendered paper, rather than in its title bar.
//
// A hover preview builds a fresh render of the file and knows nothing about the
// pane it was summoned from, so chrome can never appear in one. The only things
// that can are the file's own content, which is not ours to write, and whatever
// a markdown post-processor adds while the document is being rendered. That is
// what this is.
//
// It buys reading view, embeds and hover previews, and it cannot buy Live
// Preview, where post-processors do not run over the document as a whole. The
// title bar keeps that case, and stands down in reading view so the state is
// never claimed twice at once.
//
// It goes under the paper's title, where the title has just said which paper
// this is.
//
// Wiring only. What the states are and what each one means is core's.
import { MarkdownRenderChild, debounce, setIcon, type MarkdownPostProcessor, type TFile } from 'obsidian';
import type { Workflow } from '../core/triage';
import { workflowOf } from '../core/settings';
import { badgeOf, statusWords, trailWords, type NoteState } from '../core/stages';
import { noteOf, paperNote } from '../outstanding';
import { setReading } from '../commands/reading';
import type { Context } from '../context';
import { attempt } from './notify';

/**
 * Put the paper's place in an element: the section's mark, the trail its row
 * has, and the section's name, or how it ended once it's filed. The stored
 * word and what it means go in the tooltip.
 *
 * Shared with the title bar so the two surfaces cannot come to say the same
 * state differently. It empties and refills rather than rebuilding, so a click
 * handler on the element itself survives a redraw.
 */
export function fillPill(el: HTMLElement, note: NoteState, workflow: Workflow): void {
	const badge = badgeOf(note, workflow);
	el.empty();
	el.toggleClass('paper-trail-returned', badge.returned);
	setIcon(el.createSpan({ cls: 'paper-trail-status-icon' }), badge.icon);
	if (badge.trail) {
		const trail = el.createSpan({ cls: 'paper-trail-trail' });
		for (const step of badge.trail) trail.createSpan({ cls: `paper-trail-step is-${step.at}` });
	}
	el.createSpan({ cls: 'paper-trail-status-word', text: badge.word });
	const where = badge.trail ? ` ${trailWords(badge.trail)}` : '';
	el.setAttribute('aria-label', `${statusWords(note, workflow)}${where}`);
}

/**
 * The paper at a path, or null when there is no paper there.
 *
 * A missing `reading` reads as untriaged, which is what it means: no opinion has
 * been formed. A value no version of this plugin wrote reads as nothing at all,
 * rather than being shown as a seventh state.
 */
function readingAt(context: Context, path: string, due = false): { file: TFile; note: NoteState } | null {
	const file = context.app.vault.getFileByPath(path);
	if (!file) return null;

	// Through `paperNote` only for drawing, so a deferral that has come back
	// says where it's back in, as the title bar's badge does. That can read the
	// whole vault, and the processor asks this once for every block of the
	// note, where all it needs to know is whether the note is a paper.
	const note = due ? paperNote(context, file) : noteOf(context, file);
	return note.isPaper ? { file, note } : null;
}

/**
 * One pill, under one rendered paper's title.
 *
 * A post-processor is handed every block of the note, so every block gets one of
 * these and only the one holding the title has anywhere to put it. The rest
 * cost a bare component with no listeners, which is cheaper than working out
 * which block is which: that is not knowable from the context it is given.
 */
class NoteStatus extends MarkdownRenderChild {
	private pill: HTMLElement | null = null;

	constructor(
		el: HTMLElement,
		private readonly context: Context,
		private readonly path: string,
	) {
		super(el);
	}

	onload(): void {
		this.place();
	}

	/**
	 * Under the paper's title, above its links.
	 *
	 * Anchored to the heading inside the block this was handed, rather than to
	 * the container the block sits in. That is the difference between needing
	 * the element to be in the document and not: a post-processor can be given
	 * a block before it is inserted, and walking up from one that is not there
	 * yet finds nothing and has nowhere to try again from.
	 *
	 * It also reads better. The title says which paper; the state belongs with
	 * it, not floating above everything in a space the document does not own.
	 */
	private place(): boolean {
		const heading = this.containerEl.querySelector('h1');
		if (!heading) return false;

		// Every block of the note is handed to the processor, and a note could
		// have a second first-level heading. One pill per title.
		if (heading.nextElementSibling?.hasClass('paper-trail-note-status')) return true;

		// Made by the block, so it belongs to the block's document: that matters
		// the day somebody pops a note out into a window of its own.
		const pill = this.containerEl.createDiv({ cls: 'paper-trail-note-status' });
		heading.insertAdjacentElement('afterend', pill);

		pill.addEventListener('click', () => {
			const found = readingAt(this.context, this.path);
			if (found) attempt(setReading(this.context, found.file), 'set-reading');
		});
		this.pill = pill;

		this.draw();
		// A decision taken anywhere else reaches it: the queue, the title bar, the
		// palette, or a sync pulling one in from another machine. A deferral that
		// waits on another paper also listens to the rest of the vault, since
		// reading that paper is what brings this one back. Coalesced, because a
		// sync changes many files at once.
		const again = debounce(() => this.draw(), 300, true);
		this.registerEvent(
			this.context.app.metadataCache.on('changed', (file) => {
				if (file.path === this.path) this.draw();
				else if (this.waits) again();
			}),
		);
		return true;
	}

	/** Whether this paper is a deferral waiting on another one, as of the last draw. */
	private waits = false;

	onunload(): void {
		this.pill?.remove();
	}

	private draw(): void {
		const pill = this.pill;
		if (!pill) return;

		const found = readingAt(this.context, this.path, true);
		pill.toggle(found !== null);
		this.waits = found !== null && found.note.state.reading === 'deferred' && found.note.after !== null;
		if (found) fillPill(pill, found.note, workflowOf(this.context.settings));
	}
}

/** The processor to register, or a no-op while the pill is switched off. */
export function noteStatus(context: Context): MarkdownPostProcessor {
	return (el, ctx) => {
		if (!context.settings.statusPill) return;
		if (readingAt(context, ctx.sourcePath) === null) return;
		ctx.addChild(new NoteStatus(el, context, ctx.sourcePath));
	};
}
