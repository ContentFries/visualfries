/**
 * What one `render` of a program makes: the joined `video`, or only a part of it for the cache,
 * its `chunks` (`--chunks`, `--dry-run`) or its `sound` (`--sound`).
 */
export type RenderPart = 'video' | 'chunks' | 'sound';
/** The part the flags ask for; flags of another part are refused. */
export declare function renderPart(args: string[]): RenderPart;
