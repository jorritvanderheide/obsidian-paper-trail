// How many rows of each section the queue shows.
//
// A cap guards against one failure: four hundred untriaged papers in a sidebar
// is not a list, it is a wall, and a queue you scroll past is one you stop
// reading. A fixed one is wrong about everything else. A pane is eight hundred
// pixels tall, and three rows a section fills a third of it, which leaves a
// mostly empty panel insisting there is more it will not show you.
//
// So the cap is the pane. Fill the space, then stop.
//
// Pure: the caller measures and hands over the numbers.

/** What a section shows when there is nothing to measure against. */
export const DEFAULT_ROWS = 3;

/**
 * How many rows the pane has left for papers, or null when it has not been
 * laid out yet and there is nothing to divide.
 *
 * Everything that isn't a paper comes off the height first: the list's
 * padding, and every heading that is drawn, each with the gaps around it and
 * whether or not it is open. What is left is divided by a row with the margin
 * under it. This used to count headings as rows, and only the open ones, and
 * a row without its margin. Each was a few pixels, and together they promised
 * three rows a pane of average height did not have.
 *
 * A pane too short for its own headings has no rows, which is not the same as
 * a pane that could not be measured.
 */
export function rowsLeft(height: number, padding: number, headings: readonly number[], row: number): number | null {
	if (height <= 0 || row <= 0) return null;
	const taken = headings.reduce((sum, heading) => sum + heading, 0);
	return Math.max(0, Math.floor((height - padding - taken) / row));
}

/**
 * What one section occupies: its rows, plus the line saying what it is holding
 * back.
 *
 * That line is the whole reason this counts rather than sums. It is a row's
 * height, so a section hiding one paper takes exactly as much room as a section
 * hiding none and showing it, while telling you less. Counting its cost is what
 * makes "1 more" impossible to produce: giving that row away is free, so
 * the loop below always gives it.
 */
function cost(shown: number, count: number): number {
	return shown + (shown < count ? 1 : 0);
}

/**
 * How many rows each section gets, given what each holds and how many will fit.
 *
 * A null budget means nothing could be measured: the queue is in a note rather
 * than the sidebar, where the block is as tall as its contents and there is no
 * space to fill, or the pane has not been laid out yet. Both fall back to the
 * fixed cap, which is the right answer when the question cannot be asked. The
 * free row is not part of the question, so it is given away there too.
 *
 * Handed out one row at a time, round by round, so a section with two papers is
 * not starved by one with four hundred. That is the whole of the fairness rule,
 * and it avoids having to decide what a fair share is in fractions.
 */
export function fit(counts: readonly number[], budget: number | null): number[] {
	// The cap counts space, not papers, and the line standing in for what it
	// hides takes a row like any other. A section holding one more than the cap
	// spends four lines to show three papers, where four lines would show four.
	// Nothing about that depends on having measured a pane, and leaving it out
	// of this branch is what left the block still saying "1 more".
	if (budget === null) return counts.map((count) => (count <= DEFAULT_ROWS + 1 ? count : DEFAULT_ROWS));

	const shown = counts.map(() => 0);
	const total = () => shown.reduce((sum, n, i) => sum + cost(n, counts[i] ?? 0), 0);

	let gave = true;
	while (gave) {
		gave = false;
		for (let i = 0; i < counts.length; i++) {
			if (shown[i]! >= (counts[i] ?? 0)) continue;

			const before = total();
			shown[i]!++;
			const after = total();

			// Worth it when there is room, and worth it regardless when it costs
			// nothing. The second is not a nicety: giving a section its last row
			// deletes the line that was standing in for it, so the section takes
			// exactly the same space and says more. Comparing only against the
			// budget missed that whenever the budget was already overspent, which
			// is how a pane too short for its own headers still managed to
			// produce "1 more".
			if (after <= budget || after <= before) gave = true;
			else shown[i]!--;
		}
	}

	return shown;
}

/** A group of rows inside a section: how many it holds, and whether it's open. */
export interface Group {
	count: number;
	open: boolean;
}

/** The lines a grouped section wants: a header per group, and the rows of the open ones. */
export function groupedLines(groups: readonly Group[]): number {
	return groups.reduce((sum, group) => sum + 1 + (group.open ? group.count : 0), 0);
}

/**
 * How many rows each group shows, from the lines its section was given by
 * `fit`, after a line for each group's header. A shut group shows none.
 *
 * Split between the open groups the way `fit` splits the pane between
 * sections, each with its own "N more". A section cut short was given a
 * line for its own "N more" on top of its share, which a grouped section
 * doesn't draw, so that line goes to the groups. A null share is a queue with
 * nothing to measure, where each group gets the fixed cap a section gets.
 */
export function fitGroups(groups: readonly Group[], share: number | null): number[] {
	const open = groups.filter((group) => group.open);
	const budget = share === null ? null : Math.max(0, share + (share < groupedLines(groups) ? 1 : 0) - groups.length);
	const shares = fit(
		open.map((group) => group.count),
		budget,
	);
	return groups.map((group) => (group.open ? (shares[open.indexOf(group)] ?? 0) : 0));
}
