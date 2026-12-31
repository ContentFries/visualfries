import { describe, expect, it } from 'vitest';
import { renderPart } from '../../src/lib/motion/render-parts.js';

describe('renderPart', () => {
	it('makes the video unless the flags ask for a part of it', () => {
		expect(renderPart(['reel.vf.json', '--output', 'out', '--stems'])).toBe('video');
		expect(renderPart(['reel.vf.json', '--chunks', '0-3'])).toBe('chunks');
		expect(renderPart(['reel.vf.json', '--dry-run'])).toBe('chunks');
		expect(renderPart(['reel.vf.json', '--sound'])).toBe('sound');
	});

	it.each([
		['--chunks', '--output'],
		['--dry-run', '--stems'],
		['--sound', '--output'],
		['--sound', '--stems']
	])('refuses %s with %s, a flag of the joined video', (part, flag) => {
		expect(() => renderPart([part, flag])).toThrow(
			new RegExp(`^${flag} belongs to the render that joins the video`)
		);
	});

	it.each(['--chunks', '--dry-run'])('refuses --sound with %s', (flag) => {
		expect(() => renderPart(['--sound', flag])).toThrow(/run them as two renders/);
	});
});
