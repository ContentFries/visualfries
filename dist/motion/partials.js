import fs from 'node:fs/promises';
import { rmSync } from 'node:fs';
import path from 'node:path';
/**
 * Temporary files of renders (partial encodes, intermediates, join lists): removed when the
 * process is interrupted, and swept by the next render when a killed process left them behind.
 */
/** Temporary files of this process, removed when it is interrupted. */
const partials = new Set();
let onSignal = null;
/** Set by SIGINT or SIGTERM: no render of this process writes another temporary file. */
let interrupted = null;
/**
 * Registers a temporary file: SIGINT or SIGTERM removes it before the process exits, and a
 * render still running then stops at its next file. Returns the call that unregisters it.
 */
export function trackPartial(file) {
    if (interrupted)
        throw new Error(`Render stopped by ${interrupted}.`);
    partials.add(file);
    if (!onSignal) {
        onSignal = (signal) => {
            interrupted = signal;
            for (const f of partials)
                rmSync(f, { force: true });
            partials.clear();
            process.off('SIGINT', onSignal);
            process.off('SIGTERM', onSignal);
            onSignal = null;
            // Others listening (Playwright closes its browsers) end the process; else end it as
            // the signal would have.
            if (!process.listenerCount(signal))
                process.kill(process.pid, signal);
        };
        process.on('SIGINT', onSignal);
        process.on('SIGTERM', onSignal);
    }
    return () => {
        partials.delete(file);
        if (!partials.size && onSignal) {
            process.off('SIGINT', onSignal);
            process.off('SIGTERM', onSignal);
            onSignal = null;
        }
    };
}
const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === 'EPERM';
    }
};
const isIdle = async (file, ms) => {
    const st = await fs.stat(file).catch(() => null);
    return !!st && st.mtimeMs < Date.now() - ms;
};
/**
 * Removes temporary files and folders (partial intermediates and encodes, join lists, footage
 * being extracted) whose name carries the id of a process no longer running: `pattern`
 * captures it. With `idleMs` the id does not count, only that nothing was written for that long:
 * containers that share the folder have process ids of their own, often the same ones. What this
 * process still tracks stays.
 */
export async function removeOrphans(dir, pattern, idleMs = 0) {
    const names = await fs.readdir(dir).catch(() => []);
    await Promise.all(names.map(async (name) => {
        const m = pattern.exec(name);
        const file = path.join(dir, name);
        if (!m || partials.has(file))
            return;
        const left = idleMs ? await isIdle(file, idleMs) : !alive(Number(m[1]));
        if (!left)
            return;
        await fs.rm(file, { force: true, recursive: true });
    }));
}
