import { parseMotionProject } from '$lib/motion/timeline.js';
import { resolveCutList } from '$lib/motion/cutlist.js';
import { expect, it } from 'vitest';
import { consoleDiagnostics } from '$lib/motion/check-report.js';

it('condenses 192 repeated notes without losing warnings or mutating the program', () => {
	const project = parseMotionProject({
		size: [640, 360],
		fps: 30,
		footage: { talk: { src: 'talk.mp4' } },
		cuts: Array.from({ length: 96 }, () => ({ source: 'talk', in: 0, out: 1 })),
		clips: []
	});
	const notes = resolveCutList(project, { words: null }).diagnostics;
	expect(notes).toHaveLength(192);
	const warning = { level: 'warning', field: 'cuts[1].out', message: 'Check this word.' };
	const items = [...notes, warning, { ...warning, field: 'cuts[7].out' }];
	const report = consoleDiagnostics(items);
	expect(report).toHaveLength(3);
	expect(report[0]).toBe(warning);
	expect(report[2].message).toContain('192');
	expect(items).toHaveLength(194);
	expect(consoleDiagnostics(notes.slice(0, 2))).toEqual(notes.slice(0, 2));
});
