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
/** The request header that names the page asking (set with `page.setExtraHTTPHeaders`). */
export declare const PAGE_HEADER = "x-visualfries-page";
export type AssetServer = {
    /** The port it listens on (127.0.0.1), started on first call. */
    port(): Promise<number>;
    /**
     * Registers a page that may load `allowed`; blocked requests go to `errors`. Returns the id the
     * page sends in `PAGE_HEADER`, and the release to call when the page closes.
     */
    allow(allowed: Allowed, errors: string[]): {
        id: string;
        release(): void;
    };
    close(): Promise<void>;
};
/**
 * One server for the process. Each page only gets what it registered. `missing` and `prepare`
 * let a file be made on request (see `answerFile`).
 */
export declare function createAssetServer(opts?: {
    missing?: (abs: string) => Promise<string | null>;
    prepare?: (real: string) => Promise<void>;
}): AssetServer;
