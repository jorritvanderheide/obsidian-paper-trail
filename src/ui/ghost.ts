// The question for a pass, drawn on the line you would answer it on.
//
// It was a notice, raised every time you arrived at an empty heading. That
// taught the question once and then repeated it at somebody who knew it: by
// the tenth claim it was a popup restating what you were about to type, and a
// popup you learn to ignore takes the ones worth reading down with it.
//
// Before that it was an HTML comment the template left under each heading,
// which sat in every paper ever made, went stale when the wording changed, and
// stayed under the claim after the claim was written.
//
// Drawn rather than written, it has neither fault. It is in no file, so there
// is nothing to go stale or be left behind; it is there when you look at the
// empty section and gone on your first keystroke; and an empty setting turns
// it off for somebody who no longer needs asking. With Write prompts into
// notes on, it is written after all, as a comment under the heading, for
// someone who wants to edit it; `writtenQuestions` below draws that comment.
//
// Wiring only. Which line, and whether at all, is `questionLine` and
// `writtenPrompt` in core.
import { editorInfoField, editorLivePreviewField, type TFile } from 'obsidian';
import { RangeSetBuilder, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { isPaper } from '../core/paper-note';
import { questionLine, writtenPrompt, type WrittenPrompt } from '../core/stages';
import { onSettingsChanged, type Context } from '../context';

/** Draw again without the text having changed. */
const redraw = StateEffect.define<null>();

class Question extends WidgetType {
	constructor(private readonly text: string) {
		super();
	}

	eq(other: Question): boolean {
		return other.text === this.text;
	}

	// The global helper rather than the document the editor is in: a node made
	// in the main window is adopted by a popout one when the editor inserts it.
	toDOM(): HTMLElement {
		return createSpan({
			cls: 'paper-trail-question',
			text: this.text,
			// Decoration, not content: a screen reader reading the note should read
			// the note.
			attr: { 'aria-hidden': 'true' },
		});
	}

	// Clicks go to the editor, so clicking the question puts the cursor on its
	// line rather than landing on a widget that does nothing.
	ignoreEvent(): boolean {
		return false;
	}
}

/** The editor extension, registered once for every markdown editor. */
export function questions(context: Context) {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			private readonly listening: ReturnType<Context['app']['metadataCache']['on']>;
			private readonly settled: ReturnType<typeof onSettingsChanged>;

			constructor(private readonly view: EditorView) {
				this.decorations = draw(view, context);

				// Whether this is a paper comes from the metadata cache, and a note a
				// decision has just written is open before the cache has read it.
				// Drawn from the text alone, the question would not appear until you
				// typed, which is also what takes it away.
				this.listening = context.app.metadataCache.on('changed', (file) => {
					if (file === fileOf(this.view)) this.view.dispatch({ effects: redraw.of(null) });
				});

				// A changed prompt or switch is no edit to the note, so nothing else
				// would draw it again.
				this.settled = onSettingsChanged(context.app, () => this.view.dispatch({ effects: redraw.of(null) }));
			}

			update(update: ViewUpdate): void {
				const asked = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(redraw)));
				if (update.docChanged || update.viewportChanged || asked) this.decorations = draw(update.view, context);
			}

			destroy(): void {
				context.app.metadataCache.offref(this.listening);
				context.app.workspace.offref(this.settled);
			}
		},
		{ decorations: (plugin) => plugin.decorations },
	);
}

function fileOf(view: EditorView): TFile | null {
	return view.state.field(editorInfoField, false)?.file ?? null;
}

/** Whether the editor's note is a paper, which only papers get questions in. */
function isPaperIn(state: EditorState, context: Context): boolean {
	const file = state.field(editorInfoField, false)?.file;
	return !!file && isPaper(context.app.metadataCache.getFileCache(file)?.frontmatter, context.settings.keyField);
}

function draw(view: EditorView, context: Context): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const file = fileOf(view);
	const settings = context.settings;

	// Papers only. A note of your own with a heading called Claim is yours, and
	// the plugin has no question to put to it.
	if (!file || !isPaper(context.app.metadataCache.getFileCache(file)?.frontmatter, settings.keyField)) {
		return builder.finish();
	}

	const lines = view.state.doc.toString().split('\n');
	const asks = [
		{ line: questionLine(lines, settings.claimHeading), text: settings.claimPrompt },
		{ line: questionLine(lines, settings.assessmentHeading), text: settings.assessmentPrompt },
	]
		.filter((ask): ask is { line: number; text: string } => ask.line !== null && ask.text !== '')
		// The builder takes ranges in document order, and a note can have its
		// assessment above its claim.
		.sort((a, b) => a.line - b.line);

	for (const { line, text } of asks) {
		const at = view.state.doc.line(line + 1).from;
		builder.add(at, at, Decoration.widget({ widget: new Question(text), side: 1 }));
	}
	return builder.finish();
}

/** A prompt written into the paper, drawn in its place in live preview. */
class WrittenQuestion extends WidgetType {
	constructor(private readonly text: string) {
		super();
	}

	eq(other: WrittenQuestion): boolean {
		return other.text === this.text;
	}

	toDOM(): HTMLElement {
		return createDiv({ cls: 'paper-trail-question paper-trail-question-written', text: this.text, attr: { 'aria-hidden': 'true' } });
	}

	ignoreEvent(): boolean {
		return false;
	}
}

/** What live preview draws for written prompts, and what the cursor and Backspace treat as one unit. */
interface Drawn {
	decorations: DecorationSet;
	atomic: DecorationSet;
}

/**
 * Live preview's view of a prompt written into a paper as a comment, with
 * **Write prompts into notes** on. Which comment, and whether anything is
 * written under its heading, is `writtenPrompt` in core.
 *
 * - **Nothing written yet:** the comment is hidden and the question drawn on
 *   the line the pencil puts the cursor on, chosen as `questionLine` chooses
 *   it. The blank line between the two is hidden with the comment, so the
 *   question sits where it would without one and nothing moves when you start
 *   typing. A click on it lands there. Backspace on that empty line takes the
 *   comment along as one unit, and undo brings it back.
 * - **Written:** the comment is hidden, with the blank line above it, so the
 *   heading sits over what you wrote.
 * - **A comment the cursor or a selection touches is shown as text**, and so
 *   is one the cursor is right before (the end of the line above it) or, once
 *   written, right after (the start of the line below it). Delete or Backspace
 *   there then works on text you can see, and never glues your words onto a
 *   comment you can't.
 *
 * Source mode shows it as the text it is. A state field rather than a view
 * plugin, because hiding whole lines can only be done from one. The view
 * plugin above dispatches the redraw it listens for.
 */
export function writtenQuestions(context: Context) {
	const field = StateField.define<Drawn>({
		create: (state) => drawWritten(state, context),
		update: (value, tr) => {
			const asked = tr.effects.some((effect) => effect.is(redraw));
			const switched = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
			return tr.docChanged || tr.selection || asked || switched ? drawWritten(tr.state, context) : value;
		},
		provide: (self) => [
			EditorView.decorations.from(self, (drawn) => drawn.decorations),
			EditorView.atomicRanges.of((view) => view.state.field(self).atomic),
		],
	});
	return field;
}

const NOTHING: Drawn = { decorations: Decoration.none, atomic: Decoration.none };

/**
 * The line, counted from zero, to draw the question on under a comment ending
 * on line `end`, when the line under it is blank: the next one too when it is
 * blank as well, which is where the pencil puts the cursor (`questionLine`).
 */
function answerLine(doc: EditorState['doc'], end: number): number {
	const blank = (n: number) => n < doc.lines && doc.line(n + 1).text.trim() === '';
	return blank(end + 1) && blank(end + 2) ? end + 2 : end + 1;
}

function drawWritten(state: EditorState, context: Context): Drawn {
	const settings = context.settings;
	const live = state.field(editorLivePreviewField, false) === true;
	if (!live || !settings.promptsInNotes || !isPaperIn(state, context)) return NOTHING;

	const doc = state.doc;
	const lines = doc.toString().split('\n');
	const prompts = [writtenPrompt(lines, settings.claimHeading), writtenPrompt(lines, settings.assessmentHeading)]
		// An Obsidian comment is Obsidian's to show, as it is.
		.filter((found): found is WrittenPrompt => found !== null && found.style === 'html')
		// The builder takes ranges in document order, and a note can have its
		// assessment above its claim.
		.sort((a, b) => a.start - b.start);

	const touched = (from: number, to: number) => state.selection.ranges.some((range) => range.from <= to && range.to >= from);
	const decorations = new RangeSetBuilder<Decoration>();
	const atomic = new RangeSetBuilder<Decoration>();
	const unit = Decoration.replace({});
	let after = -1;

	for (const prompt of prompts) {
		const from = doc.line((prompt.written && prompt.blankBefore ? prompt.start - 1 : prompt.start) + 1).from;
		const to = doc.line(prompt.end + 1).to;
		// Right before it counts as touching it; once written, right after it too.
		// Before that the answer line starts right after it, and the cursor waits
		// there, so there it doesn't.
		const answer = !prompt.written && prompt.blankAfter ? answerLine(doc, prompt.end) : null;
		const hidden = answer === null ? to : doc.line(answer).to;
		const near = touched(Math.max(from - 1, 0), prompt.written ? to + 1 : hidden);
		// An unclosed comment can run into the next heading's, and two hidden
		// ranges may not overlap: the second is left as text.
		if (near || from <= after) continue;

		if (prompt.written) {
			decorations.add(from, to, Decoration.replace({ block: true }));
			atomic.add(from, to, unit);
			after = to;
		} else if (answer !== null) {
			const at = doc.line(answer + 1).from;
			decorations.add(from, hidden, Decoration.replace({ block: true }));
			decorations.add(at, at, Decoration.widget({ widget: new Question(prompt.text), side: 1 }));
			atomic.add(from, at, unit);
			after = at;
		} else {
			// No line under it to draw on: drawn in the comment's place.
			decorations.add(from, to, Decoration.replace({ widget: new WrittenQuestion(prompt.text), block: true }));
			atomic.add(from, to, unit);
			after = to;
		}
	}
	return { decorations: decorations.finish(), atomic: atomic.finish() };
}
