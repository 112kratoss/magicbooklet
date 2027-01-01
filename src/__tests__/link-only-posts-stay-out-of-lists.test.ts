import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A link-only post ("Anyone with the link", owner 2026-12-02) opens for whoever
 * holds its link and is listed nowhere: no feed, search, profile, shelf or
 * sitemap. Every list of posts asks for `visibility = 'public'`; the reads that
 * also accept `unlisted` are the few that answer one post someone already named.
 *
 * This pins which files hold such a read, and that each one names its post, so a
 * new list cannot take `unlisted` in by copying a filter. The behaviour of each
 * read is its own suite's.
 */

const SRC = path.join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === '__tests__' || name === 'node_modules') return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

/** A query filter that takes unlisted posts in beside public ones. */
const ACCEPTS_UNLISTED = /\.in\(\s*'visibility'\s*,\s*\[[^\]]*'unlisted'[^\]]*\]\s*\)/g;

/** The query chain a filter sits in: from its `.from('posts')` to the filter. */
function chainBefore(source: string, index: number) {
  return source.slice(source.lastIndexOf(".from('posts')", index), index);
}

describe('link-only posts stay out of every list', () => {
  const files = sourceFiles(SRC);
  const readsByFile = new Map<string, string[]>();
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const chains = [...source.matchAll(ACCEPTS_UNLISTED)].map((match) => chainBefore(source, match.index));
    if (chains.length > 0) readsByFile.set(path.relative(SRC, file), chains);
  }

  it('only the reads of a post someone named accept an unlisted post', () => {
    expect([...readsByFile.keys()].sort()).toEqual([
      // The remixes of a post: the post whose remixes they are, by its id.
      'lib/post-remixes-service.ts',
      // The recipe of one post, for someone whose request named that post (decision D5):
      // `readPostOnShowByLink`, which `link-only-recipe-reach-guard.test.ts` holds
      // to the detail read alone.
      'lib/post-resource-bundles-server.ts',
      // The post page: its detail and the id a share link resolves to.
      'lib/public-posts.ts',
      // The app's read of one post, by id.
      'lib/showcase-feed.ts',
    ]);
  });

  // By the post's own id, never its creation's: the link is what lets someone in,
  // and a creation's id can be learned elsewhere.
  it('each of them names the post it reads, by the post’s own id', () => {
    for (const [file, chains] of readsByFile) {
      for (const chain of chains) {
        expect(chain, `${file}: an unlisted read must name its post`).toMatch(/\.eq\('id',/);
        expect(chain, `${file}: an unlisted read by a creation's id`).not.toContain("'generation_id'");
      }
    }
  });

  // The Saved list is a list (PR 1020's max review, 2026-12-03). It took unlisted posts in, by the
  // post's id or, for an old save of a creation, by the creation's: a post that went link-only
  // stayed in the lists of everyone who had saved it, and an old creation save handed out the post
  // id of a link-only post made later, the one thing every other read refuses a creation id. Save
  // is not offered on a link-only post, so Saved reads public posts alone.
  it('the Saved list reads public posts alone', () => {
    const source = readFileSync(path.join(SRC, 'lib/showcase-saved-media-service.ts'), 'utf8');
    const read = source.slice(source.indexOf(".from('posts')"));

    expect(read.slice(0, read.indexOf('if (postError)'))).toContain(".eq('visibility', 'public')");
    expect(source).not.toContain("'unlisted'");
  });

  // The first case sees one spelling of a filter that takes unlisted posts in. This one reads
  // every filter on `visibility` (PR 1020's review): one that names `public` or `private` alone
  // cannot let a link-only post in, the lists above are held by the cases above, and any other
  // (a value from a variable, "not public", an `or`) must be named here with who it answers.
  it('no other filter on visibility can let a link-only post into a list', () => {
    const VISIBILITY_FILTER = /\.(eq|neq|in|not|filter|is|gt|gte|lt|lte|like|ilike|contains|overlaps)\(\s*['"`]visibility['"`]\s*,\s*([^\n]{0,120})|\.or\(\s*[^\n]*visibility[^\n]*/g;
    const CLOSED = /^(?:'public'|'private')\s*\)/;
    const open = new Map<string, string[]>();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(VISIBILITY_FILTER)) {
        const [whole, operator, value = ''] = match;
        if (operator === 'eq' && CLOSED.test(value)) continue;
        if (operator === 'in' && /^\[\s*'public'\s*,\s*'unlisted'\s*\]\s*\)/.test(value)) continue;
        const name = path.relative(SRC, file);
        // The filter as written, to its closing bracket: `neq('visibility', 'public')`.
        open.set(name, [...(open.get(name) ?? []), whole.trim().replace(/^\./, '').replace(/\)[^)]*$/, ')')]);
      }
    }
    expect(Object.fromEntries(open)).toEqual({
      // The operator console's state filter on its own list of posts, behind the admin gate.
      'lib/admin-posts-service.ts': [
        "eq('visibility', options.state).is('archived_at', null)",
      ],
      // A creator's own posts, filtered by the visibility they picked: always `.eq('user_id', …)` too.
      'lib/owner-posts.ts': [
        "eq('visibility', visibility)",
        "eq('visibility', visibility)",
        "eq('visibility', visibility)",
      ],
      // One post's reference, read by one id (`maybeSingle`), never a list: `public` by the
      // post's or its creation's id, `unlisted` by the post's own id alone (the case below).
      'lib/posts-server.ts': [
        "eq('visibility', visibility)",
        "eq('visibility', visibility)",
      ],
    });
  });

  it('a link-only post’s reference is read by the post’s own id, never its creation’s', () => {
    const source = readFileSync(path.join(SRC, 'lib/posts-server.ts'), 'utf8');
    const unlistedReads = [...source.matchAll(/findPostReferenceByColumn\(([^)]*)'unlisted'\)/g)].map((match) => match[1]);
    expect(unlistedReads).toEqual(["adminSupabase, 'id', id, "]);
  });

  it('a post lists only the public remixes of it', () => {
    const source = readFileSync(path.join(SRC, 'lib/post-remixes-service.ts'), 'utf8');
    const list = source.slice(source.indexOf(".eq('remix_parent_post_id', id)"));
    expect(list.slice(0, list.indexOf('.order('))).toContain(".eq('visibility', 'public')");
  });

  it('a creation shared by link is not made public, so no list of public creations shows it', () => {
    const publish = readFileSync(path.join(SRC, 'lib/showcase-publish-service.ts'), 'utf8');
    expect(publish).toContain("const effectiveIsPublic = effectiveVisibility === 'public';");
    // Embedded for no feed or search, and announced to nobody as a posted remix.
    expect(publish).toContain("if (effectiveVisibility === 'public' && postId) {");
  });
});
