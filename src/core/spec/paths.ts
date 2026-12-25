import path from 'path';
import fs from 'fs-extra';

export function normalizeRelPath(projectDir: string, absPath: string): string {
  return path.relative(projectDir, absPath).replaceAll('\\', '/');
}

/**
 * Determine whether `candidate` stays inside `canonicalProjectDir` without `..` prefix false positives.
 */
export function isInsideProject(canonicalProjectDir: string, candidate: string): boolean {
  const relative = path.relative(canonicalProjectDir, candidate);
  if (relative === '') return true;
  if (path.isAbsolute(relative)) return false;
  const firstSegment = relative.split(/[\\/]/)[0];
  return firstSegment !== '..';
}

export async function resolveNearestCanonicalPath(targetPath: string): Promise<string> {
  let cursor = path.resolve(targetPath);
  const tailSegments: string[] = [];
  while (true) {
    if (await fs.pathExists(cursor)) {
      const canonical = await fs.realpath(cursor);
      return tailSegments.length > 0 ? path.join(canonical, ...tailSegments) : canonical;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return tailSegments.length > 0 ? path.join(cursor, ...tailSegments) : cursor;
    }
    tailSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
}

export async function assertBoundedPath(canonicalRoot: string, rawPath: string, label: string): Promise<string> {
  const abs = path.resolve(canonicalRoot, rawPath);
  if (!isInsideProject(canonicalRoot, abs)) {
    throw new Error(`Configured ${label} path "${rawPath}" escapes project directory "${canonicalRoot}".`);
  }
  const canonicalTarget = await resolveNearestCanonicalPath(abs);
  if (!isInsideProject(canonicalRoot, canonicalTarget)) {
    throw new Error(`Configured ${label} path "${rawPath}" resolves via symlink outside project directory "${canonicalRoot}".`);
  }
  return (await fs.pathExists(abs)) ? canonicalTarget : abs;
}

/**
 * Detect directed dependency cycles across an artifact adjacency map (`id -> depends_on[]`).
 */
