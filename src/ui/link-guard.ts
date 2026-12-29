// Following a `[[citekey]]` link to a paper that has no note yet.
//
// Obsidian creates an empty note for a link that resolves to nothing, and a
// citation to a paper you haven't decided on is exactly such a link. Whether
// to step in is decided in `core/links.ts`; this is where the click is caught.
//
// Caught by wrapping `workspace.openLinkText`, which is public API but has no
// event to hook. In Obsidian 1.15 the usual ways of following a link go
// through it: a click in live preview and reading view, a Ctrl/Cmd-click or
// middle-click in source mode, Follow link under cursor and its new-tab,
// split and window variants, the graph, Create file in a link's menu, and
// Shift+Enter in the quick switcher. A few call the leaf's own `openLinkText`
// and pass by: dragging a link onto a tab, a canvas card for a missing note,
// and picking a missing note's name from the quick switcher's suggestions.
// Catching those would mean wrapping the leaf, and by then a Ctrl/Cmd-click
// has already opened an empty tab.
//
// Kept to this one file, and built so that a change in Obsidian costs the
// feature and never the link: if the method isn't there, nothing is wrapped,
// and anything that goes wrong while deciding falls through to Obsidian's own
// handling with every argument as it came.
import { Notice, parseLinktext, type Workspace } from 'obsidian';
import { toZotero } from '../commands/workflow';
import { uncheckedLink } from '../core/links';
import { selectUrl } from '../core/paper-note';
import { contents, refreshLibrary } from '../library';
import { lastContact } from '../source';
import { linkedPaper, resolves } from '../outstanding';
import type { Context } from '../context';

type OpenLinkText = Workspace['openLinkText'];

/**
 * Whether a link that couldn't be checked was already reported. Once until
 * Zotero answers again, because with Zotero shut every link to a note that
 * doesn't exist yet would say the same thing.
 */
let reported = false;

/** Start catching links to papers with no note. Returns the way to stop. */
export function guardLinks(context: Context): () => void {
	const workspace = context.app.workspace;
	const original: unknown = Reflect.get(workspace, 'openLinkText');
	if (typeof original !== 'function') return () => {};
	const open = original as OpenLinkText;
	// Obsidian defines the method once, on the class every workspace shares.
	// The wrapper is set on this workspace alone, so stopping takes it off
	// again, and whatever the class has by then answers. Setting back the
	// method as it was at load would hide a wrapper added to the class since.
	const own = Object.prototype.hasOwnProperty.call(workspace, 'openLinkText');

	// Read once Obsidian is ready, so a link is checked against what was read
	// and doesn't have to wait for Zotero.
	//
	// The look is handed back to Obsidian and not left to run on its own. From
	// 1.16 on, Obsidian shows a saved copy of the last session's window while
	// it starts and keeps it until this work is done, for a second and a half
	// at most. The queue in that copy has its rows, and the real one has none
	// before Zotero answers, so without the wait the list showed, went and came
	// back. An older Obsidian ignores what is handed back.
	workspace.onLayoutReady(() => refreshLibrary(context.settings.sources));

	let active = true;
	const guarded = async function (this: Workspace, ...args: Parameters<OpenLinkText>): Promise<void> {
		const [linktext, sourcePath] = args;
		if (active && typeof linktext === 'string' && typeof sourcePath === 'string') {
			try {
				if (await toPaper(context, linktext, sourcePath)) return;
			} catch (error) {
				console.error('paper-trail:links', error);
			}
		}
		return open.apply(this, args);
	};
	workspace.openLinkText = guarded;

	return () => {
		active = false;
		// Taken off only when nothing has wrapped it since. Another plugin's
		// wrapper around this one still calls it, and it now passes straight on.
		if (workspace.openLinkText !== guarded) return;
		if (own) workspace.openLinkText = open;
		else Reflect.deleteProperty(workspace, 'openLinkText');
	};
}

/** Send the link to Zotero when it names a paper with no note. Says whether it did. */
async function toPaper(context: Context, linktext: string, sourcePath: string): Promise<boolean> {
	const { path } = parseLinktext(linktext);
	if (resolves(context, path, sourcePath)) return false;

	// Checked against what was last read from Zotero. Only with nothing read
	// yet does the link wait for it. Waiting on every link held up each new
	// note, opened it in whichever tab was active by then, and let two quick
	// clicks make it twice.
	if (contents().length === 0) await refreshLibrary(context.settings.sources);
	const ref = linkedPaper(context, path, sourcePath);
	if (!ref) {
		const contact = lastContact();
		if (contact?.reachable) reported = false;
		const unchecked = uncheckedLink(path, contact, contents().length > 0, reported);
		if (unchecked !== null) {
			new Notice(unchecked);
			reported = true;
		}
		return false;
	}

	await toZotero(selectUrl(ref));
	// Shown even with Quieter notifications on. The link didn't do what a link
	// does, and when Zotero doesn't come to the front, this is the only sign
	// anything happened at all.
	new Notice(`There's no note for ${path} yet, so the link goes to the paper in Zotero. Its note is written when you decide what came of it.`);
	return true;
}
