<!--
	Built-in block "@visualfries/screen": a screenshot or a screen recording in a window, with a
	camera that glides to the part being talked about and a caption for each stop: beside the window
	in a landscape frame, above it in the others, always in the safe area. Props:

	  image    a screenshot: { "file": "home.png" } (or a URL)
	  footage  or a recording: name of the footage (default: the project's only footage; with
	           `cuts` or `shots`, what is on screen, so give the shot under the clip the
	           recording as its "source")
	  stops    [{ at, rect?, label? }], in time order: at `at` the camera glides to `rect`,
	           [x, y, width, height] in fractions 0–1 of the picture (default: all of it), and
	           `label` is the caption (plain text). A `rect` wider than the window's shape is
	           cropped to it
	  title    text in the window's bar, e.g. an address
	  bar      false: a bare picture without the bar (a phone recording)
	  aspect   shape of the picture in the window, "16:9" or a number; a shape other than the
	           picture's own is filled, never letterboxed (default: the picture's own; "1:1" or
	           "4:5" makes a wide recording larger in a portrait frame)
	  background  CSS background behind the window (default: the brand's; "none": the window
	           lies over the picture; can be keyed in a program)

	Colours, corners and fonts come from the project's brand.
-->
<script module lang="ts">
	/** Props a program's keys may animate (see docs/MOTION.md, "Keys"). */
	export const animatable = { background: 'gradient' } as const;
</script>

<script lang="ts">
	import { useClip, useReady, type At } from '../runtime.svelte.js';
	import Footage from '../Footage.svelte';
	import { loadPicture } from '../subject-canvas.js';
	import { blockArea, filmOf, fitWords, textMeasurer } from './block-layout.js';
	import { needsAt } from './block-props.js';
	import { aspectOf, cameraOn, glide, partOf, screenLayout } from './screen-camera.js';

	const clip = useClip();
	const props = clip.props as {
		image?: string;
		footage?: string;
		stops?: { at: At; rect?: unknown; label?: string }[];
		title?: string;
		bar?: boolean;
		aspect?: string | number;
		background?: string;
	};
	const recording = props.footage ?? (clip.footageMap ? undefined : Object.keys(clip.footage)[0]);
	if (!props.image && !filmOf(clip))
		throw new Error('screen: give the block an "image" or the project a footage to show.');

	/** Size of the image: known when it is loaded, before the first frame. */
	let image = $state.raw({ width: 16, height: 9 });
	if (props.image)
		useReady(
			loadPicture(props.image).then((img) => {
				image = { width: img.naturalWidth, height: img.naturalHeight };
			})
		);
	/** Size of the picture; a cut to another source under the clip changes it. */
	const source = $derived(props.image ? image : (clip.footage[recording ?? ''] ?? filmOf(clip)!));

	const stops = (props.stops ?? []).map((s, i) => {
		needsAt(`screen: stops[${i}]`, s);
		return { ...s, part: partOf(s.rect, i) };
	});
	const area = $derived(blockArea(clip));
	const layout = $derived(
		screenLayout(area, aspectOf(props.aspect, source), {
			bar: props.bar ?? true,
			caption: stops.some((s) => s.label)
		})
	);
	const view = $derived({
		width: layout.window.width,
		height: layout.window.height - layout.bar
	});
	const camera = $derived(
		cameraOn(
			glide(stops.map((s) => ({ part: s.part, done: clip.p(s.at, 0.9, 'expo.inOut') }))),
			source,
			view
		)
	);

	const measure = textMeasurer(clip.brand.fonts.heading, 900);
	const captions = $derived(
		stops.map((s) => {
			const words = String(s.label ?? '')
				.split(/\s+/)
				.filter(Boolean);
			const box = layout.caption;
			if (!box || !words.length) return null;
			const { size, lines } = fitWords(words, {
				box,
				max: 0.1 * Math.min(area.width, area.height),
				measure,
				lineHeight: 1.08
			});
			return { size, lines: lines.map((line) => line.map((i) => words[i]).join(' ')) };
		})
	);
	/** 0→1 while stop `i` is the current one; the next stop takes its caption away first. */
	const showing = (i: number) =>
		clip.p(clip.at(stops[i].at) + 0.2, 0.35, 'power3.out') *
		(stops[i + 1] ? clip.out(stops[i + 1].at, 0.2) : 1);

	const rise = $derived(clip.p(0, 0.6, 'expo.out'));
</script>

<div class="vf-screen">
	<div class="vf-screen-back" style:background={clip.props.background as string | undefined}></div>
	<div
		class="vf-screen-window"
		style:left="{layout.window.x}px"
		style:top="{layout.window.y}px"
		style:width="{layout.window.width}px"
		style:height="{layout.window.height}px"
		style:--bar="{layout.bar}px"
		style:opacity={clip.p(0, 0.25)}
		style:transform="translateY({(1 - rise) * 12}%) scale({0.94 + 0.06 * rise})"
	>
		{#if layout.bar}
			<div class="vf-screen-bar"><i></i><i></i><i></i><span>{props.title ?? ''}</span></div>
		{/if}
		<div class="vf-screen-view" style:height="{view.height}px">
			<div
				class="vf-screen-picture"
				style:width="{source.width}px"
				style:height="{source.height}px"
				style:transform="translate({camera.x}px,{camera.y}px) scale({camera.scale})"
			>
				{#if props.image}
					<img src={props.image} alt="" decoding="sync" />
				{:else if recording}
					<Footage name={recording} />
				{:else}
					<Footage program />
				{/if}
			</div>
		</div>
	</div>
	{#if layout.caption}
		{#each captions as caption, i (i)}
			{#if caption}
				<div
					class="vf-screen-caption"
					class:beside={layout.beside}
					style:left="{layout.caption.x}px"
					style:top="{layout.caption.y}px"
					style:width="{layout.caption.width}px"
					style:height="{layout.caption.height}px"
					style:font-size="{caption.size}px"
					style:opacity={showing(i)}
					style:transform="translateY({(1 - showing(i)) * 0.4}em)"
				>
					{#each caption.lines as line, l (l)}<div>{line}</div>{/each}
				</div>
			{/if}
		{/each}
	{/if}
</div>

<style>
	.vf-screen,
	.vf-screen-back {
		position: absolute;
		inset: 0;
		overflow: hidden;
	}
	.vf-screen-back {
		background:
			radial-gradient(
				70% 90% at 15% 0%,
				color-mix(in srgb, var(--brand-primary) 22%, transparent),
				transparent
			),
			radial-gradient(90% 90% at 60% 60%, var(--brand-surface), var(--brand-background) 80%);
	}
	.vf-screen-window {
		position: absolute;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border-radius: calc(var(--brand-radius) * 1.5);
		background: var(--brand-surface);
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--brand-text) 16%, transparent),
			0 40px 110px rgb(0 0 0 / 0.55);
	}
	.vf-screen-bar {
		flex: none;
		display: flex;
		align-items: center;
		height: var(--bar);
		gap: calc(var(--bar) * 0.18);
		padding: 0 calc(var(--bar) * 0.45);
		color: var(--brand-muted);
		font: 500 calc(var(--bar) * 0.46) var(--brand-font-body);
	}
	.vf-screen-bar i {
		flex: none;
		width: calc(var(--bar) * 0.26);
		height: calc(var(--bar) * 0.26);
		border-radius: 50%;
		background: color-mix(in srgb, var(--brand-text) 24%, transparent);
	}
	.vf-screen-bar span {
		margin-left: calc(var(--bar) * 0.3);
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.vf-screen-view {
		position: relative;
		overflow: hidden;
	}
	.vf-screen-picture {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
	}
	.vf-screen-picture :global(:is(img, canvas)) {
		display: block;
		width: 100%;
		height: 100%;
	}
	.vf-screen-caption {
		position: absolute;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		text-align: center;
		white-space: nowrap;
		line-height: 1.08;
		font-family: var(--brand-font-heading);
		font-weight: 900;
		font-synthesis: none;
		color: var(--brand-text);
		/* Not text-shadow, with which a GPU draws large type a rounding step differently each time. */
		filter: drop-shadow(0 0.05em 0.12em rgb(0 0 0 / 0.4));
	}
	.vf-screen-caption.beside {
		justify-content: center;
		text-align: left;
	}
</style>
