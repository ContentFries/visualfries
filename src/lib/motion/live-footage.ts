import type { FootagePictures } from './program-stage.js';

/**
 * A proxy video of one footage source for live playback, at the project frame rate. `packed`:
 * the picture in the left half and its matte in the right half of the same frame, so the
 * subject cut-out can never be a frame off its picture.
 */
export type LiveSource = { url: string; packed: boolean };

type SideName = 'a' | 'b';
type Want = { source: string; frame: number };

type Pic = {
	el: HTMLCanvasElement;
	side: SideName;
	layer: 'plate' | 'subject';
	want: Want | null;
	look: Look;
	/** Video frame counter, video and look last drawn (see `Player.seq`). */
	drawn: { seq: number; video: HTMLVideoElement | null; look: string };
	paint(video: HTMLVideoElement, packed: boolean, look: Look): void;
};

type Player = {
	video: HTMLVideoElement;
	source: string;
	side: SideName;
	packed: boolean;
	/** Counts presented video frames (requestVideoFrameCallback), so pictures redraw only then. */
	seq: number;
	/** Source frame minus program frame for the frame last wanted (constant within a cut). */
	offset: number;
	active: boolean;
};

export type DriftSample = { at: number; drift: number; source: string };

export type LiveFootage = FootagePictures & {
	/**
	 * Keeps the videos on the clock and paints the pictures shown since the last tick: `t` is the
	 * program time in seconds, `frame` the program frame drawn.
	 */
	tick(t: number, frame: number, playing: boolean): void;
	/** Seeks `side`'s video of `source` to `frame` while another source is on screen. */
	preroll(side: SideName, source: string, frame: number): void;
	/** Resolves once every video on screen shows the frame it should (after a seek). */
	settled(): Promise<void>;
	stats: { resyncs: number; drift: DriftSample[]; stalls: number };
	destroy(): void;
};

const VERT = `attribute vec2 p;varying vec2 uv;
void main(){uv=vec2((p.x+1.)*.5,(1.-p.y)*.5);gl_Position=vec4(p,0.,1.);}`;
/**
 * One shader for every picture. Plate: the room's look as the scene's SVG filter draws it
 * (saturate 1 − 0.9 dim, then × (1 − dim), a gaussian blur). Subject: picture × matte,
 * premultiplied, its soft edge dimmed with the room (colour × (1 − dim + dim × alpha^edge)).
 */
const FRAG = `precision mediump float;
uniform sampler2D tex;uniform float pk,subj,dim,edge;uniform vec2 stp;varying vec2 uv;
vec2 pic(vec2 u){return pk>.5?vec2(u.x*.5,u.y):u;}
vec3 color(vec2 u){
	if(stp.x+stp.y<=0.)return texture2D(tex,pic(u)).rgb;
	vec3 c=vec3(0.);float n=0.;
	for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){
		float w=exp(-float(i*i+j*j)/4.5);
		c+=texture2D(tex,pic(clamp(u+vec2(float(i),float(j))*stp,.001,.999))).rgb*w;n+=w;
	}
	return c/n;
}
void main(){
	vec3 c=color(uv);
	if(subj>.5){
		float m=pk>.5?texture2D(tex,vec2(.5+uv.x*.5,uv.y)).r:1.;
		m=clamp((m-.02)/.96,0.,1.);
		c*=1.-dim+dim*pow(m,edge);
		gl_FragColor=vec4(c*m,m);
	}else{
		float l=dot(c,vec3(.2126,.7152,.0722));
		gl_FragColor=vec4(mix(vec3(l),c,1.-.9*dim)*(1.-dim),1.);
	}
}`;

type Look = { dim: number; blur: number; edge?: number };

/** A WebGL canvas that draws one picture of a (packed) proxy frame with its look. */
function painter(el: HTMLCanvasElement, subject: boolean) {
	const gl = el.getContext('webgl', { premultipliedAlpha: true, alpha: subject, antialias: false });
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
	const u = (name: string) => gl.getUniformLocation(prog, name);
	const [pk, subj, dim, edge, stp] = ['pk', 'subj', 'dim', 'edge', 'stp'].map(u);
	gl.uniform1f(subj, subject ? 1 : 0);
	return (video: HTMLVideoElement, packed: boolean, look: Look) => {
		gl.viewport(0, 0, el.width, el.height);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
		gl.uniform1f(pk, packed ? 1 : 0);
		gl.uniform1f(dim, look.dim);
		gl.uniform1f(edge, look.edge ?? 1);
		// The blur is in stage pixels; the picture is drawn `height` stage pixels tall.
		const shown = parseFloat(el.style.height) || el.height;
		const sigma = (look.blur * el.height) / shown;
		gl.uniform2f(
			stp,
			sigma > 0.5 ? sigma / 1.5 / el.width : 0,
			sigma > 0.5 ? sigma / 1.5 / el.height : 0
		);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	};
}

/**
 * The plate on a 2D canvas: the room's dim as CSS filters (the same saturate and slope as the
 * scene's SVG filter), its blur by drawing the picture small and letting the browser scale it
 * up, with a 1 px blur at that size against the blocks. Cheap without a GPU too.
 */
function platePainter(el: HTMLCanvasElement, size: [number, number]) {
	let ctx = el.getContext('2d', { alpha: false })!;
	return (video: HTMLVideoElement, packed: boolean, look: Look) => {
		const shown = parseFloat(el.style.height) || size[1];
		const sigma = (look.blur * size[1]) / shown;
		const scale = sigma > 1 ? Math.max(1 / 8, Math.min(1, 1.5 / sigma)) : 1;
		const w = Math.round(size[0] * scale);
		const h = Math.round(size[1] * scale);
		if (el.width !== w || el.height !== h) {
			[el.width, el.height] = [w, h];
			ctx = el.getContext('2d', { alpha: false })!;
		}
		const parts = [];
		if (look.dim > 0) parts.push(`saturate(${1 - 0.9 * look.dim})`, `brightness(${1 - look.dim})`);
		if (scale < 1) parts.push('blur(1px)');
		ctx.filter = parts.join(' ') || 'none';
		const vw = packed ? video.videoWidth / 2 : video.videoWidth;
		ctx.drawImage(video, 0, 0, vw, video.videoHeight, 0, 0, w, h);
	};
}

/**
 * Footage pictures for `createProgramScene` that play proxy videos instead of loading extracted
 * frames: one video per side and source, kept on the program clock (`tick`), drawn into canvases
 * the scene places, turns and filters like its `<img>` pictures. The subject comes from the
 * packed matte through WebGL.
 */
export function createLiveFootage(
	sources: Record<string, LiveSource>,
	fps: number,
	size: [number, number],
	clockAt: (perf: number) => number
): LiveFootage {
	const holder = document.createElement('div');
	holder.style.cssText =
		'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
	document.body.appendChild(holder);
	const players = new Map<string, Player>();
	const pics = new Map<HTMLElement, Pic>();
	const stats = { resyncs: 0, drift: [] as DriftSample[], stalls: 0 };
	let playing = false;

	function player(side: SideName, source: string): Player {
		const key = `${side}:${source}`;
		const p = players.get(key);
		if (p) return p;
		const src = sources[source];
		if (!src) throw new Error(`No live proxy for footage "${source}".`);
		const video = document.createElement('video');
		video.muted = true;
		video.playsInline = true;
		video.preload = 'auto';
		video.src = src.url;
		holder.appendChild(video);
		const made: Player = {
			video,
			source,
			side,
			packed: src.packed,
			seq: 0,
			offset: 0,
			active: false
		};
		video.addEventListener('waiting', () => playing && made.active && stats.stalls++);
		const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
			made.seq++;
			if (playing && made.active && !video.seeking) {
				// Where the clock is when this frame is shown, against the frame's media time.
				const t = clockAt(meta.expectedDisplayTime);
				const drift = meta.mediaTime - (t + made.offset / fps);
				stats.drift.push({ at: t, drift, source });
			}
			video.requestVideoFrameCallback(onFrame);
		};
		video.requestVideoFrameCallback(onFrame);
		players.set(key, made);
		return made;
	}

	function sync(p: Player, want: Want, t: number, frame: number) {
		const { video } = p;
		p.offset = want.frame - frame;
		if (playing) {
			// Where the source should be now, between frames too.
			const expected = (want.frame + (t * fps - frame)) / fps;
			if (video.paused) {
				if (Math.abs(video.currentTime - expected) > 0.5 / fps) video.currentTime = expected;
				video.play().catch(() => {});
				return;
			}
			const drift = video.currentTime - expected;
			if (Math.abs(drift) > 0.25) {
				video.currentTime = expected;
				stats.resyncs++;
				video.playbackRate = 1;
			} else if (Math.abs(drift) > 0.5 / fps) {
				video.playbackRate = Math.min(1.1, Math.max(0.9, 1 - drift * 2));
			} else video.playbackRate = 1;
			return;
		}
		if (!video.paused) video.pause();
		const target = (want.frame + 0.5) / fps;
		if (Math.abs(video.currentTime - target) > 0.4 / fps && !video.seeking)
			video.currentTime = target;
	}

	return {
		stats,
		create(layer, side) {
			const el = document.createElement('canvas');
			[el.width, el.height] = size;
			const pic: Pic = {
				el,
				side,
				layer,
				want: null,
				look: { dim: 0, blur: 0 },
				drawn: { seq: -1, video: null, look: '' },
				paint: layer === 'subject' ? painter(el, true) : platePainter(el, size)
			};
			pics.set(el, pic);
			return el;
		},
		live: true,
		show(el, source, _frames, frame, _layer, look) {
			const pic = pics.get(el)!;
			el.style.display = '';
			pic.want = { source, frame };
			// Motion blur is left out of the preview (see `FootagePictures.live`).
			pic.look = { dim: look?.dim ?? 0, blur: look?.blur ?? 0, edge: look?.edge };
			return null;
		},
		tick(t, frame, isPlaying) {
			playing = isPlaying;
			const wanted = new Map<Player, Want>();
			for (const pic of pics.values()) {
				if (!pic.want || pic.el.style.display === 'none') continue;
				wanted.set(player(pic.side, pic.want.source), pic.want);
			}
			for (const p of players.values()) {
				const want = wanted.get(p);
				p.active = !!want;
				if (want) sync(p, want, t, frame);
				else if (!p.video.paused) p.video.pause();
			}
			for (const pic of pics.values()) {
				if (!pic.want || pic.el.style.display === 'none') continue;
				const p = player(pic.side, pic.want.source);
				if (p.video.readyState < 2) continue;
				const look = `${pic.look.dim} ${pic.look.blur} ${pic.el.style.height}`;
				if (pic.drawn.video === p.video && pic.drawn.seq === p.seq && pic.drawn.look === look)
					continue;
				pic.paint(p.video, p.packed, pic.look);
				pic.drawn = { seq: p.seq, video: p.video, look };
			}
		},
		preroll(side, source, frame) {
			const p = player(side, source);
			if (p.active || p.video.seeking) return;
			const target = (frame + 0.02) / fps;
			if (Math.abs(p.video.currentTime - target) > 0.5 / fps) p.video.currentTime = target;
		},
		async settled() {
			const active = [...players.values()].filter((p) => p.active);
			await Promise.all(
				active.map(
					(p) =>
						new Promise<void>((done) => {
							const check = () =>
								!p.video.seeking && p.video.readyState >= 2 ? done() : requestAnimationFrame(check);
							check();
						})
				)
			);
		},
		destroy() {
			for (const p of players.values()) p.video.removeAttribute('src');
			holder.remove();
		}
	};
}
