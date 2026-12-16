// The collection the queue is narrowed to, for as long as the pane is open.
//
// Its own module, outside the pane, because Next and the triage dialog follow
// it too, and both are commands. The dialog follows it when it was opened from
// the pane: from a block, it goes through the block's list. What it means is `core/collection-filter.ts`.
//
// Never saved. The pane clears it when it opens and when it closes, so Next
// from the palette can't follow a filter nobody can see.
import type { App, EventRef, Events } from 'obsidian';
import type { Shown } from './core/collection-filter';

const SHOWN_CHANGED = 'paper-trail:shown-changed';

let shown: Shown | null = null;

/** The collection the queue shows, or null for all of it. */
export function shownCollection(): Shown | null {
	return shown;
}

/** Narrow the queue to a collection, or show all of it again with null, and say so. */
export function showCollection(app: App, next: Shown | null): void {
	shown = next;
	app.workspace.trigger(SHOWN_CHANGED);
}

/** Be told when the filter changes, for `registerEvent`. */
export function onShownChanged(app: App, listener: () => void): EventRef {
	const events: Events = app.workspace;
	return events.on(SHOWN_CHANGED, listener);
}
