<!--
	Built-in block "@visualfries/arrows": points at things over a picture: arrows that draw
	themselves on with an optional label at the tail, rings around a part of the picture, and a
	spotlight that darkens the rest. Draws nothing else, so it lies over the camera, a screen
	recording or another clip. Props:

	  arrows  [{ at, until?, from: [x, y], to: [x, y], label?, bend?, color? }]
	            from, to  the tail and the tip, 0–1 of the frame; a label sits on the tail, inside
	                      the safe area
	            bend      sideways curve as a share of the length, negative: the other side
	                      (default 0.2; 0: straight)
	  rings   [{ at, until?, rect: [x, y, width, height], color? }], 0–1 of the frame
	  dim     0–1, how dark everything outside the rings gets while one shows (default 0)
	  on      what the fractions are of: "frame" (default), or "footage": the picture on screen,
	          so the marks stay on their target in every format and follow the shot's moves
	  color   default colour of arrows and rings (default: the brand's accent)

	`at` and `until` are moments of the clip; without `until` a mark stays. Labels use the brand's
	body font.
-->
<script module lang="ts">
	/** Blocks mounted so far: an SVG mask needs an id no other clip on the page has. */
	let mounted = 0;
</script>

<script lang="ts">
	import { useClip, type At } from '../runtime.svelte.js';
	import { readableOn, toHex } from '../brand.js';
	import { coverBox, fitWords, safeBox, textMeasurer } from './block-layout.js';
	import {
		arrowAt,
		fractions,
		keepIn,
		onPlane,
		rectOn,
		type FractionRect,
		type Plane,
		type Point
	} from './arrows-geometry.js';

	type Mark = { at: At; until?: At; color?: string };
	type Arrow = Mark & { from: Point; to: Point; label?: string; bend?: number };
	type Ring = Mark & { rect: FractionRect };

	const clip = useClip();
	const brand = clip.brand;
	const props = clip.props as {
		arrows?: Arrow[];
		rings?: Ring[];
		dim?: number;
		on?: 'frame' | 'footage';
		color?: string;
	};
	const color = props.color ?? brand.colors.accent;
	const dim = Math.max(0, Math.min(1, props.dim ?? 0));
	const unit = Math.min(clip.width, clip.height);
	const line = unit * 0.009;
	const spot = `vf-arrows-spot-${mounted++}`;

	const safe = safeBox(clip);
	const measure = textMeasurer(brand.fonts.body, 800);
	const arrows = (props.arrows ?? []).map((a, i) => {
		fractions(a.from, 2, `arrows[${i}].from`);
		fractions(a.to, 2, `arrows[${i}].to`);
		if (!a.label) return { ...a, pill: null };
		// The label on one line; a long one gets smaller type instead of leaving the frame.
		const text = String(a.label);
		const { size } = fitWords([text], {
			box: { width: safe.width * 0.8, height: unit },
			max: unit * 0.045,
			measure
		});
		const pill = { width: (measure(text) + 1.1) * size, height: 1.75 * size };
		return { ...a, pill: { ...pill, size, text } };
	});
	const rings = (props.rings ?? []).map((r, i) => {
		fractions(r.rect, 4, `rings[${i}].rect`);
		return r;
	});

	const frame: Plane = { x: 0, y: 0, width: clip.width, height: clip.height };
	const footage = Object.values(clip.footage)[0];
	const inserted = footage ? coverBox(footage, clip.width, clip.height) : frame;
	/** What the fractions are of now: a shot's keys move the picture. */
	const plane: Plane = $derived(props.on === 'footage' ? (clip.camera ?? inserted) : frame);
	const turn = $derived(
		plane.rotation && plane.pivot
			? `rotate(${plane.rotation} ${plane.pivot.x} ${plane.pivot.y})`
			: undefined
	);

	const fade = (m: Mark) => (m.until === undefined ? 1 : clip.out(m.until, 0.25));
	const lit = (r: Ring) => clip.p(r.at, 0.35) * fade(r);

	/** A ring in clip pixels: it closes in on its rect. */
	function ringBox(r: Ring) {
		const box = rectOn(r.rect, plane);
		const grow = unit * (0.012 + 0.05 * (1 - clip.p(r.at, 0.4, 'back.out(1.8)')));
		return {
			x: box.x - grow,
			y: box.y - grow,
			width: box.width + 2 * grow,
			height: box.height + 2 * grow,
			rx: unit * 0.018
		};
	}

	function arrow(a: (typeof arrows)[number]) {
		const to = onPlane(a.to, plane);
		const tail = onPlane(a.from, plane);
		const from = a.pill ? keepIn(tail, a.pill, safe) : tail;
		return { from, ...arrowAt(from, to, a.bend ?? 0.2, clip.p(a.at, 0.55, 'power2.inOut')) };
	}
</script>

<svg class="vf-arrows" font-size={unit * 0.04} viewBox="0 0 {clip.width} {clip.height}">
	{#if dim > 0}
		<mask id={spot}>
			<rect width="100%" height="100%" fill="white" />
			<g transform={turn}>
				{#each rings as r, i (i)}
					<rect {...ringBox(r)} fill="black" opacity={lit(r)} />
				{/each}
			</g>
		</mask>
		<rect
			width="100%"
			height="100%"
			fill="black"
			mask="url(#{spot})"
			opacity={dim * Math.max(0, ...rings.map(lit))}
		/>
	{/if}
	<g transform={turn}>
		{#each rings as r, i (i)}
			<rect
				{...ringBox(r)}
				class="vf-arrows-line"
				stroke={r.color ?? color}
				stroke-width={line * 0.85}
				opacity={lit(r)}
			/>
		{/each}
	</g>
	{#each arrows as a, i (i)}
		{#if clip.after(a.at)}
			{@const { from, d, tip, angle } = arrow(a)}
			{@const head = line * 3.6 * clip.p(a.at, 0.2)}
			{@const ink = a.color ?? color}
			<g opacity={fade(a)}>
				<g class="vf-arrows-line" stroke={ink} stroke-width={line}>
					<path {d} />
					<path
						d="M {-head} {-head * 0.72} L 0 0 L {-head} {head * 0.72}"
						transform="translate({tip[0]} {tip[1]}) rotate({angle})"
					/>
				</g>
				{#if a.pill}
					<g transform="translate({from[0]} {from[1]}) scale({clip.p(a.at, 0.3, 'back.out(1.8)')})">
						<rect
							x={-a.pill.width / 2}
							y={-a.pill.height / 2}
							width={a.pill.width}
							height={a.pill.height}
							rx={a.pill.height * 0.3}
							fill={ink}
						/>
						<text
							y="0.36em"
							text-anchor="middle"
							font-size={a.pill.size}
							fill={a.color
								? readableOn(toHex(a.color), [brand.colors.text, brand.colors.background])
								: brand.colors.onAccent}>{a.pill.text}</text
						>
					</g>
				{/if}
			</g>
		{/if}
	{/each}
</svg>

<style>
	.vf-arrows {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.vf-arrows-line {
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
		filter: drop-shadow(0 0.15em 0.35em rgb(0 0 0 / 0.45));
	}
	.vf-arrows text {
		font-family: var(--brand-font-body);
		font-weight: 800;
	}
</style>
