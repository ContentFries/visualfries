// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { entryInputs } from '../../src/lib/motion/node.js';

describe('entryInputs: the files each entry of one build reads', () => {
	const imports = (...paths: string[]) => ({ imports: paths.map((path) => ({ path })) });
	const metafile = {
		inputs: {
			'blocks/A.svelte': imports('lib/shared.ts', 'svelte:runtime'),
			'blocks/B.svelte': imports('lib/shared.ts', 'lib/only-b.ts', 'missing-from-inputs'),
			'lib/shared.ts': imports('lib/deep.ts'),
			'lib/deep.ts': imports('lib/shared.ts'),
			'lib/only-b.ts': imports(),
			'svelte:runtime': imports()
		},
		outputs: {
			'out/A.js': { entryPoint: 'blocks/A.svelte' },
			'out/B.js': { entryPoint: 'blocks/B.svelte' },
			'out/A.css': {}
		}
	};

	it('follows the imports of each entry, and keeps the entries apart', () => {
		const found = entryInputs(metafile, '/project');
		expect([...found.keys()]).toEqual(['/project/blocks/A.svelte', '/project/blocks/B.svelte']);
		expect(found.get('/project/blocks/A.svelte')).toEqual([
			'/project/blocks/A.svelte',
			'/project/lib/shared.ts',
			'/project/lib/deep.ts'
		]);
		expect(found.get('/project/blocks/B.svelte')).toEqual([
			'/project/blocks/B.svelte',
			'/project/lib/shared.ts',
			'/project/lib/only-b.ts',
			'/project/lib/deep.ts'
		]);
	});
});
