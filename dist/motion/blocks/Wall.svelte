<!--
	Built-in block "@visualfries/wall": the picture shrinks into the middle of a wall of other
	pictures and videos, and comes back. Outside the move the block draws exactly the picture
	under it, so the clip lies over the footage without a seam (in a program: over a `full` or
	`punch` shot). In a slot the picture fills the slot before it shrinks. Props:

	  tiles    [{ image | footage, at?, label? }]: what is around it, nearest first; up to 8 are
	           shown and fewer are repeated, without their label. Keep a label to two or three
	           words: a long one gets small type.
	             image    { "file": "one.jpg" } (or a URL)
	             footage  name of a footage. With `cuts` or `shots` only a footage that is on
	                      screen during the clip can be drawn: use an image for any other.
	             at       second of that footage the tile shows when the wall opens (give the
	                      footage a "margin" that reaches it, or "all"); default: in step
	  out      moment the picture starts to shrink (default "start+0.2")
	  back     moment it starts to come back, which takes 0.6 s (default "end-0.6"); false: the
	           clip ends on the wall
	  label    text on the middle tile
	  footage  the middle picture when the project has no `cuts` or `shots` (default: the
	           project's first footage)
	  scale    size of a tile on the wall, as a share of the frame (default 0.3)
	  gap      space between tiles, as a share of the frame's shorter side (default 0.07)
	  tilt     how far the wall leans back, in degrees (default 9)
	  background  CSS background behind the wall (default: the brand's; can be keyed in a program)

	Every tile has the shape of the frame and is filled by its picture. Colours, corners and fonts
	come from the project's brand.
-->
<script module lang="ts">
	/** Props a program's keys may animate (see docs/MOTION.md, "Keys"). */
	export const animatable = { background: 'gradient' } as const;
</script>

<script lang="ts">
	import { useClip, useReady, type At } from '../runtime.svelte.js';
	import Footage from '../Footage.svelte';
	import { loadPicture } from '../subject-canvas.js';
	import { blockArea, coverBox, filmOf, fitWords, textMeasurer } from './block-layout.js';
	import {
		tileOffset,
		wallDistance,
		wallPoint,
		wallSlots,
		wallTiles,
		wallTransform
	} from './wall-layout.js';

	const clip = useClip();
	const props = clip.props as {
		tiles?: unknown;
		out?: At;
		back?: At | false;
		label?: string;
		footage?: string;
		scale?: number;
		gap?: number;
		tilt?: number;
		background?: string;
	};
	const area = $derived(blockArea(clip));
	const width = $derived(area.width);
	const height = $derived(area.height);
	const unit = $derived(Math.min(width, height));
	const scale = Math.max(0.05, props.scale ?? 0.3);
	const out = clip.at(props.out ?? 'start+0.2');
	const back = props.back ?? 'end-0.6';
	const main = props.footage ?? Object.keys(clip.footage)[0];
	if (!clip.footage[main])
		throw new Error(`wall: the project has no footage${main ? ` "${main}"` : ' for the middle'}.`);

	const measure = textMeasurer(clip.brand.fonts.body, 800);
	/** A label's text and font size: on the wall the tile is `scale` as large. */
	function label(text: string | undefined) {
		if (!text) return null;
		const box = { width: width * 0.78, height };
		return { text, size: fitWords([text], { box, max: (unit * 0.034) / scale, measure }).size };
	}
	const own = $derived(label(props.label));
	const pictures = wallTiles(props.tiles).map((tile) => {
		const shown = tile.footage ? clip.shown(tile.footage, Math.round(out * clip.fps)) : null;
		return { ...tile, offset: tileOffset(tile.at, shown?.frame ?? 0, clip.fps) };
	});
	for (const tile of pictures) if (tile.image) useReady(loadPicture(tile.image));
	const tiles = $derived.by(() => {
		const slots = wallSlots(width, height, (props.gap ?? 0.07) * unit);
		return pictures.map((tile, i) => ({ ...tile, ...slots[i], text: label(tile.label) }));
	});

	const open = $derived(
		clip.p(out, 0.65, 'expo.inOut') * (back === false ? 1 : clip.out(back, 0.6, 'expo.inOut'))
	);
	/**
	 * 0→1 in the first part of the move: what the middle tile needs to read as a tile, and all
	 * that is behind it. Closed, the stage shows through where the picture does not fill it.
	 */
	const edge = $derived(Math.min(1, open * 4));
	const pose = $derived({ open, scale, tilt: props.tilt ?? 9 });
	const pop = (i: number) => clip.p(out + 0.12 + i * 0.035, 0.45, 'back.out(1.4)');
	const grown = (i: number) => 0.8 + 0.2 * pop(i);
	const seen = (i: number) => edge * Math.min(1, pop(i) * 1.4);

	/** A label in the lower left corner of the tile at `slot`, lying on the leaning wall. */
	function corner(slot: { x: number; y: number }, inset: number, grow = 1): string {
		const from = (inset / width - 0.5) * grow + 0.5;
		const down = (0.5 - inset / height) * grow + 0.5;
		const at = wallPoint([slot.x + from * width, slot.y + down * height], pose, area);
		const matrix = at.matrix.map((v) => (v * grow).toFixed(5)).join();
		return `transform:matrix(${matrix},${at.x.toFixed(2)},${at.y.toFixed(2)}) translateY(-100%)`;
	}

	/**
	 * Where the middle tile draws the footage: exactly where the stage shows it. That is beside a
	 * slot, so there it fills the slot.
	 */
	const place = $derived.by(() => {
		const film = clip.footageMap ? filmOf(clip)! : clip.footage[main];
		const stage = clip.slotArea ? null : clip.camera;
		const c = stage ?? { ...coverBox(film, width, height), rotation: 0, pivot: null };
		const origin = c.pivot ? `${c.pivot.x - c.x}px ${c.pivot.y - c.y}px` : '0 0';
		return (
			`left:${c.x}px;top:${c.y}px;width:${c.width}px;height:${c.height}px;` +
			(c.rotation ? `transform-origin:${origin};transform:rotate(${c.rotation}deg)` : '')
		);
	});
</script>

<div class="vf-wall">
	<div
		class="vf-wall-back"
		style:opacity={edge}
		style:background={clip.props.background as string | undefined}
	></div>
	<div class="vf-wall-room" style:perspective="{wallDistance(width, height)}px">
		<div class="vf-wall-plane" style:transform={wallTransform(pose)}>
			{#each tiles as tile, i (i)}
				<div
					class="vf-wall-tile"
					style:left="{tile.x}px"
					style:top="{tile.y}px"
					style:--scale={scale}
					style:opacity={seen(i)}
					style:transform="scale({grown(i)})"
				>
					{#if tile.image}
						<img class="vf-wall-fill" src={tile.image} alt="" decoding="sync" />
					{:else}
						<Footage class="vf-wall-fill" name={tile.footage} offset={tile.offset} />
					{/if}
				</div>
			{/each}
			<div class="vf-wall-tile main" style:--scale={scale} style:--edge={edge}>
				{#if clip.footageMap}
					<Footage class="vf-wall-film" program style={place} />
				{:else}
					<Footage class="vf-wall-film" name={main} style={place} />
				{/if}
			</div>
		</div>
	</div>
	<!-- Labels stand outside the leaning plane: see wallPoint. -->
	{#each tiles as { text, ...slot }, i (i)}
		{#if text}
			<div
				class="vf-wall-label"
				style="font-size:{text.size}px;opacity:{seen(i)};{corner(slot, 0.7 * text.size, grown(i))}"
			>
				{text.text}
			</div>
		{/if}
	{/each}
	{#if own}
		<div
			class="vf-wall-label main"
			style="font-size:{own.size}px;opacity:{edge * clip.p(out + 0.3, 0.3)};{corner(
				{ x: 0, y: 0 },
				0.7 * own.size
			)}"
		>
			{own.text}
		</div>
	{/if}
</div>

<style>
	.vf-wall,
	.vf-wall-back,
	.vf-wall-room,
	.vf-wall-plane {
		position: absolute;
		inset: 0;
	}
	.vf-wall {
		overflow: hidden;
		font-family: var(--brand-font-body);
		font-weight: 800;
	}
	.vf-wall-back {
		background:
			radial-gradient(
				70% 90% at 15% 0%,
				color-mix(in srgb, var(--brand-primary) 22%, transparent),
				transparent
			),
			radial-gradient(90% 90% at 60% 60%, var(--brand-surface), var(--brand-background) 80%);
	}
	.vf-wall-tile {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: hidden;
		border-radius: calc(var(--brand-radius) / var(--scale));
		background: var(--brand-surface);
		box-shadow: 0 30px 110px rgb(0 0 0 / 0.55);
	}
	.vf-wall-tile.main {
		background: color-mix(in srgb, var(--brand-surface) calc(var(--edge) * 100%), transparent);
		border-radius: calc(var(--edge) * var(--brand-radius) / var(--scale));
		box-shadow:
			0 0 0 calc(var(--edge) * 5px / var(--scale)) var(--brand-accent),
			0 0 calc(var(--edge) * 60px / var(--scale)) rgb(0 0 0 / 0.6);
	}
	.vf-wall-tile :global(.vf-wall-fill) {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		-o-object-fit: cover;
		   object-fit: cover;
	}
	.vf-wall-tile :global(.vf-wall-film) {
		position: absolute;
		max-width: none;
	}
	.vf-wall-label {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		padding: 0.35em 0.7em;
		border-radius: 0.4em;
		white-space: nowrap;
		line-height: 1.2;
		background: color-mix(in srgb, var(--brand-background) 85%, transparent);
		color: var(--brand-text);
	}
	.vf-wall-label.main {
		background: var(--brand-accent);
		color: var(--brand-on-accent);
	}
</style>
