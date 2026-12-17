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
import { questionLine, writtenPrompt } from '../core/stages';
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
 *   the blank line under it, the line the pencil puts the cursor on, where it
 *   is drawn without the setting too. A click on it lands there.
 * - **Written:** the comment is hidden, with the blank line above it, so the
 *   heading sits over what you wrote. Backspace at the start of the line after
 *   it takes the hidden lines and that line break as one unit, so it never
 *   glues your text onto the comment. Undo brings them back.
 * - **A comment the cursor or a selection is in** is shown as text, so nothing
 *   is ever typed into something hidden.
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

function drawWritten(state: EditorState, context: Context): Drawn {
	const settings = context.settings;
	const live = state.field(editorLivePreviewField, false) === true;
	if (!live || !settings.promptsInNotes || !isPaperIn(state, context)) return NOTHING;

	const doc = state.doc;
	const lines = doc.toString().split('\n');
	const prompts = [writtenPrompt(lines, settings.claimHeading), writtenPrompt(lines, settings.assessmentHeading)]
		.filter((found) => found !== null)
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
		// An unclosed comment can run into the next heading's, and two hidden
		// ranges may not overlap: the second is left as text.
		if (touched(from, to) || from <= after) continue;

		if (prompt.written) {
			decorations.add(from, to, Decoration.replace({ block: true }));
			atomic.add(from, Math.min(to + 1, doc.length), unit);
			after = to;
		} else if (prompt.blankAfter) {
			const answer = doc.line(prompt.end + 2).from;
			decorations.add(from, to, Decoration.replace({ block: true }));
			decorations.add(answer, answer, Decoration.widget({ widget: new Question(prompt.text), side: 1 }));
			atomic.add(from, to, unit);
			after = answer;
		} else {
			// No line under it to draw on: drawn in the comment's place.
			decorations.add(from, to, Decoration.replace({ widget: new WrittenQuestion(prompt.text), block: true }));
			atomic.add(from, to, unit);
			after = to;
		}
	}
	return { decorations: decorations.finish(), atomic: atomic.finish() };
}
