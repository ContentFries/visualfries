import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import type { AudioPiece, ResolvedProgram } from './program.js';
import { sourcePath } from './probe-cache.js';
import {
	RATE,
	SILENT,
	applyGain,
	integratedLoudness,
	BLOCK,
	maxShortLoudness,
	normalizeLoudness,
	soundMeter,
	unchanged,
	type Normalized
} from './loudness.js';

/**
 * The program mixer (Node). Every piece of the resolved program is decoded with ffmpeg to 48 kHz
 * stereo float (with a pre-roll before seeks) and added sample-exactly into one buffer per stem, in a fixed order (speech by
 * cut, effects and music by program time), so the same program gives the same samples on every
 * run. The mix depends only on `program.audio`: never on segments, caching or transitions.
 *
 * - Speech: each cut's sound at its program time, with equal-power fades centred on the audio
 *   edit points and the cut's gain.
 * - Effects: each sound's loudest 100 ms at `levels.sfx` dB under the speech loudness, plus the
 *   item's gain.
 * - Music: each item's integrated loudness at `levels.music` dB under the speech loudness, plus
 *   its gain, gain keys and fades.
 * - Master: the sum, brought to `master.lufs` integrated with its true peak at or under
 *   `master.truePeak` (one gain, a true-peak limiter where needed, the gain corrected until the
 *   loudness is reached).
 *
 * The speech loudness is the integrated loudness of the speech stem as cut; a program without
 * speech uses the master loudness instead.
 */

export type StemName = 'speech' | 'sfx' | 'music';
export const STEMS: readonly StemName[] = ['speech', 'sfx', 'music'];

export type MixReport = {
	/** Integrated loudness of the speech as cut, LUFS; null: no speech or silent. */
	speech: number | null;
	/** What effect and music levels are measured from: the speech loudness, else the target. */
	reference: number;
	/** dB each piece was given before the master gain (level and its own gain). */
	pieces: { owner: string; stem: StemName; gain: number }[];
	/** Integrated loudness of the sum before normalisation, LUFS. */
	input: number;
	/** dB applied to the whole mix, and the limiter's largest reduction (0: it did not act). */
	gain: number;
	limiter: number;
	/** True-peak ceiling the mix was limited to, dBTP: the target's, less room for the encoder. */
	ceiling: number;
	/** Integrated loudness and true peak of the mix as computed, before any encoding. */
	lufs: number;
	truePeak: number;
	/** The same, measured on the encoded audio of the delivered file (render only). */
	delivered?: { lufs: number; truePeak: number };
	/** Targets the result misses (loudness more than 0.5 LU off, a true peak over the ceiling). */
	warnings: string[];
};

export type MixedProgram = {
	/** Interleaved stereo at 48 kHz, exactly the program's length. */
	samples: Float32Array;
	/**
	 * Each stem with the master gain and limiter applied: the stems add up to `samples` (within
	 * float rounding, about 1e-5).
	 */
	stems: Record<StemName, Float32Array> | null;
	report: MixReport;
};

export type MixOptions = {
	/** Folder the pieces' files are relative to (the project's). */
	dir: string;
	/** Keep the stems (speech, effects, music). */
	stems?: boolean;
	/** false: no loudness normalisation (the sum as mixed). */
	normalize?: boolean;
	/** dB under the true-peak target the mix is limited to, as room for a lossy encoder. */
	headroom?: number;
};

const linear = (decibels: number) => Math.pow(10, decibels / 20);
const toSample = (seconds: number) => Math.round(seconds * RATE);

/** Program sample frames: the picture's length at 48 kHz. */
const programSamples = (program: Pick<ResolvedProgram, 'frames' | 'fps'>) =>
	Math.round((program.frames / program.fps) * RATE);

/** True when the program has any sound to mix. */
export const hasSound = (program: ResolvedProgram) =>
	program.audio.speech.length + program.audio.sfx.length + program.audio.music.length > 0;

/** The stems as mixed, before the master gain. */
type RawMix = {
	speech: Float32Array;
	effects: Float32Array | null;
	bed: Float32Array | null;
	sum: Float32Array;
	speechLufs: number;
	reference: number;
	pieces: MixReport['pieces'];
};

/** Mixes the program's sound. Null when it has none. */
export async function mixProgram(
	program: ResolvedProgram,
	opts: MixOptions
): Promise<MixedProgram | null> {
	if (!hasSound(program)) return null;
	const raw = await mixStems(program, opts);
	const ceiling = program.audio.master.truePeak - (opts.headroom ?? 0);
	const done = normalized(raw, opts, program.audio.master.lufs, ceiling);
	const samples = new Float32Array(raw.sum.length);
	let at = 0;
	for (const block of done.blocks()) {
		samples.set(block, at);
		at += block.length;
	}
	return { samples, ...finish(program, raw, done, ceiling) };
}

/**
 * Decodes and adds every piece. Each stem sums in its own buffer and the stems add up in one
 * fixed order, with or without `stems` (float sums depend on their order, and the mix must not
 * depend on the option). Only a few decoded pieces are held at a time.
 */
async function mixStems(program: ResolvedProgram, opts: MixOptions): Promise<RawMix> {
	const frames = programSamples(program);
	const { levels, master } = program.audio;
	const [speechPieces, sfx, music] = [
		program.audio.speech,
		program.audio.sfx,
		program.audio.music
	].map((pieces) => pieces.map(fromFileStart));
	const wanted = (pieces: AudioPiece[]): Decode[] =>
		pieces.map((p) => ({
			file: sourcePath(opts.dir, p.file),
			srcIn: p.srcIn,
			frames: pieceSpan(p, frames).frames
		}));
	const pieces: MixReport['pieces'] = [];

	const speech = new Float32Array(frames * 2);
	await decodeInOrder(wanted(speechPieces), LONG, (sound, i, from) =>
		addPiece(speech, sound, speechPieces[i], speechPieces[i].gain, from)
	);
	for (const p of speechPieces) pieces.push({ owner: p.owner, stem: 'speech', gain: p.gain });
	const speechLufs = integratedLoudness(speech);
	const reference = speechLufs === SILENT ? master.lufs : speechLufs;

	const keep = !!opts.stems;
	const effects = sfx.length || keep ? new Float32Array(frames * 2) : null;
	// The level of these comes from the whole sound, so none is added in blocks.
	await decodeInOrder(wanted(sfx), Infinity, (sound, i) => {
		const p = sfx[i];
		const own = maxShortLoudness(sound);
		const gain = own === SILENT ? p.gain : reference + levels.sfx - own + p.gain;
		addPiece(effects!, sound, p, gain);
		pieces.push({ owner: p.owner, stem: 'sfx', gain });
	});
	const bed = music.length || keep ? new Float32Array(frames * 2) : null;
	await decodeInOrder(wanted(music), Infinity, (sound, i) => {
		const p = music[i];
		const own = integratedLoudness(sound);
		const level = own === SILENT ? maxShortLoudness(sound, 0.4) : own;
		const gain = level === SILENT ? p.gain : reference + levels.music - level + p.gain;
		addPiece(bed!, sound, p, gain);
		pieces.push({ owner: p.owner, stem: 'music', gain });
	});

	// Without stems the sum takes the speech buffer's place (one buffer less); a missing stem
	// adds nothing (x + 0 is x exactly).
	const sum = keep ? new Float32Array(frames * 2) : speech;
	for (let i = 0; i < sum.length; i++)
		sum[i] = speech[i] + (effects ? effects[i] : 0) + (bed ? bed[i] : 0);
	return { speech, effects, bed, sum, speechLufs, reference, pieces };
}

const normalized = (raw: RawMix, opts: MixOptions, target: number, ceiling: number): Normalized =>
	opts.normalize === false ? unchanged(raw.sum) : normalizeLoudness(raw.sum, target, ceiling);

/** Applies the master gain and limiter to the stems (in place) and writes the report. */
function finish(
	program: ResolvedProgram,
	raw: RawMix,
	done: Normalized,
	ceiling: number
): Omit<MixedProgram, 'samples'> {
	let stems: MixedProgram['stems'] = null;
	if (raw.sum !== raw.speech) {
		const g = linear(done.gain);
		const limiter = done.limiter();
		stems = { speech: raw.speech, sfx: raw.effects!, music: raw.bed! };
		for (const stem of Object.values(stems)) {
			for (let i = 0; i < stem.length; i++) stem[i] *= g;
			if (limiter) applyGain(stem, limiter);
		}
	}
	const report: MixReport = {
		speech: raw.speechLufs === SILENT ? null : round(raw.speechLufs),
		reference: round(raw.reference),
		pieces: raw.pieces.map((r) => ({ ...r, gain: round(r.gain) })),
		input: round(done.input),
		gain: round(done.gain),
		limiter: round(done.reduction),
		ceiling: round(ceiling),
		lufs: round(done.lufs),
		truePeak: round(done.truePeak),
		warnings: []
	};
	report.warnings = mixWarnings(program, report);
	return { stems, report };
}

/** Loudness more than this many LU off the target is reported. */
const LOUDNESS_TOLERANCE = 0.5;

function mixWarnings(program: ResolvedProgram, report: MixReport): string[] {
	const { lufs, truePeak } = program.audio.master;
	const result = report.delivered ?? report;
	const where = report.delivered ? 'The delivered audio' : 'The mix';
	const out: string[] = [];
	if (Number.isFinite(result.lufs) && Math.abs(result.lufs - lufs) > LOUDNESS_TOLERANCE)
		out.push(
			`${where} is ${result.lufs} LUFS, ${round(Math.abs(result.lufs - lufs))} LU off the ${lufs} LUFS target${report.limiter < -6 ? ` even with the limiter taking up to ${-report.limiter} dB` : ''}; lower "mix.loudness" or make the sound less peaky.`
		);
	if (result.truePeak > truePeak)
		out.push(`${where} peaks at ${result.truePeak} dBTP, over the ${truePeak} dBTP ceiling.`);
	return out;
}

/** dB of room under the ceiling for AAC at 192 kbit/s, which overshoots peaks by up to ~0.7 dB. */
const ENCODER_HEADROOM = 0.5;
/** Encodes at most, correcting what the encoder changed. */
const MAX_ENCODES = 4;
/** LU the delivered loudness may differ from the target without another encode. */
const DELIVERY_TOLERANCE = 0.1;

export type EncodedMix = Omit<MixedProgram, 'samples'> & {
	/** The encoded audio file (`opts.output`). */
	file: string;
};

/**
 * Mixes the program and encodes it to AAC (`opts.output`, an .m4a) through a float WAV
 * (`opts.wav`, removed afterwards), leaving room under the true-peak ceiling for the encoder.
 * The encoded file is decoded and measured; when its true peak passes the ceiling, or its
 * loudness is more than 0.1 LU off the target, the mix is normalised again with that difference
 * fed back and encoded again (four encodes at most). The report's `delivered` is what the
 * encoded file measures. Null when the program has no sound.
 */
export async function encodeProgramMix(
	program: ResolvedProgram,
	opts: MixOptions & { wav: string; output: string; bitrate?: string }
): Promise<EncodedMix | null> {
	if (!hasSound(program)) return null;
	const raw = await mixStems(program, opts);
	const { lufs: loudness, truePeak: target } = program.audio.master;
	let headroom = opts.headroom ?? ENCODER_HEADROOM;
	// What the encoder changes is measured and fed back: the true peak it adds becomes more
	// room under the ceiling, the loudness it takes (high frequencies it drops) a higher target.
	let aim = loudness;
	let done!: Normalized;
	let delivered!: { lufs: number; truePeak: number };
	for (let attempt = 0; ; attempt++) {
		done = normalized(raw, opts, aim, target - headroom);
		try {
			await writeWavBlocks(opts.wav, raw.sum.length, done.blocks());
			await ffmpeg([
				'-y',
				'-i',
				opts.wav,
				'-c:a',
				'aac',
				'-b:a',
				opts.bitrate ?? '192k',
				opts.output
			]);
		} finally {
			await fs.rm(opts.wav, { force: true });
		}
		const meter = soundMeter();
		const encoded = { file: opts.output, srcIn: 0, frames: (raw.sum.length >> 1) + RATE };
		await decodeBlocks(encoded, meter.push);
		const measured = meter.result();
		delivered = { lufs: round(measured.lufs), truePeak: round(measured.truePeak) };
		const peakOver = measured.truePeak - target;
		const loudnessOff = Number.isFinite(measured.lufs) ? loudness - measured.lufs : 0;
		if (opts.normalize === false || attempt === MAX_ENCODES - 1) break;
		if (peakOver <= 0 && Math.abs(loudnessOff) <= DELIVERY_TOLERANCE) break;
		if (peakOver > 0) headroom += peakOver + 0.1;
		aim += loudnessOff;
	}
	const mixed = finish(program, raw, done, target - headroom);
	mixed.report.delivered = delivered;
	mixed.report.warnings = mixWarnings(program, mixed.report);
	return { ...mixed, file: opts.output };
}

/**
 * A piece reaching before its file (a program file written by an older version) starts with the
 * sound instead: later and shorter by the missing part, so every sample keeps its place.
 */
function fromFileStart(p: AudioPiece): AudioPiece {
	if (p.srcIn >= 0) return p;
	const early = -p.srcIn;
	return {
		...p,
		srcIn: 0,
		at: p.at + early,
		dur: p.dur === null ? null : Math.max(0, p.dur - early),
		fadeIn: Math.max(0, p.fadeIn - early)
	};
}

const round = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

/**
 * Where a piece plays, in program sample frames: its first frame, how many frames it may take
 * (to its end, or for `dur: null` to the program end), and where its fades fall. Fades are
 * placed from the piece's own end, so a file that runs out sooner ends there without them.
 */
function pieceSpan(p: AudioPiece, programFrames: number) {
	const start = toSample(p.at);
	const end = p.dur === null ? programFrames : toSample(p.at + p.dur);
	return {
		start,
		end,
		frames: Math.max(0, Math.min(end, programFrames) - start),
		fadeIn: Math.max(0, toSample(p.at + p.fadeIn) - start),
		fadeOut:
			p.dur === null ? toSample(p.fadeOut) : Math.max(0, end - toSample(p.at + p.dur - p.fadeOut))
	};
}

/**
 * Adds a decoded piece into `target` at its program time: gain in dB, gain keys, and
 * equal-power fades (sin over the fade-in, its mirror over the fade-out, measured at sample
 * centres, so two fades over the same frames keep the power at every frame). `from`: the
 * piece's frame the samples start at, when it comes in blocks.
 */
function addPiece(
	target: Float32Array,
	samples: Float32Array,
	p: AudioPiece,
	gain: number,
	from = 0
) {
	const programFrames = target.length >> 1;
	const span = pieceSpan(p, programFrames);
	const end = Math.min(from + (samples.length >> 1), span.frames);
	const base = linear(gain);
	const keys = p.gainKeys?.length ? p.gainKeys : null;
	let k = 0;
	for (let i = from; i < end; i++) {
		const n = span.start + i;
		let w = base;
		if (i < span.fadeIn) w *= Math.sin((Math.PI / 2) * ((i + 0.5) / span.fadeIn));
		const left = span.end - 1 - n;
		if (left < span.fadeOut) w *= Math.sin((Math.PI / 2) * ((left + 0.5) / span.fadeOut));
		if (keys) {
			const t = n / RATE;
			while (k < keys.length && keys[k].at <= t) k++;
			const db =
				k === 0
					? keys[0].gain
					: k === keys.length
						? keys[keys.length - 1].gain
						: keys[k - 1].gain +
							((keys[k].gain - keys[k - 1].gain) * (t - keys[k - 1].at)) /
								(keys[k].at - keys[k - 1].at);
			w *= linear(db);
		}
		target[2 * n] += samples[2 * (i - from)] * w;
		target[2 * n + 1] += samples[2 * (i - from) + 1] * w;
	}
}

type Decode = { file: string; srcIn: number; frames: number };

/** Pieces of more sample frames than this are added while they decode, never held whole. */
const LONG = 60 * RATE;

/**
 * Decodes the pieces and gives them to `add` in their order, a few ffmpeg processes at a time.
 * A piece longer than `long` sample frames comes in blocks, with the frame each starts at.
 */
async function decodeInOrder(
	pieces: Decode[],
	long: number,
	add: (sound: Float32Array, i: number, from: number) => void,
	jobs = 4
) {
	const ahead = new Map<number, Promise<Float32Array>>();
	let next = 0;
	for (const [i, piece] of pieces.entries()) {
		for (; next < Math.min(pieces.length, i + jobs); next++) {
			if (pieces[next].frames > long) continue;
			const sound = decode(pieces[next]);
			// A failure is reported when the piece's turn comes.
			sound.catch(() => {});
			ahead.set(next, sound);
		}
		const sound = await ahead.get(i);
		ahead.delete(i);
		if (sound) add(sound, i, 0);
		else await decodeBlocks(piece, (block, from) => add(block, i, from));
	}
}

/**
 * Seconds decoded before `srcIn` and dropped: decoders of compressed formats (MP3 in particular)
 * need a little audio after a seek before their output is right.
 */
const PREROLL = 0.2;

/** A piece's sound in one buffer. */
async function decode(piece: Decode): Promise<Float32Array> {
	const out = new Float32Array(piece.frames * 2);
	const frames = await decodeBlocks(piece, (block, from) => out.set(block, from * 2));
	return frames === piece.frames ? out : out.slice(0, frames * 2);
}

/**
 * At most `frames` sample frames of a file's first audio stream from `srcIn` seconds, as
 * interleaved stereo float at 48 kHz (mono plays on both sides), given to `take` in blocks with
 * the frame each starts at; a block is only good during the call. Returns how many frames there
 * were: fewer when the file ends. The decode starts up to 0.2 s earlier and drops exactly that
 * many frames, so the first frame kept is `srcIn` itself.
 */
function decodeBlocks(
	{ file, srcIn, frames }: Decode,
	take: (block: Float32Array, from: number) => void
): Promise<number> {
	if (frames <= 0) return Promise.resolve(0);
	const preroll = srcIn > 0 ? Math.min(PREROLL, srcIn) : 0;
	const skip = Math.round(preroll * RATE) * 8;
	const seek = srcIn - preroll;
	const args = [
		'-v',
		'error',
		...(seek > 0 ? ['-ss', seek.toFixed(6)] : []),
		// A little more than needed: the cut to the exact frame count happens here.
		'-t',
		(preroll + frames / RATE + 0.05).toFixed(6),
		'-i',
		file,
		'-map',
		'0:a:0',
		'-ac',
		'2',
		'-ar',
		String(RATE),
		'-f',
		'f32le',
		'-c:a',
		'pcm_f32le',
		'pipe:1'
	];
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, {
			stdio: ['ignore', 'pipe', 'pipe']
		});
		// Bytes past the pre-roll, up to the frames asked for, gathered into whole blocks.
		const block = new Float32Array(BLOCK * 2);
		const bytes = new Uint8Array(block.buffer);
		let skipped = 0;
		let given = 0;
		let filled = 0;
		let err = '';
		const give = () => {
			const count = Math.min(filled >> 3, frames - given);
			if (count > 0) take(block.subarray(0, count * 2), given);
			given += count;
			filled = 0;
		};
		p.stdout.on('data', (d: Buffer) => {
			let from = Math.min(d.length, skip - skipped);
			skipped += from;
			while (from < d.length) {
				const part = d.subarray(from, from + (bytes.length - filled));
				bytes.set(part, filled);
				filled += part.length;
				from += part.length;
				if (filled === bytes.length) give();
			}
		});
		p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
		p.on('error', reject);
		p.on('close', (code) => {
			if (code !== 0)
				return reject(
					new Error(`Could not read the sound of ${file} (ffmpeg ${code}): ${err.trim()}`)
				);
			give();
			resolve(given);
		});
	});
}

function ffmpeg(args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-v', 'error', ...args], {
			stdio: ['ignore', 'ignore', 'pipe']
		});
		let err = '';
		p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${err.trim()}`))
		);
	});
}

/** Writes interleaved stereo float samples as a 48 kHz 32-bit float WAV file. */
export const writeWav = (file: string, samples: Float32Array) =>
	writeWavBlocks(file, samples.length, [samples]);

/** The same, from blocks that add up to `length` samples. */
async function writeWavBlocks(file: string, length: number, blocks: Iterable<Float32Array>) {
	const data = length * 4;
	const header = Buffer.alloc(58);
	header.write('RIFF', 0, 'ascii');
	header.writeUInt32LE(50 + data, 4);
	header.write('WAVE', 8, 'ascii');
	header.write('fmt ', 12, 'ascii');
	header.writeUInt32LE(18, 16);
	header.writeUInt16LE(3, 20); // IEEE float
	header.writeUInt16LE(2, 22);
	header.writeUInt32LE(RATE, 24);
	header.writeUInt32LE(RATE * 8, 28);
	header.writeUInt16LE(8, 32);
	header.writeUInt16LE(32, 34);
	header.writeUInt16LE(0, 36);
	header.write('fact', 38, 'ascii');
	header.writeUInt32LE(4, 42);
	header.writeUInt32LE(length >> 1, 46);
	header.write('data', 50, 'ascii');
	header.writeUInt32LE(data, 54);
	const handle = await fs.open(file, 'w');
	try {
		await handle.write(header);
		for (const samples of blocks) {
			// The samples' own bytes, no copy (little-endian, as every platform Node runs on is).
			const body = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
			for (let at = 0; at < body.length; at += 1 << 24)
				await handle.write(body.subarray(at, Math.min(body.length, at + (1 << 24))));
		}
	} finally {
		await handle.close();
	}
}
