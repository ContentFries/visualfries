/**
 * Registers a temporary file: SIGINT or SIGTERM removes it before the process exits, and a
 * render still running then stops at its next file. Returns the call that unregisters it.
 */
export declare function trackPartial(file: string): () => void;
/**
 * Removes temporary files and folders (partial intermediates and encodes, join lists, footage
 * being extracted) whose name carries the id of a process no longer running: `pattern`
 * captures it. `idleMs` spares what was written to within that time; what is older goes also when
 * this process has the same id, as every container's first process does.
 */
export declare function removeOrphans(dir: string, pattern: RegExp, idleMs?: number): Promise<void>;
