import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gsap } from 'gsap';

import {
	ComponentShape,
	recoverComponentAnimations,
	recoverSceneAnimations,
	SceneShape,
	type DroppedAnimation
} from '$lib';
import { renderSceneLocally } from '$lib/agent';
import { SceneBuilder } from '$lib/SceneBuilder.svelte.ts';
import { ComponentAnimationTransformer } from '$lib/animations/transformers/AnimationReferenceTransformer.ts';
import { AnimationHook } from '../../src/lib/components/hooks/AnimationHook.js';

const IMG = '<img src=x onerror=globalThis.__tweenPwned=1>';

const preset = (id: string, vars: Record<string, unknown>) => ({
	id,
	timeline: [{ tweens: [{ method: 'set', vars }] }]
});

// A component saved before #154: one good animation, a legacy innerHTML tween and a byIndex tween
// whose unused fallbackValue is an object. The schema now refuses the last two.
function legacyComponent(id = 'text-card') {
	return {
		id,
		type: 'TEXT',
		text: 'hi',
		timeline: { startAt: 0, endAt: 2 },
		appearance: {
			x: 0,
			y: 0,
			width: 100,
			height: 100,
			text: {
				fontFamily: 'Arial',
				fontSize: { value: 20, unit: 'px' },
				color: '#fff',
				textAlign: 'center'
			}
		},
		animations: {
			list: [
				{ id: 'fade', name: 'Fade', startAt: 0, animation: preset('fade', { opacity: 0.5 }) },
				{
					id: 'legacy-html',
					name: 'Legacy',
					startAt: 0,
					animation: preset('legacy-html', { innerHTML: IMG })
				},
				{
					id: 'object-fallback',
					name: 'Fallback',
					startAt: 0,
					animation: preset('object-fallback', {
						x: { type: 'byIndex', expression: '1', fallbackValue: { innerHTML: IMG } }
					})
				}
			]
		}
	};
}

function legacyScene() {
	return {
		id: 's',
		settings: {
			width: 64,
			height: 48,
			duration: 2,
			fps: 10,
			backgroundColor: '#000000',
			trimZones: [{ start: 0, end: 2 }]
		},
		assets: [],
		layers: [{ id: 'l', components: [legacyComponent()] }]
	};
}

const listIds = (component: { animations: { list: Array<{ id: string }> } }) =>
	component.animations.list.map((entry) => entry.id);

afterEach(() => {
	document.body.innerHTML = '';
	delete (globalThis as Record<string, unknown>).__tweenPwned;
	vi.restoreAllMocks();
});

describe('recovering saved animations the schema now refuses', () => {
	it('drops only the refused animations of a saved scene and names them', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const scene = legacyScene();
		expect(SceneShape.safeParse(scene).success).toBe(false);

		const dropped: DroppedAnimation[] = [];
		const parsed = SceneShape.parse(recoverSceneAnimations(scene, dropped));

		const component = parsed.layers[0].components[0];
		expect(component.id).toBe('text-card');
		expect(listIds(component)).toEqual(['fade']);
		expect(JSON.stringify(parsed)).not.toContain('<img');
		expect(dropped.map((d) => [d.componentId, d.animationId])).toEqual([
			['text-card', 'legacy-html'],
			['text-card', 'object-fallback']
		]);
		const messages = warn.mock.calls.map((call) => call.join(' ')).join('\n');
		expect(messages).toContain('"legacy-html" from component "text-card"');
		expect(messages).toContain('"object-fallback" from component "text-card"');
		// The saved scene itself is left as it was.
		expect(listIds(scene.layers[0].components[0])).toEqual([
			'fade',
			'legacy-html',
			'object-fallback'
		]);
	});

	it('returns a valid scene unchanged', () => {
		const scene = { ...legacyScene(), layers: [] };
		expect(recoverSceneAnimations(scene)).toBe(scene);
	});

	it('lets a component keep its other content', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const result = ComponentShape.safeParse(recoverComponentAnimations(legacyComponent()));
		expect(result.success).toBe(true);
		expect(result.data!.text).toBe('hi');
		expect(listIds(result.data!)).toEqual(['fade']);
	});

	it('plays the recovered component with the good animation and without the payload', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const component = ComponentShape.parse(recoverComponentAnimations(legacyComponent()));
		const main = gsap.timeline({ paused: true });
		const target = document.createElement('div');
		target.textContent = 'hi';
		document.body.appendChild(target);
		const hook = new AnimationHook({
			timelineManager: {
				addLabel: (label: string, position: number) => main.addLabel(label, position),
				add: (timeline: gsap.core.Timeline, position: gsap.Position) => main.add(timeline, position)
			} as any,
			componentAnimationTransformer: new ComponentAnimationTransformer({
				animationPresetsRegister: { getPresets: () => new Map() } as any
			}),
			splitTextCache: { clearCache: vi.fn(), getSplitText: vi.fn() } as any
		});
		await hook.handle('setup', {
			data: { animations: { enabled: true } },
			contextData: component,
			resources: new Map<string, unknown>([['animationTarget', target]]),
			duration: 2,
			isActive: true,
			disabled: false
		} as any);
		main.seek(1, false);

		expect(target.style.opacity).toBe('0.5');
		expect(target.innerHTML).toBe('hi');
		expect(document.querySelector('img')).toBeNull();
		expect((globalThis as Record<string, unknown>).__tweenPwned).toBeUndefined();
		main.kill();
	});
});

describe('renderSceneLocally with a saved scene', () => {
	it('no longer rejects the whole scene for one refused tween', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-recover-test-'));
		try {
			// The trim zones remove every frame, so the render returns before a browser starts.
			const result = await renderSceneLocally({
				scene: legacyScene(),
				output: path.join(workDir, 'frames'),
				fps: 10,
				frameIndices: [0, 1],
				framesOnly: true,
				tmpDir: workDir
			});
			expect(result.ok).toBe(true);
			expect(result.frames.count).toBe(0);
			const messages = warn.mock.calls.map((call) => call.join(' ')).join('\n');
			expect(messages).toContain('"legacy-html" from component "text-card"');
		} finally {
			await fs.rm(workDir, { recursive: true, force: true });
		}
	});
});

describe('SceneBuilder.addComponent with a saved component', () => {
	it('adds the component without the refused animations', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const create = vi.fn(async (layer: unknown) => layer);
		const builder = new SceneBuilder({
			timelineManager: {} as any,
			eventManager: { emit: vi.fn() } as any,
			domManager: {} as any,
			appManager: {} as any,
			layersManager: { getAll: () => [], create } as any,
			componentsManager: {} as any,
			stateManager: {} as any,
			commandRunner: {} as any,
			mediaManager: {} as any,
			deterministicMediaManager: {} as any,
			subtitlesManager: {} as any,
			fonts: []
		});

		const added = await builder.addComponent(legacyComponent() as any);

		expect(added).toBeDefined();
		expect(listIds(added!)).toEqual(['fade']);
		const layer = create.mock.calls[0][0] as { components: Array<{ animations: any }> };
		expect(listIds(layer.components[0])).toEqual(['fade']);
		expect(JSON.stringify(layer)).not.toContain('<img');
	});
});
