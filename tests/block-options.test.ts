import { describe, expect, it } from 'vitest';
import { blockOptions, findCollection } from '../src/core/block-options';
import type { ShownChoice } from '../src/core/collection-filter';

describe('blockOptions', () => {
	it('is the whole queue for an empty block, as before', () => {
		expect(blockOptions('')).toEqual({ collection: null });
		expect(blockOptions('\n  \n')).toEqual({ collection: null });
	});

	it('reads a collection, in any case, with Windows line endings', () => {
		expect(blockOptions('Collection:  Thesis / Chapter 3 \r\n')).toEqual({ collection: 'Thesis / Chapter 3' });
	});

	it('says which line it does not understand', () => {
		const options = blockOptions('collection: Thesis\nsort: newest');
		expect(options).toHaveProperty('problem');
		expect('problem' in options && options.problem).toContain('"sort: newest"');
	});

	it('does not take an empty collection for the whole queue', () => {
		expect(blockOptions('collection:')).toHaveProperty('problem');
	});
});

describe('findCollection', () => {
	const choice = (group: number | null, collection: string, label: string): ShownChoice => ({ shown: { group, collection }, label });
	const choices = [
		choice(null, 'THESIS00', 'My library / Thesis'),
		choice(null, 'CHAPTER3', 'My library / Thesis / Chapter 3'),
		choice(5, 'LABTHES0', 'Lab / Thesis'),
	];

	it('finds a collection by its path without the library, however it is spaced', () => {
		expect(findCollection('thesis/chapter 3', choices, true)).toEqual(choices[1]);
	});

	it('finds a collection by its full path, library and all', () => {
		expect(findCollection('Lab / Thesis', choices, true)).toEqual(choices[2]);
	});

	it('asks for the library when two have the same path', () => {
		const found = findCollection('Thesis', choices, true);
		expect(found).toHaveProperty('problem');
		expect(found && 'problem' in found && found.problem).toContain('My library / Thesis');
	});

	it('waits while a collection list is still to be read', () => {
		expect(findCollection('Chapter 9', choices, false)).toBeNull();
	});

	it('says so once every list is read and the collection is not on any', () => {
		expect(findCollection('Chapter 9', choices, true)).toHaveProperty('problem');
	});
});
