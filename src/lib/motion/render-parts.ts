/**
 * What one `render` of a program makes: the joined `video`, or only a part of it for the cache,
 * its `chunks` (`--chunks`, `--dry-run`) or its `sound` (`--sound`).
 */
export type RenderPart = 'video' | 'chunks' | 'sound';

const CHUNK_FLAGS = ['--chunks', '--dry-run'];
/** Flags of the render that joins the video. */
const VIDEO_FLAGS = ['--output', '--stems'];

/** The part the flags ask for; flags of another part are refused. */
export function renderPart(args: string[]): RenderPart {
	const chunkFlag = CHUNK_FLAGS.find((flag) => args.includes(flag));
	const sound = args.includes('--sound');
	if (!chunkFlag && !sound) return 'video';
	const videoFlag = VIDEO_FLAGS.find((flag) => args.includes(flag));
	if (videoFlag)
		throw new Error(
			`${videoFlag} belongs to the render that joins the video; --chunks, --dry-run and --sound only fill .visualfries/segments/. Run render again with ${videoFlag} and without them once every chunk file is there.`
		);
	if (chunkFlag && sound)
		throw new Error(
			`--sound mixes only the sound and ${chunkFlag} is about chunks: run them as two renders, at the same time if you like.`
		);
	return sound ? 'sound' : 'chunks';
}
