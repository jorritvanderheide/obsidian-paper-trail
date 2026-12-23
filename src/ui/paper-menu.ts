// A paper's right-click menu: what its row's buttons do, then the reading
// statuses that would move it.
//
// One menu wherever a paper is right-clicked, on its row in the queue and on
// its note in the file explorer, so it never matters which of the two you
// reached for. The explorer is where a vault is browsed, and a paper found
// there had nothing of the workflow on it: to tick off a reading you had to
// open the note or go and find its row.
//
// Wiring only. Which step a paper owes and which statuses would move it are
// decided in core, and every item runs the command its button or the chooser
// runs, so a paper lands in the same place whichever way it was sent.
import { TFile, type Menu, type TAbstractFile } from 'obsidian';
import { rowTask, rowTitle, TASKS, type Row } from '../core/stages';
import { act, finish } from '../commands/workflow';
import { offersFor, takeOffer, targetOf } from '../commands/reading';
import { paperNote, type Scope } from '../outstanding';
import { workflowOf } from '../core/settings';
import type { Context } from '../context';
import { attempt } from './notify';
import { label } from '../core/triage';
import { useGroup } from '../core/menu-groups';

/**
 * Put a paper's items in a menu. False when there is no paper to act on,
 * because its note has gone since the row was drawn.
 *
 * The row's own steps first, in the row's order: finished before the action,
 * because a paper you have come back to is more often finished than started
 * again. None for a paper in Deferred or Filed, which owes nothing.
 *
 * Then the statuses themselves, only those that would move this paper, rather
 * than one item that opened the chooser: that was a menu of one line spent on
 * getting to a second list. Each says what you want to do first, and where the
 * paper lands after it, in grey: the whole sentence the chooser has under each
 * line doesn't fit in a menu, and the state it lands in does.
 *
 * One group. In the explorer it is a group of the menu's own, placed after
 * Obsidian's Make a copy and Move file (`core/menu-groups.ts`). Where a menu
 * can't take that, which is the queue's own row menu and an Obsidian without
 * the means, the items go in unsectioned and are fenced by a separator at each
 * end, or they'd run on into their neighbours'. The fences cost nothing where
 * they are not needed: Obsidian hides a separator at either end of a menu and
 * one directly after another.
 */
export function paperMenu(menu: Menu, context: Context, row: Row, scope: Scope = 'pane'): boolean {
	const target = targetOf(context.app, row);
	if (!target) return false;

	const group = useGroup(menu, 'reading');
	const section = group ?? '';
	if (!group) menu.addSeparator();

	const task = rowTask(row, workflowOf(context.settings));
	if (task) {
		const { action, icon, done, doneIcon } = TASKS[task];
		if (done && doneIcon) {
			menu.addItem((item) => item.setSection(section).setTitle(done).setIcon(doneIcon).onClick(() => attempt(finish(context, task, row), task)));
		}
		menu.addItem((item) => item.setSection(section).setTitle(action).setIcon(icon).onClick(() => attempt(act(context, task, row, scope), task)));
	}

	for (const offer of offersFor(context, target).offers) {
		menu.addItem((item) =>
			item
				.setSection(section)
				.setTitle(
					createFragment((title) => {
						title.appendText(offer.choice.label);
						// Out of sight in Obsidian's own menus, where the state sits apart in
						// grey. Native menus show only the text, and a screen reader reads it,
						// and in both it keeps the two apart.
						title.createSpan({ cls: 'paper-trail-menu-sep', text: ' · ' });
						title.createSpan({ cls: 'paper-trail-menu-state', text: label(offer.lands) });
					}),
				)
				.setIcon(offer.choice.icon)
				.onClick(() => attempt(takeOffer(context, target, rowTitle(row), offer.choice), 'reading')),
		);
	}

	if (!group) menu.addSeparator();
	return true;
}

/**
 * The same items on a paper in the file explorer.
 *
 * The explorer's menu and no other. Obsidian builds a file menu for a tab's
 * header and a note's own title bar too, and those already carry the pill and
 * the buttons.
 */
export function explorerMenu(context: Context): (menu: Menu, file: TAbstractFile, source: string) => void {
	return (menu, file, source) => {
		if (source !== 'file-explorer-context-menu' || !(file instanceof TFile)) return;

		const note = paperNote(context, file);
		if (note.isPaper) paperMenu(menu, context, { kind: 'note', note });
	};
}
