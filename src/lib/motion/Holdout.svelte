<!--
	Holds content out where a footage's subject is: everything inside is masked by the INVERSE of the
	subject matte, frame by frame. Use it in an `alpha: true` clip that goes over the original video
	in the editor — words placed "behind" the speaker are cut out where the speaker is, so the real
	footage shows through. No plate is drawn, so the overlay stays sharp at any resolution.

	  <Holdout name="talk">
	    <h1 class="behind">BEHIND</h1>
	  </Holdout>

	`offset` shifts time like on <Footage>. The mask is stretched over the Holdout box (by default the
	whole clip), so keep the box the size of the footage on screen. The footage needs a "matte".
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { useClip, useFrame } from './runtime.svelte.js';
	import { footageFrameUrl } from './footage.js';

	let {
		name,
		offset = 0,
		style = '',
		children
	}: {
		name: string;
		offset?: number;
		style?: string;
		children?: Snippet;
	} = $props();

	const clip = useClip();
	const footage = clip.footage[name];
	if (!footage) {
		throw new Error(
			`Unknown footage "${name}". Footage: ${Object.keys(clip.footage).join(', ') || 'none (add "footage" to the project)'}`
		);
	}
	if (!footage.subject) {
		throw new Error(`<Holdout name="${name}">: footage "${name}" has no matte. Add "matte" to it.`);
	}

	let el: HTMLDivElement;
	let current = '';
	useFrame(({ frame }) => {
		const src = footageFrameUrl(
			footage,
			clip.programStartFrame + frame + Math.round(offset * clip.fps),
			'subject'
		);
		if (src === current) return;
		current = src;
		const img = new Image();
		img.src = src;
		// decode first so the mask is ready before the frame is captured, then swap it in directly
		// (no Svelte state: the frame must not depend on a later flush)
		return img.decode().then(() => {
			const layers = `linear-gradient(#000 0 0), url("${src}")`;
			const size = '100% 100%, 100% 100%';
			const pos = '0 0, 0 0';
			for (const prefix of ['', '-webkit-']) {
				el.style.setProperty(`${prefix}mask-image`, layers);
				el.style.setProperty(`${prefix}mask-size`, size);
				el.style.setProperty(`${prefix}mask-position`, pos);
				el.style.setProperty(`${prefix}mask-repeat`, 'no-repeat');
			}
			el.style.setProperty('mask-composite', 'exclude');
			el.style.setProperty('-webkit-mask-composite', 'xor');
		});
	});
</script>

<div bind:this={el} class="vf-holdout" style="position:absolute;inset:0;{style}">
	{@render children?.()}
</div>
