import type { FootagePictures } from './program-stage.js';
import type { FootageLayer } from './footage.js';
import type { LiveSource } from './live-manifest.js';
import {
	alignTo,
	copyState,
	createQueue,
	createWaits,
	drawnAlready,
	followClock,
	frameDrift,
	offsetMoved,
	pictureCut,
	plateDraw,
	proxySettled,
	recentDrift,
	smoothDrift,
	Superseded,
	type VideoStep,
	type VideoWant
} from './live-sync.js';
import {
	AHEAD_SECONDS,
	assignVideos,
	bufferedAfter,
	GRACE_MS,
	hasRoom,
	inside,
	needsAt,
	nextFootage,
	preloads,
	stocked,
	supplyOf,
	surplus,
	worstSupply,
	type NextFootage,
	type Preload,
	type Stretch,
	type Supply,
	type VideoSupply
} from './live-supply.js';

type SideName = 'a' | 'b';
type Look = { dim: number; blur: number; edge?: number };

type Pic = {
	el: HTMLCanvasElement;
	side: SideName;
	layer: 'plate' | 'subject';
	want: { source: string; frame: number } | null;
	/** Wall time (see `wall`) `want` moved to its source. */
	since: number;
	/** The video that shows `want` (see `assignVideos`), as of the last tick. */
	player: Player | null;
	look: Look;
	/** Video frame counter, video and look last drawn (see `Player.seq`). */
	drawn: { seq: number; video: HTMLVideoElement | null; source: string | null; look: string };
	paint(video: HTMLVideoElement, source: LiveSource, look: Look): void;
};

const NOT_DRAWN: Pic['drawn'] = { seq: -1, video: null, source: null, look: '' };

type Player = {
	video: HTMLVideoElement;
	source: string;
	/** `screen`: shows the picture; `block`: sought by `picture` for frames the picture does not show. */
	kind: 'screen' | 'block';
	/** Seeks and draws for `picture`, one at a time (a `block` video). */
	queue: ReturnType<typeof createQueue>;
	/** Wall time something last needed it (see `KEEP_MS`). */
	usedAt: number;
	/** Loaded ahead, and nothing has needed it yet. */
	spare: boolean;
	live: LiveSource;
	/** Counts presented video frames (requestVideoFrameCallback), so pictures redraw only then. */
	seq: number;
	/** What the scene wanted of it at the last tick; null while it is off screen. */
	want: VideoWant | null;
	/** Presented frames ahead of the clock, smoothed (see `presentedDrift`); null: no samples. */
	drift: number | null;
	/** `performance.now()` of the last drift sample. */
	sampled: number;
};

/** A frame a block asked of a `block` video at the frame drawn last. */
type Ask = {
	player: Player;
	frame: number;
	state: 'waiting' | 'drawn' | 'gave up';
	/** Source frames it is ahead of the picture (null: the picture shows other footage). */
	lead: number | null;
};

export type DriftSample = { at: number; drift: number; source: string };

export type LiveFootage = FootagePictures & {
	/**
	 * Keeps the videos on the clock and paints the pictures shown since the last tick: `t` is the
	 * program time in seconds, `frame` the program frame drawn. While playback waits (`waiting`),
	 * a picture still showing another source than wanted is hidden after the grace.
	 */
	tick(t: number, frame: number, playing: boolean, waiting?: boolean): void;
	/**
	 * A program frame is about to be drawn: what blocks asked for before no longer counts. After a
	 * `jump` (a seek, another revision) asks still waiting are dropped.
	 */
	drawing(jump: boolean): void;
	/** Whether the footage of program frame `frame`, and what blocks asked for, is there. */
	supply(frame: number): Supply;
	/** Whether a playback that waits can go on from `frame` (see `stocked`). */
	ready(frame: number): boolean;
	/** Stands the videos on program frame `frame`, not drawn yet, while playback waits for it. */
	stand(frame: number): void;
	/**
	 * Loads the footage the program comes to after `frame` and stands it on its first frame, so a
	 * cut finds it decoded (see `nextFootage`); unloads videos nothing needs any more.
	 */
	ahead(frame: number): void;
	/**
	 * An explicit seek to program time `t`: seeks every video on screen to where it should be at
	 * once, playing too (`tick` would only let it catch up).
	 */
	align(t: number): void;
	/**
	 * Resolves once every video on screen shows the frame it should (after a seek), or at once
	 * after `destroy`; rejects when one fails to load or is still not there after 15 s.
	 */
	settled(): Promise<void>;
	/**
	 * Source frame `frame` of `source` as a picture of its own, for blocks (`<Footage>`,
	 * `<Subject>`, `clip.picture()`): `plate`, or `subject` with the matte as its alpha.
	 */
	picture(source: string, frame: number, layer: FootageLayer): Promise<HTMLCanvasElement>;
	/** Forgets the pictures (a new scene makes its own); the videos stay loaded. */
	reset(stretches: Stretch[]): void;
	stats: { resyncs: number; drift: DriftSample[]; stalls: number };
	destroy(): void;
};

const VERT = `attribute vec2 p;varying vec2 uv;
void main(){uv=vec2((p.x+1.)*.5,(1.-p.y)*.5);gl_Position=vec4(p,0.,1.);}`;
/**
 * The subject: picture × matte, premultiplied, its soft edge dimmed with the room
 * (colour × (1 − dim + dim × alpha^edge)), as the scene's SVG filter draws it.
 */
const FRAG = `precision mediump float;
uniform sampler2D tex;uniform float pk,dim,edge;varying vec2 uv;
void main(){
	vec3 c=texture2D(tex,pk>.5?vec2(uv.x*.5,uv.y):uv).rgb;
	float m=pk>.5?texture2D(tex,vec2(.5+uv.x*.5,uv.y)).r:1.;
	m=clamp((m-.02)/.96,0.,1.);
	c*=1.-dim+dim*pow(m,edge);
	gl_FragColor=vec4(c*m,m);
}`;

/** A WebGL canvas that draws the subject of a packed proxy frame with its look. */
function subjectPainter(el: HTMLCanvasElement) {
	const gl = el.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
	if (!gl) throw new Error('The live player needs WebGL.');
	const shader = (type: number, src: string) => {
		const s = gl.createShader(type)!;
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)!);
		return s;
	};
	const prog = gl.createProgram()!;
	gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
	gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
	gl.linkProgram(prog);
	gl.useProgram(prog);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
	const loc = gl.getAttribLocation(prog, 'p');
	gl.enableVertexAttribArray(loc);
	gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
	for (const [k, v] of [
		[gl.TEXTURE_MIN_FILTER, gl.LINEAR],
		[gl.TEXTURE_MAG_FILTER, gl.LINEAR],
		[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
		[gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
	])
		gl.texParameteri(gl.TEXTURE_2D, k, v);
	const [pk, dim, edge] = ['pk', 'dim', 'edge'].map((name) => gl.getUniformLocation(prog, name));
	return (video: HTMLVideoElement, source: LiveSource, look: Look) => {
		const [w, h] = source.size;
		if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
		gl.viewport(0, 0, w, h);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
		gl.uniform1f(pk, source.packed ? 1 : 0);
		gl.uniform1f(dim, look.dim);
		gl.uniform1f(edge, look.edge ?? 1);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	};
}

/** The plate on a 2D canvas, drawn as `plateDraw` says: cheap without a GPU too. */
function platePainter(el: HTMLCanvasElement) {
	let ctx = el.getContext('2d', { alpha: false })!;
	return (video: HTMLVideoElement, source: LiveSource, look: Look) => {
		const draw = plateDraw(source.size, el.style.height, look, video.videoWidth, source.packed);
		if (el.width !== draw.width || el.height !== draw.height) {
			[el.width, el.height] = [draw.width, draw.height];
			ctx = el.getContext('2d', { alpha: false })!;
		}
		ctx.filter = draw.filter;
		ctx.drawImage(video, 0, 0, draw.sourceWidth, video.videoHeight, 0, 0, draw.width, draw.height);
	};
}

const playVideo = (video: HTMLVideoElement) => void video.play().catch(() => {});

const videoState = (video: HTMLVideoElement) => ({
	seeking: video.seeking,
	readyState: video.readyState,
	currentTime: video.currentTime,
	failed: !!video.error
});

const ranges = (t: TimeRanges) =>
	Array.from({ length: t.length }, (_, i): [number, number] => [t.start(i), t.end(i)]);

const videoSupply = (video: HTMLVideoElement): VideoSupply => ({
	...videoState(video),
	buffered: ranges(video.buffered),
	duration: Number.isFinite(video.duration) ? video.duration : Infinity,
	idle: video.networkState === video.NETWORK_IDLE && video.preload === 'auto'
});

/**
 * Lets a video load on, or stops it with what it has. Chromium stops for `metadata` and goes on
 * from there; a browser that does not just loads on.
 */
function letLoad(video: HTMLVideoElement, on: boolean) {
	const preload = on ? 'auto' : 'metadata';
	if (video.preload !== preload) video.preload = preload;
}

/** Loads a failed video again, where it stood. */
function reload(video: HTMLVideoElement) {
	const time = video.currentTime;
	video.load();
	video.currentTime = time;
}

/** Real milliseconds: a host that plays faster scales `performance.now`, not this. */
const wall = () => Date.now();

const loadError = (p: Player) =>
	new Error(
		`The live proxy of footage "${p.source}" failed to load: ${p.video.error?.message || `media error ${p.video.error?.code}`}.`
	);

/** A copy of a video frame (`sourceWidth` of it) at `size`, so later frames cannot change it. */
function snapshot(
	image: CanvasImageSource,
	sourceWidth: number,
	sourceHeight: number,
	size: [number, number]
) {
	const out = document.createElement('canvas');
	[out.width, out.height] = size;
	out.getContext('2d')!.drawImage(image, 0, 0, sourceWidth, sourceHeight, 0, 0, ...size);
	return out;
}

type Steps = {
	[K in VideoStep['kind']]: (
		p: Player,
		step: Extract<VideoStep, { kind: K }>,
		stats: LiveFootage['stats']
	) => void;
};

/** What each step of `followClock` does to a player's video. */
const STEPS: Steps = {
	none() {},
	pause({ video }, step) {
		video.pause();
		if (step.seek !== null) video.currentTime = step.seek;
	},
	seek(p, step, stats) {
		p.video.currentTime = step.time;
		p.drift = null;
		if (step.resync) {
			stats.resyncs++;
			p.video.playbackRate = 1;
		}
		if (step.play) playVideo(p.video);
	},
	play: ({ video }) => playVideo(video),
	rate({ video }, step) {
		if (video.playbackRate !== step.rate) video.playbackRate = step.rate;
	}
};

const apply = (p: Player, step: VideoStep, stats: LiveFootage['stats']) =>
	(STEPS[step.kind] as (p: Player, step: VideoStep, stats: LiveFootage['stats']) => void)(
		p,
		step,
		stats
	);

/** Drift samples kept for `stats` (about ten minutes at 25 fps). */
const MAX_SAMPLES = 15_000;

/**
 * Footage pictures for `createProgramScene` that play proxy videos instead of loading extracted
 * frames: a video per source on screen, kept on the program clock (`tick`), drawn into canvases
 * the scene places, turns and filters like its `<img>` pictures. A source has a second video
 * where a transition shows two stretches of it, and while a jump to a part not loaded comes up.
 * The subject comes from the packed matte through WebGL. The videos sit hidden in `parent`.
 * `stretches` says which footage the program shows when (`footageStretches`).
 */
export function createLiveFootage(
	sources: Record<string, LiveSource>,
	fps: number,
	clockAt: (perf: number) => number,
	stretches: Stretch[],
	parent: HTMLElement
): LiveFootage {
	const holder = document.createElement('div');
	holder.style.cssText =
		'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
	parent.appendChild(holder);
	let players: Player[] = [];
	let pics = new Map<HTMLElement, Pic>();
	let asks: Ask[] = [];
	/** Counts jumps: an ask from before the last one is `Superseded`. */
	let jumps = 0;
	const stats = { resyncs: 0, drift: [] as DriftSample[], stalls: 0 };
	let playing = false;
	/** Videos load ahead: what plays now leaves them the link (see `hasRoom`). */
	let room = false;
	const waits = createWaits(requestAnimationFrame, cancelAnimationFrame, wall);
	/** Draws the subject of a packed frame for `picture` (made on first use). */
	let matte: { el: HTMLCanvasElement; paint: Pic['paint'] } | null = null;

	const timeOf = (frame: number) => (frame + 0.5) / fps;
	/** Where source frame `frame` is in `p`'s video: its last frame when the proxy ends before. */
	const timeIn = (p: Player, frame: number) => inside(videoSupply(p.video), timeOf(frame), fps);

	/** Loads a video of `source` from second `time` on: sought before it has loaded anything. */
	function load(kind: Player['kind'], source: string, time: number): Player {
		const live = sources[source];
		if (!live) throw new Error(`No live proxy for footage "${source}".`);
		const video = document.createElement('video');
		video.crossOrigin = 'anonymous';
		video.muted = true;
		video.playsInline = true;
		video.preload = 'auto';
		video.src = live.url;
		video.currentTime = time;
		holder.appendChild(video);
		const made: Player = {
			video,
			source,
			kind,
			live,
			queue: createQueue(),
			usedAt: wall(),
			spare: false,
			seq: 0,
			want: null,
			drift: null,
			sampled: 0
		};
		video.addEventListener('waiting', () => playing && made.want && stats.stalls++);
		const onFrame = (now: number, meta: VideoFrameCallbackMetadata) => {
			made.seq++;
			const t = clockAt(meta.expectedDisplayTime);
			const sample = frameDrift(made.want, playing, video.seeking, meta.mediaTime, t, fps);
			if (sample !== null) measured(made, sample, now, t);
			video.requestVideoFrameCallback(onFrame);
		};
		video.requestVideoFrameCallback(onFrame);
		players.push(made);
		return made;
	}

	function loadAhead(kind: Player['kind'], source: string, time: number): Player {
		return Object.assign(load(kind, source, time), { spare: true });
	}

	function unload({ video }: Player) {
		video.pause();
		video.removeAttribute('src');
		video.load();
		video.remove();
	}

	/** A drift sample of `p` at `now` (ms), `t` the clock when its frame shows. */
	function measured(p: Player, sample: number, now: number, t: number) {
		p.drift = smoothDrift(recentDrift(p.drift, p.sampled, now), sample);
		p.sampled = now;
		if (stats.drift.length < MAX_SAMPLES)
			stats.drift.push({ at: t, drift: sample, source: p.source });
	}

	/** Something needs `p` now: it loads on, and stays. One that failed ahead gets another try. */
	function use(p: Player) {
		letLoad(p.video, true);
		p.usedAt = wall();
		if (p.spare && p.video.error) reload(p.video);
		p.spare = false;
	}

	const onScreen = () => players.filter((p) => p.kind === 'screen');

	/** The videos that show these source frames, loaded when there is none (see `assignVideos`). */
	function videosFor(wants: { source: string; frame: number }[]): Player[] {
		const loaded = onScreen();
		const at = wants.map((w) => ({ source: w.source, time: timeOf(w.frame) }));
		const picked = assignVideos(
			at,
			loaded.map((p) => ({ source: p.source, time: p.video.currentTime, onScreen: !!p.want }))
		);
		const made = new Map<string, Player>();
		return at.map((w, i) => {
			const key = `${w.source}:${w.time}`;
			const p = loaded[picked[i] ?? -1] ?? made.get(key) ?? load('screen', w.source, w.time);
			made.set(key, p);
			use(p);
			return p;
		});
	}

	/** What the stage shows at program frame `frame`, with the videos that show it. */
	function needed(frame: number) {
		const needs = needsAt(stretches, frame).filter((n) => sources[n.source]);
		const videos = videosFor(needs);
		return needs.map((need, i) => ({ need, time: timeOf(need.frame), player: videos[i] }));
	}

	/** The scene hides a picture itself, or the whole side it is on (b, after a transition). */
	const visible = ({ el, want }: Pic) =>
		!!want &&
		el.style.display !== 'none' &&
		el.closest<HTMLElement>('[data-side]')?.style.display !== 'none';
	const shownPics = () => [...pics.values()].filter(visible);

	/** What the scene wants of each video at program frame `frame`. */
	function wants(frame: number) {
		const wanted = new Map<Player, VideoWant>();
		const needs = needsAt(stretches, frame);
		const shown = shownPics();
		videosFor(shown.map((pic) => pic.want!)).forEach((p, i) => {
			const pic = shown[i];
			const held = needs.some((n) => n.side === pic.side && n.held);
			pic.player = p;
			wanted.set(p, { frame: pic.want!.frame, programFrame: frame, held });
		});
		return wanted;
	}

	/** Keeps one player on the clock at `t`, or pauses it when nothing on screen wants it. */
	function steer(p: Player, want: VideoWant | null, t: number, now: number) {
		if (offsetMoved(p.want, want)) p.drift = null;
		p.want = want;
		const { video } = p;
		if (!want) return void (video.paused || video.pause());
		const drift = recentDrift(p.drift, p.sampled, now);
		const state = {
			paused: video.paused,
			seeking: video.seeking,
			currentTime: video.currentTime,
			drift
		};
		apply(p, followClock(state, want, t, fps, playing), stats);
	}

	function follow(t: number, frame: number) {
		const wanted = wants(frame);
		const now = performance.now();
		for (const p of onScreen()) steer(p, wanted.get(p) ?? null, t, now);
	}

	function paintPicture(pic: Pic) {
		const p = pic.player!;
		if (p.video.readyState < 2) return;
		const look = `${pic.look.dim} ${pic.look.blur} ${pic.look.edge} ${pic.el.style.height}`;
		if (drawnAlready(pic.drawn, p.seq, p.video, look)) return;
		pic.paint(p.video, p.live, pic.look);
		pic.drawn = { seq: p.seq, video: p.video, source: p.source, look };
		pic.el.style.visibility = '';
	}

	/** Hides a picture that has shown another source than wanted for longer than the grace. */
	function hideOther(pic: Pic) {
		const { source } = pic.drawn;
		if (source === null || source === pic.want!.source || wall() - pic.since < GRACE_MS) return;
		pic.el.style.visibility = 'hidden';
		pic.drawn = NOT_DRAWN;
	}

	/** Seeks a paused video to `time` unless it stands on that frame or is on its way there. */
	function seekTo({ video }: Player, time: number) {
		if (Math.abs(video.currentTime - time) * fps > 0.51) video.currentTime = time;
	}

	/** Whether `p`'s video has second `time` loaded. */
	const holds = (p: Player, time: number) => bufferedAfter(ranges(p.video.buffered), time) !== null;

	/** Whether `p`'s video shows source frame `frame` (see `timeIn`, `proxySettled`). */
	function shows(p: Player, frame: number) {
		const want = { frame: timeIn(p, frame) * fps - 0.5, programFrame: 0, held: true };
		return proxySettled(videoState(p.video), want, 0, fps, false);
	}

	function makeMatte() {
		const el = document.createElement('canvas');
		return { el, paint: subjectPainter(el) };
	}

	/** The frame `p`'s video shows now, copied (`cut` as `pictureCut` says). */
	function draw(p: Player, cut: 'plate' | 'subject') {
		const { video, live } = p;
		if (cut === 'plate') {
			const width = plateDraw(live.size, '', { dim: 0, blur: 0 }, video.videoWidth, live.packed);
			return snapshot(video, width.sourceWidth, video.videoHeight, live.size);
		}
		matte ??= makeMatte();
		matte.paint(video, live, { dim: 0, blur: 0 });
		return snapshot(matte.el, live.size[0], live.size[1], live.size);
	}

	/** Polls `state` until it is `ready`; rejects when the footage failed or the ask is `gone`. */
	const settle = (state: () => ReturnType<typeof copyState>, player: () => Player, what: string) =>
		waits.until(() => {
			const now = state();
			if (now === 'failed') return loadError(player());
			return now === 'gone' ? new Superseded() : now === 'ready';
		}, what);

	/** Source frame `frame` copied from the video of the picture `pic`, which wants it too. */
	async function fromScreen(pic: Pic, source: string, frame: number, cut: 'plate' | 'subject') {
		const jump = jumps;
		const video = () => (pic.player?.source === source ? pic.player : null);
		const state = () => {
			if (jump !== jumps) return 'gone';
			const p = video();
			return copyState(
				p && videoState(p.video),
				{ source, frame },
				visible(pic) ? pic.want : null,
				fps,
				playing
			);
		};
		await settle(state, () => pic.player!, `Frame ${frame} of footage "${source}"`);
		return draw(pic.player!, cut);
	}

	/**
	 * Source frame `frame` copied from a video only blocks use, sought to it. Its asks take turns
	 * (seek, wait, copy), so each gets its own frame.
	 */
	async function fromBlockVideo(source: string, frame: number, cut: 'plate' | 'subject') {
		const own = players.find((x) => x.kind === 'block' && x.source === source);
		const p = own ?? load('block', source, timeOf(frame));
		const beside = shownPics().find((pic) => pic.want!.source === source);
		const lead = beside ? frame - beside.want!.frame : null;
		const ask: Ask = { player: p, frame, state: 'waiting', lead };
		const jump = jumps;
		asks.push(ask);
		use(p);
		const state = () => {
			p.usedAt = wall();
			return jump === jumps ? shows(p, frame) : 'gone';
		};
		try {
			return await p.queue.run(async () => {
				if (jump === jumps) seekTo(p, timeIn(p, frame));
				await settle(state, () => p, `Frame ${frame} of footage "${source}"`);
				ask.state = 'drawn';
				return draw(p, cut);
			});
		} finally {
			if (ask.state === 'waiting') ask.state = 'gave up';
		}
	}

	/**
	 * Source frame `frame` of `source` for a block: from a video that shows it already, else from
	 * the picture on the stage when it is on that frame too, else from a video of the blocks' own.
	 */
	async function picture(source: string, frame: number, layer: FootageLayer) {
		const cut = pictureCut(source, layer, sources[source]?.packed ?? false);
		const there = onScreen().find((p) => p.source === source && shows(p, frame) === 'ready');
		if (there) return draw(there, cut);
		const same = shownPics().find((x) => x.want!.source === source && x.want!.frame === frame);
		return same ? fromScreen(same, source, frame, cut) : fromBlockVideo(source, frame, cut);
	}

	/** Whether the footage of an ask has loaded. Merely late does not count: the block catches up. */
	const askLoaded = ({ player: p, frame, state }: Ask) =>
		state === 'drawn' || shows(p, frame) === 'ready' || holds(p, timeIn(p, frame));

	const askWant = ({ player }: Ask) => ({ time: player.video.currentTime, left: Infinity });

	const askStocked = (ask: Ask) =>
		ask.state !== 'waiting' &&
		askLoaded(ask) &&
		stocked(videoSupply(ask.player.video), askWant(ask), fps);

	const isStocked = ({ need, time, player }: ReturnType<typeof needed>[number]) =>
		stocked(videoSupply(player.video), { time, left: need.left }, fps);

	const screenSupply = (frame: number) =>
		needed(frame).map(({ need, time, player }) =>
			supplyOf(videoSupply(player.video), { ...need, time }, fps)
		);

	/** Whether what plays at these places, and the blocks' videos, leave the link to the next. */
	const leaveRoom = (now: ReturnType<typeof needed>) =>
		now.every(({ need, time, player }) =>
			hasRoom(videoSupply(player.video), { time, left: need.left }, room, fps)
		) && asks.every((ask) => hasRoom(videoSupply(ask.player.video), askWant(ask), room, fps));

	/**
	 * Stands a video for `next` that is not `inUse` on its first frame, loaded when there is none;
	 * null when that has to load and may not yet. One that loads stops while it may not.
	 */
	function prepare(next: Preload, inUse: Player[], mayLoad: boolean): Player | null {
		const { kind, source, time } = next;
		const free = players.find((p) => p.kind === kind && p.source === source && !inUse.includes(p));
		if (!free) return mayLoad ? loadAhead(kind, source, time) : null;
		letLoad(free.video, mayLoad);
		if (!mayLoad && !holds(free, time)) return null;
		seekTo(free, time);
		free.usedAt = wall();
		return free;
	}

	/** The videos to load ahead of `coming` with these `inUse` (see `preloads`). */
	function nextVideos(coming: NextFootage[], inUse: Player[]): Preload[] {
		const using = inUse.map(({ kind, source, video }) => ({
			kind,
			source,
			buffered: ranges(video.buffered)
		}));
		const lead = asks.find((ask) => ask.lead !== null)?.lead ?? null;
		return preloads(coming, using, lead, fps);
	}

	/** Unloads the videos nothing needs (see `surplus`). */
	function unloadSurplus(coming: NextFootage[]) {
		const old = players.filter(({ video, source, usedAt }) => {
			const loading = video.networkState === video.NETWORK_LOADING;
			const unused = wall() - usedAt;
			return surplus({ source, time: video.currentTime, loading, unused }, coming, fps);
		});
		if (!old.length) return;
		players = players.filter((p) => !old.includes(p));
		old.forEach(unload);
	}

	return {
		stats,
		live: true,
		create(layer, side) {
			const el = document.createElement('canvas');
			[el.width, el.height] = [2, 2];
			const pic: Pic = {
				el,
				side,
				layer,
				want: null,
				since: 0,
				player: null,
				look: { dim: 0, blur: 0 },
				drawn: NOT_DRAWN,
				paint: layer === 'subject' ? subjectPainter(el) : platePainter(el)
			};
			pics.set(el, pic);
			return el;
		},
		show(el, source, _frames, frame, _layer, look) {
			const pic = pics.get(el)!;
			el.style.display = '';
			if (pic.want?.source !== source) pic.since = wall();
			pic.want = { source, frame };
			// Motion blur is left out of the preview (see `FootagePictures.live`).
			pic.look = look ?? { dim: 0, blur: 0 };
			return null;
		},
		tick(t, frame, isPlaying, waiting = false) {
			playing = isPlaying;
			follow(t, frame);
			shownPics().forEach(paintPicture);
			if (waiting) shownPics().forEach(hideOther);
		},
		drawing(jump) {
			asks = [];
			if (jump) jumps++;
		},
		supply(frame) {
			// A block may be late like a seek may: the picture itself is there.
			const blocks = asks.map((ask): Supply => (askLoaded(ask) ? 'there' : 'late'));
			return worstSupply([...screenSupply(frame), ...blocks]);
		},
		ready: (frame) => needed(frame).every(isStocked) && asks.every(askStocked),
		stand(frame) {
			playing = false;
			const standing = needed(frame);
			for (const p of onScreen()) if (!p.video.paused) p.video.pause();
			for (const { player, time } of standing) seekTo(player, time);
		},
		ahead(frame) {
			const now = needed(frame);
			const inUse = [...now, ...asks].map((n) => n.player);
			const coming = nextFootage(stretches, frame, AHEAD_SECONDS * fps).filter(
				(n) => sources[n.source]
			);
			// What plays now loads first, then the next, then the one after.
			room = leaveRoom(now);
			let mayLoad = room;
			for (const n of nextVideos(coming, inUse)) {
				const p = prepare(n, inUse, mayLoad);
				mayLoad &&= !!p && stocked(videoSupply(p.video), n, fps);
			}
			for (const { player } of asks) player.usedAt = wall();
			unloadSurplus(coming);
		},
		align(t) {
			for (const p of onScreen()) {
				if (!p.want) continue;
				const time = alignTo(p.video, p.want, t, fps, playing);
				if (time === null) continue;
				p.video.currentTime = time;
				p.video.playbackRate = 1;
				p.drift = null;
			}
		},
		async settled() {
			const active = onScreen().filter((p) => p.want);
			await Promise.all(
				active.map((p) =>
					waits.until(() => {
						const now = proxySettled(
							videoState(p.video),
							p.want,
							clockAt(performance.now()),
							fps,
							playing
						);
						return now === 'failed' ? loadError(p) : now === 'ready';
					}, `The live proxy of footage "${p.source}"`)
				)
			);
		},
		picture,
		reset(next) {
			pics = new Map();
			stretches = next;
		},
		destroy() {
			waits.end();
			players.forEach(unload);
			holder.remove();
		}
	};
}
