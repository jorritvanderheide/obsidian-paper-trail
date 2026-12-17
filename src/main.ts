import { debounce, Plugin } from 'obsidian';
import { next, opening } from './commands/workflow';
import { insertAnnotation } from './commands/annotations';
import { addPaper, adoptNotes, refreshPaper, syncOnOpen } from './commands/papers';
import { writeReport } from './commands/report';
import { setReading } from './commands/reading';
import { insertBlock, welcome } from './commands/setup';
import { firstLoadHeading, loadSettings, type Settings } from './core/settings';
import { paperCaches } from './outstanding';
import { settingsChanged } from './context';
import { SettingsTab } from './ui/settings-tab';
import { WORKFLOW_BLOCK, WorkflowBlock } from './ui/workflow-block';
import { openQueue, QUEUE_VIEW, QueueView } from './ui/queue';
import { decorate, undecorate } from './ui/view-actions';
import { noteStatus } from './ui/note-status';
import { explorerMenu } from './ui/paper-menu';
import { annotationEditorMenu, annotationReadingMenu } from './ui/annotation-menu';
import { questions, writtenQuestions } from './ui/ghost';
import { notify } from './ui/notify';
import { guardLinks } from './ui/link-guard';

export default class PaperTrail extends Plugin {
	settings!: Settings;

	async onload() {
		// No saved data means this is the first load after installing. Saving it
		// immediately is what makes the welcome show once rather than every time.
		const saved: unknown = await this.loadData();
		this.settings = loadSettings(saved);
		if (saved === null) {
			await this.saveSettings();
			this.keepFormerHeading();
		}

		this.addSettingTab(new SettingsTab(this.app, this));

		// Opening a paper is what refreshes it, so that the common case needs no
		// command and cannot be forgotten. It writes only when Zotero actually
		// has something different, and says nothing when Zotero is not there.
		// It is also when a finished paper is put into reading view.
		this.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				if (file) {
					void opening(this, file);
					void syncOnOpen(this, file);
				}
				this.decorate();
			}),
		);
		// A note that is already open does not fire file-open again, which is
		// exactly when you want the button: you annotated in Zotero and came
		// back to the tab you left. `layout-change` also covers the editing and
		// reading toggle, which rebuilds the button away.
		this.registerEvent(this.app.workspace.on('layout-change', () => this.decorate()));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.decorate()));
		// Whether a note is a paper is read from the metadata cache, and a note
		// that has just been created is not in it yet: a note written by a triage
		// decision opened with its buttons hidden until you switched tabs and
		// back. This is the cache catching up, which is when the answer changes.
		this.registerEvent(
			this.app.metadataCache.on('changed', () => {
				this.decorate();
			}),
		);
		this.app.workspace.onLayoutReady(() => this.decorate());
		this.registerView(QUEUE_VIEW, (leaf) => new QueueView(leaf, this));
		this.addRibbonIcon('file-stack', 'Open queue', () => void openQueue(this.app));
		// The state at the top of a rendered paper, which is the only way it can
		// reach a hover preview: a preview renders the file afresh and cannot see
		// anything the pane it came from added.
		this.registerMarkdownPostProcessor(noteStatus(this));
		// A paper's menu on its note in the file explorer, the one its row has.
		this.registerEvent(this.app.workspace.on('file-menu', explorerMenu(this)));
		// Show in Zotero on a synced passage, in the editor and in reading view.
		this.registerEvent(this.app.workspace.on('editor-menu', annotationEditorMenu(this)));
		this.registerMarkdownPostProcessor(annotationReadingMenu(this));
		// What goes under an empty Claim or Assessment heading, on the line itself.
		this.registerEditorExtension([questions(this), writtenQuestions(this)]);
		// A [[citekey]] link to a paper with no note goes to Zotero, so that
		// following it doesn't leave an empty note behind.
		this.register(guardLinks(this));
		this.registerMarkdownCodeBlockProcessor(WORKFLOW_BLOCK, (source, el, ctx) => {
			ctx.addChild(new WorkflowBlock(el, this, source));
		});

		this.command('open-queue', 'Open queue', () => openQueue(this.app));
		this.command('insert-block', 'Insert queue block', () => insertBlock(this));
		this.command('next', 'Next', () => next(this));
		this.command('add-paper', 'Add paper from Zotero', () => addPaper(this));
		this.command('refresh-paper', 'Refresh paper from Zotero', () => refreshPaper(this));
		this.command('link-notes', 'Link existing notes to Zotero', () => adoptNotes(this));
		this.command('excluded', 'Export excluded papers', () => writeReport(this));
		this.command('set-reading', 'Set reading status', () => setReading(this));
		this.command('insert-annotation', 'Insert annotation', () => insertAnnotation(this));

		// The pane first, then the dialog over it, so closing the dialog leaves
		// the queue already drawn rather than asking for one more click to see
		// the thing that was just described. This is the only time either
		// happens: from the second load on, the workspace is yours.
		if (saved === null) {
			this.app.workspace.onLayoutReady(() => {
				void openQueue(this.app).then(() => welcome(this, this.manifest.name));
			});
		}
	}

	onunload() {
		this.unloaded = true;
		undecorate(this.app);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	/**
	 * On a first load, keep Claim as the summary's heading when the vault's
	 * notes already use it: a second device, or a reinstall, on a vault set up
	 * before 2.7.0. Without this the notes would say Claim and the plugin would
	 * look for Summary, and every paper owing a summary would get a second
	 * heading.
	 *
	 * Asked when the layout is ready, and again the first time Obsidian has
	 * read the whole vault, since on a new device the notes may not be read
	 * yet. Only once each, and never over a name somebody typed in between.
	 */
	private keepFormerHeading(): void {
		const keep = (): void => {
			const heading = firstLoadHeading(paperCaches(this.app, this.settings), this.settings.claimHeading);
			if (heading === this.settings.claimHeading) return;
			this.settings.claimHeading = heading;
			void this.saveSettings().then(() => settingsChanged(this.app));
		};
		this.app.workspace.onLayoutReady(() => {
			keep();
			const resolved = this.app.metadataCache.on('resolved', () => {
				this.app.metadataCache.offref(resolved);
				keep();
			});
			this.registerEvent(resolved);
		});
	}

	private unloaded = false;

	/**
	 * Deferred, and coalesced.
	 *
	 * Deferred because toggling between editing and reading rebuilds a markdown
	 * view's actions, and `layout-change` fires before that happens: decorating
	 * on the spot adds the button to a header Obsidian is about to clear, which
	 * is why it would otherwise survive one mode and not the other.
	 *
	 * Coalesced because opening a note fires three of these events in a row and
	 * only the last one is looking at the finished workspace.
	 */
	private readonly decorate = debounce(() => {
		if (this.unloaded) return;
		decorate(this);
	}, 20, true);

	/**
	 * Every command failure becomes a notice. An unhandled rejection here is
	 * swallowed, which makes a command that threw look identical to one that
	 * quietly decided to do nothing: the worst possible thing to debug.
	 */
	private command(id: string, name: string, run: () => Promise<void>) {
		this.addCommand({
			id,
			name,
			callback: () => {
				run().catch((error: unknown) => {
					notify(error, id);
				});
			},
		});
	}
}
