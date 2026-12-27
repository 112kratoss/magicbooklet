import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { StudioPicturesRefusedError } from '@/lib/studio-recipe';
import { STUDIO_RECIPES } from '@/lib/studio-recipes';
import {
  ANIME_STUDIO_FAILURE_WORDS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_TEMPLATE_ID,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

const sql = readFileSync('supabase/migrations/20261222163232_studio_run_templates.sql', 'utf8');
const longerIdeas = readFileSync('supabase/migrations/20261226234651_studio_longer_ideas.sql', 'utf8');

/** A regular expression as a check in the file writes it. */
function pattern(column: string): RegExp {
  const written = new RegExp(`${column} ~ '([^']+)'`).exec(sql)?.[1];
  if (!written) throw new Error(`no pattern on ${column}`);
  return new RegExp(written);
}

// What the table does is proved against a real database by
// supabase/tests/database/studio_run_templates.test.sql. These hold the text to what the service
// writes: a value the table refused would strand a run that has been paid for.
describe('studio run templates migration', () => {
  it('makes every run there already is, and every run of the build before it, Anime Studio\'s', () => {
    expect(sql).toContain(`ADD COLUMN IF NOT EXISTS template text NOT NULL DEFAULT '${ANIME_STUDIO_TEMPLATE_ID}'`);
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS given_pictures jsonb');
  });

  it('takes the name of every template the engine makes, and no list of them', () => {
    for (const recipe of STUDIO_RECIPES) expect(recipe.id, recipe.id).toMatch(pattern('template'));
    for (const name of ['', 'In The Hood', 'in--the-hood', '-hood', 'hood-', 'in_the_hood']) expect(name).not.toMatch(pattern('template'));
  });

  it('takes as many pictures as any template may be given', () => {
    const most = Number(/BETWEEN 1 AND (\d+)/.exec(sql)?.[1]);
    for (const recipe of STUDIO_RECIPES) expect(recipe.takes.pictures.max, recipe.id).toBeLessThanOrEqual(most);
  });

  it('takes the longest idea, and none at all only beside pictures', () => {
    expect(longerIdeas).toContain(`CHECK (char_length(idea) <= ${ANIME_STUDIO_IDEA_MAX_CHARS} AND (idea <> '' OR given_pictures IS NOT NULL))`);
  });

  it('takes every reason a run can end by', () => {
    for (const reason of Object.keys(ANIME_STUDIO_FAILURE_WORDS)) expect(sql).toContain(`'${reason}'`);
    const refusals = pattern('failure_reason');
    for (const reason of ['not-a-page', 'x'.repeat(40), 'Not A Page', '', 'x'.repeat(41)]) {
      expect(`input:${new StudioPicturesRefusedError(reason).reason}`, reason).toMatch(refusals);
    }
    expect('input:').not.toMatch(refusals);
  });

  it('can be sent twice, waits briefly for its lock and gives nobody new a way in', () => {
    const added = [...sql.matchAll(/ADD CONSTRAINT (\w+)/g)].map((match) => match[1]);
    expect(added).toHaveLength(4);
    for (const constraint of added) {
      expect(sql.indexOf(`DROP CONSTRAINT IF EXISTS ${constraint}`), constraint).toBeGreaterThan(-1);
      expect(sql.indexOf(`DROP CONSTRAINT IF EXISTS ${constraint}`)).toBeLessThan(sql.indexOf(`ADD CONSTRAINT ${constraint}`));
    }
    expect(longerIdeas.indexOf('DROP CONSTRAINT IF EXISTS anime_studio_runs_idea_check')).toBeGreaterThan(-1);
    expect(longerIdeas.indexOf('DROP CONSTRAINT IF EXISTS anime_studio_runs_idea_check')).toBeLessThan(longerIdeas.indexOf('ADD CONSTRAINT anime_studio_runs_idea_check'));
    for (const file of [sql, longerIdeas]) {
      expect(file).toContain("SET LOCAL lock_timeout = '5s'");
      expect(file).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
    }
  });
});
