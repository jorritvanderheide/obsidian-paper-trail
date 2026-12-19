import { PluginSettingTab, type App, type SettingDefinition, type SettingDefinitionItem } from 'obsidian';
import { FORMER_SUMMARY_HEADING, formerHeadingCount, headingCoverage, works } from '../core/stages';
import { MY_LIBRARY, sourceChoices, sourceLabel, withTriage, type Source } from '../core/sources';
import { loadSettings, retireStatusTag, workflowOf } from '../core/settings';
import { readTags, retiredTagCount, type Passes } from '../core/triage';
import { isPaper } from '../core/paper-note';
import { paperCaches, vaultNotes } from '../outstanding';
import { libraryChoices, refreshCollections, refreshGroups, refreshLibrary } from '../library';
import { suggest } from './prompt';
import { lastContact, probeBetterBibtex } from '../source';
import { connectionStatus, type BetterBibtex } from '../core/connection';
import { decorate } from './view-actions';
import { settingsChanged } from '../context';
import type PaperTrail from '../main';
import type { Settings } from '../core/settings';

type Key = keyof Settings;

/** The written passes, in the order the dropdown offers them: the default first. */
const PASS_OPTIONS: Record<Passes, string> = {
	both: 'Summary and assessment',
	claim: 'Summary only',
	none: 'None',
};

/**
 * Where a source's new papers go, in the order the dropdown offers them: the
 * default first. A dropdown and not a switch, because a switch next to a
 * source's name reads as whether the source is used at all.
 */
const TRIAGE_OPTIONS = {
	reading: 'Straight to Read',
	triage: 'Triage first',
};

/** The control key for one source's triage dropdown, which is not a settings key. */
const TRIAGE_KEY = /^source-triage-(\d+)$/;

export class SettingsTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: PaperTrail,
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		const triage = TRIAGE_KEY.exec(key);
		if (triage) return this.plugin.settings.sources[Number(triage[1])]?.triage ? 'triage' : 'reading';
		return this.plugin.settings[key as Key];
	}

	/** Whether Zotero has been asked for its collections since this tab opened. */
	private asked = false;

	/** Whether Zotero has answered since this tab opened, so a source not yet listed is not called missing. */
	private loaded = false;

	/** What Better BibTeX said the last time this tab asked. */
	private betterBibtex: BetterBibtex = null;

	/**
	 * The status tag as it stood when this tab opened, which is the namespace
	 * the plugin has actually been writing under. A change is retired against
	 * this rather than against the value one keystroke earlier; see
	 * `retireStatusTag` for what that used to cost.
	 */
	private tagsAtOpen: Pick<Settings, 'statusTag' | 'retiredStatusTags'> | null = null;

	/**
	 * Read the collection list, then draw the tab again with it in.
	 *
	 * The source list is the one thing here whose names come from another
	 * program, and `getSettingDefinitions` is synchronous, so the tab opens with
	 * whatever was cached and fills in a moment later. That is the right way
	 * round: a tab that waited on Zotero would open blank for everyone who does
	 * not have it running, over the one setting they are least likely to be
	 * changing.
	 *
	 * Driven from `getSettingDefinitions` rather than from `display`, which
	 * Obsidian does not call at all once a tab renders declaratively. The flag
	 * is what keeps `update` from asking again and redrawing forever.
	 */
	private askZotero(): void {
		if (this.asked) return;
		this.asked = true;
		// The collection request is also what tells the Connection row whether
		// Zotero is there, so the two are asked together and drawn once.
		void Promise.all([
			refreshCollections(),
			refreshGroups().then((list) => Promise.all(list.map((group) => refreshCollections(group.id)))),
			probeBetterBibtex().then((answer) => {
				this.betterBibtex = answer;
			}),
		]).then(() => {
			// Only an answer counts. A Zotero that is not running lists no groups
			// and no collections, and reading that as every source being gone
			// would mark each one missing until it was opened again.
			this.loaded = lastContact()?.reachable === true;
			this.update();
		});
	}

	/** Closing the tab is what makes the next opening ask again. */
	hide(): void {
		this.asked = false;
		this.loaded = false;
		this.tagsAtOpen = null;
		super.hide();
	}

	/**
	 * Write a value back, then put the whole thing through the loader.
	 *
	 * Most controls here are text boxes, and what someone types is untrimmed.
	 * `loadSettings` already knows how to coerce and check all of that, and
	 * running the result through it is what keeps the writer and the loader
	 * from disagreeing: without it a folder typed with a trailing space is
	 * stored verbatim, and the folder the plugin writes to is not the one the
	 * settings appear to name.
	 */
	async setControlValue(key: string, value: unknown): Promise<void> {
		const triage = TRIAGE_KEY.exec(key);
		if (triage) {
			const index = Number(triage[1]);
			await this.saveSources(withTriage(this.plugin.settings.sources, index, value === 'triage'));
			return;
		}

		// Against the namespace in force when the tab opened, because the tags
		// already written under it are the ones a later decision has to take back
		// out, and it is the only namespace anything was written under.
		if (key === 'statusTag') {
			this.plugin.settings.retiredStatusTags = retireStatusTag(this.tagsAtOpen ?? this.plugin.settings, String(value));
		}

		(this.plugin.settings as unknown as Record<string, unknown>)[key] = value;
		this.plugin.settings = loadSettings(this.plugin.settings);

		await this.plugin.saveSettings();
		settingsChanged(this.app);

		// The heading and prompt fields for a pass that is switched off go with it.
		if (key === 'passes') this.update();

		// The title bar is drawn from workspace events, and changing a setting is
		// not one of them. Without this, turning the status pill on does nothing
		// you can see until you happen to switch tabs, which reads as a dead
		// switch. Rendered views pick it up on their next render.
		decorate(this.plugin);
	}

	/**
	 * Save a new list of sources, and read whatever it now needs.
	 *
	 * Nothing cached is thrown away: libraries are held whole, and which papers
	 * a source brings in is worked out from them on every draw. A library or a
	 * collection list not read yet is asked for at once, so the queue fills
	 * rather than waiting for you to come back to Obsidian.
	 */
	private async saveSources(sources: Source[]): Promise<void> {
		this.plugin.settings.sources = sources;
		this.plugin.settings = loadSettings(this.plugin.settings);
		await this.plugin.saveSettings();
		settingsChanged(this.app);
		void refreshLibrary(this.plugin.settings.sources);
		this.update();
	}

	/** Offer everything not already chosen, and add what is picked. */
	private async addSource(): Promise<void> {
		const chosen = this.plugin.settings.sources;
		const picked = await suggest(
			this.app,
			sourceChoices(libraryChoices(), chosen),
			(choice) => choice.label,
			'A library or a collection to take papers from',
		);
		if (picked) await this.saveSources([...chosen, picked.source]);
	}

	/**
	 * One row per source, with where its new papers go.
	 *
	 * A group or collection Zotero no longer has keeps its row, named as
	 * missing, rather than disappearing: the row is where it is fixed, and a
	 * source that vanished from the list would look like a setting that did not
	 * save.
	 */
	private sourceRows(): SettingDefinition[] {
		const libraries = libraryChoices();
		return this.plugin.settings.sources.map((source, index) => {
			const label = sourceLabel(source, libraries);
			const missing = label === null && this.loaded;
			const library = libraries.find((entry) => entry.group === source.group);
			const name = library?.name ?? (source.group === null ? MY_LIBRARY : `Group ${source.group}`);
			return {
				name: label ?? `${name}${source.collection ? ` / ${source.collection}` : ''}${missing ? ' (not in Zotero)' : ''}`,
				desc: !missing
					? "Where papers from here that you haven't decided about yet go. Choose Triage first if other people add papers here, like a lab's reading list."
					: library
						? "⚠ Zotero doesn't have this collection anymore, so no papers come from it. Delete it here, or add the one you meant."
						: "⚠ You're not in this Zotero group anymore, or it's gone, so no papers come from it. Delete it here.",
				control: { type: 'dropdown', key: `source-triage-${index}`, options: TRIAGE_OPTIONS },
			};
		});
	}

	/**
	 * How many papers already carry this heading.
	 *
	 * Not a warning about the papers without it, which are the ordinary case:
	 * notes are made with neither heading, and each is written in when a paper
	 * comes to owe it. What the number is worth saying for is renaming this after
	 * papers exist. The old heading is not found any more, so a paper that needs
	 * the section again gets a second heading, and the note ends up with both.
	 *
	 * The summary's heading also says when your notes use Claim, the default
	 * before 2.7.0, and none use the name set here.
	 */
	private headingStatus(setting: string, summary = false): string {
		const papers = paperCaches(this.app, this.plugin.settings);

		const former = summary ? formerHeadingCount(papers, setting) : 0;
		if (former > 0) {
			const use = former === 1 ? '1 paper uses' : `${former} papers use`;
			return ` None of your papers use this heading, but ${use} ${FORMER_SUMMARY_HEADING}, the default before 2.7.0. Change this to ${FORMER_SUMMARY_HEADING} to keep using the headings in those notes.`;
		}

		const { found, total } = headingCoverage(papers, setting);
		if (total === 0 || found === 0) return '';

		return ` ${found} of your ${total} papers already use it. If you rename it, those notes keep the old heading, and get a second one when they need the section again.`;
	}

	/**
	 * What the vault still carries from a namespace that has been changed.
	 *
	 * A paper sheds the old tag on its next decision, and a paper you settled
	 * two years ago will not get one, so this says how many are left rather than
	 * letting the rename look complete. The same voice as the heading and source
	 * checks, for the same reason: a setting that disagrees with the vault should
	 * say so where it is fixed.
	 */
	private statusTagStatus(): string {
		const { keyField, retiredStatusTags } = this.plugin.settings;
		if (retiredStatusTags.length === 0) return '';

		const papers = vaultNotes(this.app, this.plugin.settings.templateFolder)
			.map((file) => this.app.metadataCache.getFileCache(file)?.frontmatter)
			.filter((frontmatter) => isPaper(frontmatter, keyField))
			.map((frontmatter) => readTags(frontmatter.tags));

		const left = retiredTagCount(papers, retiredStatusTags);
		if (left === 0) return '';

		const names = retiredStatusTags.map((namespace) => `${namespace}/`).join(', ');
		return ` ⚠ ${left} ${left === 1 ? 'paper' : 'papers'} still ${left === 1 ? 'has' : 'have'} a ${names} tag. Each one loses it the next time you make a decision about that paper.`;
	}

	/**
	 * Whether a pass is written, so its heading and prompt are worth showing.
	 * The values are kept either way, and still used for a paper promoted before
	 * assessments were switched off.
	 */
	private writes(pass: 'claim' | 'assessment'): boolean {
		return works(pass, workflowOf(this.plugin.settings));
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		this.askZotero();
		const { statusTag, retiredStatusTags } = this.plugin.settings;
		this.tagsAtOpen ??= { statusTag, retiredStatusTags: [...retiredStatusTags] };
		return [
			{
				type: 'group',
				heading: 'Zotero',
				items: [
					{
						name: 'Connection',
						desc: connectionStatus(lastContact(), this.betterBibtex),
						render: (setting) => {
							setting.addExtraButton((button) =>
								button
									.setIcon('refresh-cw')
									.setTooltip('Check again')
									.onClick(() => {
										this.asked = false;
										this.askZotero();
									}),
							);
						},
					},
				],
			},
			{
				type: 'list',
				heading: 'Papers from',
				items: this.sourceRows(),
				emptyState: "Nothing here, so no papers come in from Zotero. Add your library, or a collection in it.",
				onReorder: (from, to) => {
					const sources = [...this.plugin.settings.sources];
					const [moved] = sources.splice(from, 1);
					if (moved) sources.splice(to, 0, moved);
					void this.saveSources(sources);
				},
				onDelete: (index) => void this.saveSources(this.plugin.settings.sources.filter((_, n) => n !== index)),
				addItem: { name: 'Add a library or collection', action: () => void this.addSource() },
			},
			{
				type: 'group',
				items: [
					{
						name: 'Include subcollections',
						desc: "Also bring in the papers from the collections inside each collection above, like a thesis collection with one collection per chapter. If a paper is in more than one source, it counts for the first one in the list. Papers that already have a note stay in the queue, even when they're outside every source.",
						control: { type: 'toggle', key: 'subcollections' },
					},
					{
						name: 'Include underlines',
						desc: "Show underlines in a paper's annotations, along with highlights and notes. Turn it off if you underline terms to find your way back to and highlight the passages worth keeping. An underline you've commented on still shows up.",
						control: { type: 'toggle', key: 'underlines' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Vault',
				items: [
					{
						name: 'Template folder',
						desc: "Where Paper.md lives. Paper Trail puts it here when it makes its first paper note, and after that it's yours to edit. {{title}} becomes the paper's title, and {{links}} its links to Zotero and the PDF.",
						control: { type: 'text', key: 'templateFolder' },
					},
					{
						name: 'Papers folder',
						desc: "Where the paper notes go, one note per paper, all in this one folder. What you decided about a paper is in its properties, so there's no need for subfolders.",
						control: { type: 'text', key: 'papersFolder' },
					},
					{
						name: 'Status tag',
						desc:
							'Also write each paper\'s reading status as a tag, so you can browse your papers by tag. With "status", you get status/queued, status/dropped and so on. Leave it empty for no tag. The tag is only a copy, and Paper Trail itself always goes by the properties.' +
							this.statusTagStatus(),
						control: { type: 'text', key: 'statusTag' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Papers',
				items: [
					{
						name: 'Item key property',
						desc: "The property that holds the Zotero item key, which is what makes a note a paper. If you already have literature notes, set this to the property they use before you start. If you change it later, notes with the old property aren't recognised anymore.",
						control: { type: 'text', key: 'keyField' },
					},
					{
						name: 'Show reading status on papers',
						desc:
							"Show where a paper is in the queue, in the title bar while you edit and at the top of the note in reading view. Click it to change the status. Turn it off if the properties panel tells you enough.",
						control: { type: 'toggle', key: 'statusPill' },
					},
					{
						name: 'Quieter notifications',
						desc:
							"Only show failures and warnings. You won't be told where a decision put a paper, that a summary or assessment is done, what a refresh found, or that there's nothing left to do.",
						control: { type: 'toggle', key: 'quietNotices' },
					},
					{
						name: 'Written passes',
						desc: "What you write after reading a paper. With summary and assessment, every paper you read gets a summary, and the ones you promote get an assessment too. With summary only, papers get a summary and nothing else. With none, a paper is filed as read as soon as you've read it, which suits you if you write by theme. Your notes stay as they are when you change this. A paper you already promoted still needs its assessment, and papers you've read go back to Write summary if you switch summaries back on.",
						control: { type: 'dropdown', key: 'passes', options: PASS_OPTIONS },
					},
					{
						name: 'Summary heading',
						desc: `The heading your summary goes under. It's only added to a note once the paper needs a summary, so a paper you drop never has an empty section.${this.headingStatus(this.plugin.settings.claimHeading, true)}`,
						control: { type: 'text', key: 'claimHeading' },
						visible: () => this.writes('claim'),
					},
					{
						name: 'Assessment heading',
						desc: `The heading your assessment goes under. Only papers you promote get one, and it's added below the summary when you tick the summary off.${this.headingStatus(this.plugin.settings.assessmentHeading)}`,
						control: { type: 'text', key: 'assessmentHeading' },
						visible: () => this.writes('assessment'),
					},
					{
						name: 'Summary prompt',
						desc: `The question shown faintly under an empty ${this.plugin.settings.claimHeading} heading. It disappears as soon as you start writing. Leave it empty once you don't need the reminder.`,
						control: { type: 'textarea', key: 'claimPrompt', rows: 3, placeholder: 'Empty: no question is shown.' },
						visible: () => this.writes('claim'),
					},
					{
						name: 'Assessment prompt',
						desc: 'The same, under the Assessment heading.',
						control: { type: 'textarea', key: 'assessmentPrompt', rows: 3, placeholder: 'Empty: no question is shown.' },
						visible: () => this.writes('assessment'),
					},
					{
						name: 'Write prompts into notes',
						desc: "When Paper Trail adds the Summary or Assessment heading to a paper, it writes the prompt under it as an HTML comment, so you can read and edit it in source mode. Live preview still shows it faintly while you haven't written there, and hides it once you have. Changing a prompt here doesn't change the ones already in your notes.",
						control: { type: 'toggle', key: 'promptsInNotes' },
						visible: () => this.writes('claim'),
					},
					{
						name: 'Write prompts as Obsidian comments',
						desc: "With Write prompts into notes on, the prompt is written between %% marks instead of as an HTML comment. Obsidian shows it faintly while you edit and leaves it out of reading view, and it stays there after you've written under it: Paper Trail doesn't draw it or hide it. For a vault where every bit of guidance is written that way.",
						control: { type: 'toggle', key: 'promptsAsComments' },
						visible: () => this.writes('claim'),
					},
				],
			},
		];
	}
}
