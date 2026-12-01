/*
 * Star progress, saved in the browser. Each played level can earn three stars, and each one stays
 * once earned (owner, 2026-11-30: they needn't come from the same run):
 *   0. no deaths: delivered and landed without dying (a restart with R wipes the slate, like the score)
 *   1. beat the clock: finished with any time bonus left
 *   2. all rescued: every hostage on the level brought home (free on a level with none)
 * Keyed by level file name, so reordering levels keeps progress; renaming a file drops it.
 */

export type Stars = [boolean, boolean, boolean];

const STORAGE_KEY = 'thrustlifter.stars';

export type Progress = Record<string, Stars>;

export function loadProgress(): Progress {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return {};
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: Progress = {};
    for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) out[k] = [!!v[0], !!v[1], !!v[2]];
    return out;
  } catch {
    return {};
  }
}

function save(p: Progress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* private mode or storage full: progress just isn't kept */
  }
}

export function starsFor(p: Progress, file: string): Stars {
  return p[file] ?? [false, false, false];
}

export function countStars(s: Stars): number {
  return s.filter(Boolean).length;
}

/** Total stars over the given (played) levels. */
export function totalStars(p: Progress, files: string[]): number {
  return files.reduce((n, f) => n + countStars(starsFor(p, f)), 0);
}

/** Merge a run's stars into the progress (pure). Returns the new progress and which stars are new. */
export function mergeStars(p: Progress, file: string, run: Stars): { progress: Progress; fresh: Stars } {
  const old = starsFor(p, file);
  const fresh = run.map((s, i) => s && !old[i]) as Stars;
  const merged = old.map((s, i) => s || run[i]) as Stars;
  return { progress: { ...p, [file]: merged }, fresh };
}

/** Record a finished run (saved). Returns which of its stars are newly earned. */
export function recordStars(file: string, run: Stars): Stars {
  const { progress, fresh } = mergeStars(loadProgress(), file, run);
  save(progress);
  return fresh;
}

export function resetProgress(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to do */
  }
}
