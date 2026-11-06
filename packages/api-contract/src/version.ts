const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-.*)?$/;

function parts(version: string): [number, number, number] {
  const m = VERSION.exec(version);
  if (!m) throw new RangeError(`Not a major.minor.patch version: ${version}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * Orders two `major.minor.patch` versions numerically (0.10.0 is newer than 0.9.0). Anything after a `-` is ignored,
 * so a pre-release equals its release. Negative when a < b, 0 when equal, positive when a > b. Throws `RangeError`
 * for a malformed version.
 */
export function compareVersions(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = x[i]! - y[i]!;
    if (d !== 0) return d;
  }
  return 0;
}
