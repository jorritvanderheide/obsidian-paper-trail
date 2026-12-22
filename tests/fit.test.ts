import { describe, expect, it } from 'vitest';
import { DEFAULT_ROWS, fit, fitGroups, groupedLines, rowsLeft } from '../src/core/fit';

describe('rowsLeft', () => {
	// The pane this was fixed on: 712 pixels with 24 of padding, a first heading
	// of 25 with 4 above and 2 under it, five more with 12 above, and rows of 25
	// with 2 under them. Counting headings as rows of 25 gave it 20.
	const headings = [31, 39, 39, 39, 39, 39];

	it('takes the padding and every heading off before it counts rows', () => {
		expect(rowsLeft(712, 24, headings, 27)).toBe(17);
	});

	it('never promises more than fits', () => {
		// 226 of headings and 24 of padding are there whatever the height.
		for (let height = 250; height < 1500; height += 7) {
			const rows = rowsLeft(height, 24, headings, 27) ?? 0;
			expect(rows * 27 + 226 + 24).toBeLessThanOrEqual(height);
		}
	});

	// Too short for its headings is a pane with no rows, and the sections show
	// only what they hold back. Not the fixed cap, which is for no pane at all.
	it('is no rows, not no answer, in a pane too short for its headings', () => {
		expect(rowsLeft(200, 24, headings, 27)).toBe(0);
	});

	it('is no answer for a pane that has not been laid out', () => {
		expect(rowsLeft(0, 24, headings, 27)).toBeNull();
		expect(rowsLeft(712, 24, headings, 0)).toBeNull();
	});
});

/** What a section actually occupies: its rows, plus the line hiding the rest. */
const used = (shown: number[], counts: number[]) =>
	shown.reduce((sum, n, i) => sum + n + (n < (counts[i] ?? 0) ? 1 : 0), 0);

describe('fit, with nothing to measure', () => {
	// A block in a note is as tall as what it holds, so there is no space to
	// fill and filling it would pour four hundred papers onto a dashboard.
	it('falls back to the fixed cap', () => {
		expect(fit([400, 2, 0, 1], null)).toEqual([DEFAULT_ROWS, 2, 0, 1]);
	});

	// The bug this was written for: the block took this branch every time, and
	// this branch was the one place the free row was never given away.
	it('still gives away the last row', () => {
		const counts = [DEFAULT_ROWS + 1];
		const shown = fit(counts, null);

		expect(shown).toEqual(counts);
		expect(used(shown, counts)).toBe(used([DEFAULT_ROWS], counts));
	});

	it('keeps the cap once hiding one row buys something', () => {
		expect(fit([DEFAULT_ROWS + 2], null)).toEqual([DEFAULT_ROWS]);
	});
});

describe('fit, within a budget', () => {
	it('shows everything when everything fits', () => {
		expect(fit([2, 3, 1], 20)).toEqual([2, 3, 1]);
	});

	it('fills the space rather than stopping at three', () => {
		// The whole complaint: a pane with room for twenty rows showing nine.
		expect(fit([400], 20).reduce((a, b) => a + b, 0)).toBe(19);
	});

	// Bounded by the budget, or by the one line each section owes when it is
	// holding something back, whichever is larger. That floor is not optional:
	// a pane too short for its own headers still has to say what is behind them.
	it('never spends more than the budget it can help', () => {
		for (const counts of [[400, 9, 4, 2], [1, 1, 1, 1], [0, 0, 50, 0], [7, 7, 7, 7]]) {
			const floor = counts.filter((count) => count > 0).length;
			for (const budget of [0, 1, 2, 5, 12, 40]) {
				expect(used(fit(counts, budget), counts), `${counts.join()} in ${budget}`).toBeLessThanOrEqual(
					Math.max(budget, floor),
				);
			}
		}
	});

	it('never shows more of a section than it holds', () => {
		const counts = [3, 0, 9];
		for (const budget of [0, 1, 4, 100]) {
			fit(counts, budget).forEach((shown, i) => expect(shown).toBeLessThanOrEqual(counts[i]!));
		}
	});
});

/**
 * The line reading "1 more" is a row's height, so it costs exactly what
 * showing the paper would and tells you less. `fit` counts that cost, which is
 * what makes the line impossible to produce rather than merely discouraged.
 */
describe('fit never hides exactly one', () => {
	it('gives the last row away, because holding it back is not cheaper', () => {
		for (const counts of [[4], [2], [10, 4], [3, 3, 3, 3], [400, 5, 2, 1]]) {
			for (let budget = 0; budget <= 30; budget++) {
				const shown = fit(counts, budget);
				shown.forEach((n, i) => {
					expect(counts[i]! - n, `${counts.join()} in ${budget}`).not.toBe(1);
				});
			}
		}
	});
});

/**
 * Round-robin, so a section with two papers is not starved by one with four
 * hundred. It is the whole of the fairness rule and needs no fractions.
 */
describe('fit shares between sections', () => {
	it('does not let a huge section crowd out a small one', () => {
		const [big, small] = fit([400, 2], 10);
		expect(small).toBe(2);
		expect(big).toBeGreaterThan(0);
	});

	it('gives a section with nothing in it nothing, and keeps its budget', () => {
		expect(fit([0, 6], 7)).toEqual([0, 6]);
	});

	it('copes with a budget of nothing at all', () => {
		expect(fit([5, 5], 0)).toEqual([0, 0]);
	});

	it('copes with no sections', () => {
		expect(fit([], 10)).toEqual([]);
	});
});

describe('groupedLines', () => {
	it('counts a header per group and the rows of the open ones', () => {
		expect(groupedLines([{ count: 5, open: true }, { count: 40, open: false }, { count: 2, open: true }])).toBe(3 + 5 + 2);
	});
});

describe('fitGroups', () => {
	it('shows every row when the share holds them all', () => {
		const groups = [{ count: 2, open: true }, { count: 3, open: true }];
		expect(fitGroups(groups, groupedLines(groups))).toEqual([2, 3]);
	});

	it('shares what is left after the headers, with no row left empty', () => {
		// Seven lines given, out of 2 + 4 + 20 wanted, so the section was cut
		// short and its own "N more" line came with the share. Two headers
		// leave six lines: two rows and an "N more" for each group, shared
		// fairly as `fit` shares the pane.
		const groups = [{ count: 4, open: true }, { count: 20, open: true }];
		const shown = fitGroups(groups, 7);
		expect(shown).toEqual([2, 2]);
		const lines = groups.length + shown.reduce((sum, n, i) => sum + n + (n < groups[i]!.count ? 1 : 0), 0);
		expect(lines).toBe(7 + 1);
	});

	it('shows nothing of a shut group', () => {
		expect(fitGroups([{ count: 4, open: false }, { count: 2, open: true }], 10)).toEqual([0, 2]);
	});

	it('gives each group the fixed cap when nothing is measured', () => {
		expect(fitGroups([{ count: 10, open: true }, { count: 2, open: true }], null)).toEqual([DEFAULT_ROWS, 2]);
	});
});
