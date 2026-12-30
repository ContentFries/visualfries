// Layout and tiles of the wall block, kept out of the component so they can be tested.
import type { Clip } from '../runtime.svelte.js';

/** One entry of the `tiles` prop. */
export type WallTile = { image?: string; footage?: string; at?: number; label?: string };

/** The tiles around the middle one of a 3 × 3 wall. */
const AROUND = 8;
/** How far the side columns are shifted against the middle one, as a share of a row. */
const SHIFT = 0.12;

/**
 * Where the eight tiles around the middle one stand (their top left corner; the middle one is at
 * 0, 0), nearest first, so a wall of few pictures shows each of them close by. The left column is
 * shifted down and the right one up.
 */
export function wallSlots(width: number, height: number, gap: number): { x: number; y: number }[] {
	const cells = [
		[-1, 0],
		[1, 0],
		[0, -1],
		[0, 1],
		[-1, -1],
		[1, 1],
		[1, -1],
		[-1, 1]
	];
	const row = height + gap;
	return cells.map(([column, r]) => ({
		x: column * (width + gap),
		y: r * row - column * SHIFT * row
	}));
}

/**
 * Eight tiles from the `tiles` prop: fewer are repeated, so the wall has no holes. A label stands
 * on the first of them only.
 */
export function wallTiles(tiles: unknown): WallTile[] {
	if (!Array.isArray(tiles) || !tiles.length)
		throw new Error('wall: "tiles" needs at least one { "image": … } or { "footage": "name" }.');
	tiles.forEach((tile: WallTile | null, i) => {
		if (!tile || !!tile.image === !!tile.footage)
			throw new Error(`wall: tile ${i + 1} needs either "image" or "footage".`);
	});
	return Array.from({ length: AROUND }, (_, i) =>
		i < tiles.length ? tiles[i] : { ...tiles[i % tiles.length], label: undefined }
	);
}

/**
 * The frame of footage `name` that is due at clip frame `frame`. Without a cut list it can lie
 * outside the footage: `<Footage>` adds a tile's offset first and clamps after it.
 */
export function dueFrame(
	clip: Pick<Clip, 'footage' | 'footageMap' | 'programStartFrame' | 'shown'>,
	name: string,
	frame: number
): number {
	if (clip.footageMap) return clip.shown(name, frame)?.frame ?? 0;
	return clip.programStartFrame + frame - (clip.footage[name]?.startFrame ?? 0);
}

/**
 * `offset` (seconds) for a tile's `<Footage>`, so that the tile shows second `at` of its footage
 * when the wall opens. `due` is the footage's frame for that moment (`dueFrame`). Without `at`
 * the tile plays in step with the edit.
 */
export function tileOffset(at: number | undefined, due: number, fps: number): number {
	return at === undefined ? 0 : at - due / fps;
}

/** How far the wall's plane turns when it is open, in degrees. */
const TURN = 3.5;

/** How the wall stands: how far it is open (0–1), a tile's size on it, and its lean in degrees. */
export type WallPose = { open: number; scale: number; tilt: number };

/** The camera's distance from the wall (the CSS `perspective`), in px. */
export const wallDistance = (width: number, height: number) => 1.5 * Math.max(width, height);

const lean = ({ open, scale, tilt }: WallPose) => ({
	size: 1 - (1 - scale) * open,
	back: tilt * open,
	turn: -TURN * open
});

/**
 * The transform of the wall's plane. Closed it is `none`, so the middle tile is exactly the
 * picture under the clip.
 */
export function wallTransform(pose: WallPose): string {
	if (pose.open <= 0) return 'none';
	const { size, back, turn } = lean(pose);
	return `scale(${size.toFixed(5)}) rotateX(${back.toFixed(4)}deg) rotateZ(${turn.toFixed(4)}deg)`;
}

/**
 * Where the wall shows its point (`x`, `y`) (px of the closed wall), and how it is stretched and
 * turned there, as a CSS matrix without perspective. Labels are placed with it: on a GPU
 * Chromium draws text under a perspective transform a rounding step differently each time.
 */
export function wallPoint(
	[x, y]: [number, number],
	pose: WallPose,
	{ width, height }: { width: number; height: number }
): { x: number; y: number; matrix: [number, number, number, number] } {
	const { size, back, turn } = lean(pose);
	const [b, t] = [(back * Math.PI) / 180, (turn * Math.PI) / 180];
	const distance = wallDistance(width, height);
	/** From the middle: along the wall, down the wall and towards the camera. */
	const place = (dx: number, dy: number) => {
		const down = dx * Math.sin(t) + dy * Math.cos(t);
		const across = dx * Math.cos(t) - dy * Math.sin(t);
		return [size * across, size * down * Math.cos(b), (down * Math.sin(b)) / distance];
	};
	const [px, py, pz] = place(x - width / 2, y - height / 2);
	const near = 1 / (1 - pz);
	/** How the point on screen moves with one px along the wall's `x` or `y`. */
	const slope = (dx: number, dy: number): [number, number] => {
		const [ax, ay, az] = place(dx, dy);
		return [near * (ax + px * near * az), near * (ay + py * near * az)];
	};
	return {
		x: width / 2 + px * near,
		y: height / 2 + py * near,
		matrix: [...slope(1, 0), ...slope(0, 1)]
	};
}
