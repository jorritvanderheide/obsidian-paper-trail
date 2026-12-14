// The literature note template the plugin ships with.
//
// The file on disk wins when it exists, and is written from here when it does
// not. Edits to it stick; delete one and it comes back. It is a seed, not the
// source of truth.
//
// Content only. The seeding lives in commands/seed.ts, so this file stays
// free of Obsidian and the tests can read it.
import { REGION_END, REGION_START } from './paper-note';

/**
 * The managed region, and nothing else.
 *
 * The Claim and Assessment headings were here, which meant every note ever
 * created carried two empty sections: an outline of work that, for every paper
 * dropped on its abstract, was never going to happen. They arrive when you go
 * to write under one, put in above the region by `insertHeading`, so a paper
 * you drop stays three lines long and a paper's outline is what has actually
 * been written.
 *
 * No HTML comment under a heading asks for what goes there. The editor draws
 * the question on the empty line instead, where it is always the current
 * wording, is in no file, and disappears when it is answered. A comment in the
 * note would be copied into every paper ever made, go stale the moment the
 * wording changed, and sit under a written claim as a prompt for work already
 * done, invisible in reading view and in the way in every other.
 *
 * It opens on a blank line, deliberately. A note is this written under its
 * frontmatter, so that line is the one between the closing `---` and the
 * title, which would otherwise sit pressed against the frontmatter.
 */
export const PAPER = `
# {{title}}

{{links}}

${REGION_START}
${REGION_END}
`;

export interface Template {
	file: string;
	content: string;
}

/**
 * The one template shipped, because it is the one note the plugin owns.
 *
 * None for the notes you write yourself. What a reading note should look like
 * is a method, and shipping one would be shipping a discipline's method to
 * everyone; Obsidian's own Templates plugin is for those. This one is here
 * because the plugin owns the note: it has to know where the managed region is,
 * and where the claim and the assessment headings will go when a paper comes to
 * owe them.
 */
export const PAPER_TEMPLATE: Template = { file: 'Paper.md', content: PAPER };
