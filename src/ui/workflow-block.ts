// The ```paper-trail``` block: the queue, on a note of your own.
//
// A shell around `renderQueue`, which the sidebar uses too. Everything that
// decides what appears and what a button does lives in core and in
// commands/workflow.ts, so the two surfaces cannot drift apart.
import { MarkdownRenderChild, debounce } from 'obsidian';
import { renderBlockMessage, renderQueue } from './queue';
import { contents, libraryChoices, onLibraryChange, refreshCollections, refreshLibrary } from '../library';
import { blockOptions, findCollection } from '../core/block-options';
import { collectionChoices } from '../core/collection-filter';
import { lastContact } from '../source';
import { onSettingsChanged, type Context } from '../context';
import { onShownChanged } from '../filter';
import { today } from '../today';

/**
 * The fence that renders the queue block.
 *
 * Here rather than in `core/`, beside the processor registered for it, because
 * a code fence name is not a template and the two have to agree: the command
 * that inserts the block writes this word, and Obsidian calls back on it. It
 * was reachable by two import paths while it lived among the templates, which
 * is one more than a single constant should have.
 */
export const WORKFLOW_BLOCK = 'paper-trail';

export class WorkflowBlock extends MarkdownRenderChild {
	constructor(
		containerEl: HTMLElement,
		private readonly context: Context,
		/** The lines inside the block, which can name a collection. */
		private readonly source = '',
	) {
		super(containerEl);
	}

	/** Whether the block names a collection. */
	private named(): boolean {
		const options = blockOptions(this.source);
		return !('problem' in options) && options.collection !== null;
	}

	/**
	 * The queue, or for a block that names a collection, that collection's
	 * queue, once Zotero's collection lists say which one it is. What the block
	 * can't show, it says in its place.
	 */
	private draw(): void {
		const el = this.containerEl;
		const options = blockOptions(this.source);
		if ('problem' in options) return renderBlockMessage(el, options.problem, true);
		if (options.collection === null) return renderQueue(el, this.context);

		const groups = this.libraries();
		const held = contents();
		const read = groups.every((group) => held.find((library) => library.group === group)?.collectionsRead === true);
		const choices = collectionChoices(libraryChoices().filter((library) => groups.includes(library.group)));
		const found = findCollection(options.collection, choices, read);
		if (found === null) {
			const contact = lastContact();
			if (contact !== null && !contact.reachable) return renderBlockMessage(el, contact.reason, true);
			return renderBlockMessage(el, `Asking Zotero for ${options.collection}…`, false);
		}
		if ('problem' in found) return renderBlockMessage(el, found.problem, true);
		renderQueue(el, this.context, found);
	}

	/** The libraries the sources read, which are the ones a block's collection can be in. */
	private libraries(): (number | null)[] {
		return [...new Set(this.context.settings.sources.map((source) => source.group))];
	}

	/**
	 * Coalesced for the same reason the sidebar's is: one save fires one event,
	 * but a sync or a git pull fires one per file.
	 *
	 * The block only listens while the note holding it is on screen, so unlike
	 * the sidebar this is never a background cost.
	 */
	private readonly redraw = debounce(() => this.draw(), 200, true);

	onload(): void {
		this.draw();
		// Redraw when the vault changes underneath, so acting on a row makes it
		// leave the list without a manual refresh.
		this.registerEvent(this.context.app.metadataCache.on('changed', this.redraw));
		this.registerEvent(this.context.app.vault.on('delete', this.redraw));
		this.registerEvent(this.context.app.vault.on('rename', this.redraw));
		// And when a setting changes, since triage and the written passes decide
		// which sections there are.
		this.registerEvent(onSettingsChanged(this.context.app, this.redraw));
		this.registerEvent(onShownChanged(this.context.app, this.redraw));
		// And when the workspace does, because one thing here depends on it: the
		// Zotero warning is drawn only when the sidebar is not up to carry it.
		// Without this, collapsing the sidebar would leave the block still
		// deferring to a pane that has gone, and the news nowhere.
		this.registerEvent(this.context.app.workspace.on('layout-change', this.redraw));

		// And when Zotero does. Hearing only about the vault, the block would go on
		// offering a paper the sidebar had found gone. It asks on opening and
		// whenever you come back to Obsidian, the same moments the sidebar does,
		// and a look already under way is shared rather than repeated, so both on
		// screen cost one request.
		this.register(onLibraryChange(this.redraw));
		const ask = () => {
			void refreshLibrary(this.context.settings.sources);
			// A block that names a collection needs the collection lists, which a
			// library read as a whole hasn't asked for, and asks again each time
			// in case one was made or renamed.
			if (this.named()) {
				void Promise.all(this.libraries().map((group) => refreshCollections(group))).then(() => this.redraw());
			}
			// And on another day than it was drawn on, a deferral may be due.
			if (this.containerEl.dataset.day !== today()) this.redraw();
		};
		this.registerDomEvent(window, 'focus', ask);
		ask();
	}
}
