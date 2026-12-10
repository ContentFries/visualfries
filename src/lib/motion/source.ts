/**
 * Where a footage's video or matte is read from: a file of the project, or an http(s) URL that
 * ffmpeg reads by byte ranges, so a render that draws a minute of a long recording downloads
 * about that minute. Pure: shared by the loader and the program's hashes.
 */

/** Whether a footage `src` or `matte` is an http(s) URL. */
export const isUrl = (source: string) => /^https?:\/\//i.test(source);

/**
 * What names a source in hashes and cache keys: a URL without its query (a signed URL gets a new
 * signature with every link to the same video), a file as given.
 */
export const sourceId = (source: string) =>
	isUrl(source) ? source.replace(/[?#].*$/, '') : source;
