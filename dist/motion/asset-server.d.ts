export declare const CONTENT_TYPES: Record<string, string>;
export declare const contentType: (file: string) => string;
/** Folders (with everything under them) and single files a page may load. */
export type Allowed = {
    roots: string[];
    files: string[];
};
export type FileAnswer = {
    status: 200;
    file: string;
    abs: string;
} | {
    status: 403;
    abs: string;
} | {
    status: 404;
};
/**
 * What `/@fs/<absolute path>` answers: the file when one of `sets` allows it (symlinks are
 * resolved first, so a link inside the project cannot reach outside it), 403 outside them, 404
 * when it does not exist. `missing` may resolve a path that does not exist yet (a file made on
 * request) to the real path it will have.
 */
export declare function answerFile(pathname: string, sets: Allowed[], missing?: (abs: string) => Promise<string | null>): Promise<FileAnswer>;
/**
 * The cookie that names the page asking. A cookie of the pages' own origin and not a header: a
 * header of the page goes to every host it asks, and makes a font from a CDN need a preflight the
 * CDN may refuse. A sandboxed iframe (an origin of its own) sends no cookie and gets no files.
 */
export declare const PAGE_COOKIE = "visualfries-page";
/** The page id in a `Cookie` header, or '' without one. */
export declare function pageOf(cookies?: string): string;
export type ServedPage = {
    id: string;
    release(): void;
    receive(key: string, bytes: number): Promise<Buffer>;
};
/** Where a page posts a frame it was asked for. */
export declare const framePath: (key: string) => string;
export type AssetServer = {
    /** The port it listens on (127.0.0.1), started on first call. */
    port(): Promise<number>;
    /**
     * Registers a page that may load `allowed`; blocked requests go to `errors`. Returns the id the
     * page sends in `PAGE_COOKIE`, and the release to call when the page closes. `receive` waits
     * for the page to post exactly `bytes` bytes to `framePath(key)`.
     */
    allow(allowed: Allowed, errors: string[]): ServedPage;
    close(): Promise<void>;
};
/**
 * One server for the process. Each page only gets what it registered. `missing` and `prepare`
 * let a file be made on request (see `answerFile`); `prepare` answers the file to send.
 */
export declare function createAssetServer(opts?: {
    missing?: (abs: string) => Promise<string | null>;
    prepare?: (real: string) => Promise<string>;
}): AssetServer;
