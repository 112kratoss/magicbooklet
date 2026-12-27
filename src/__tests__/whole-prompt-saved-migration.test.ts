import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { GENERATION_PROMPT_CEILING } from '../../ugc-mobile/lib/model-catalog/protocol';

const DIRECTORY = 'supabase/migrations';
const DEFINITION = /CREATE (?:OR REPLACE )?FUNCTION public\.start_generation\(/;

/** Every migration that defines the start, oldest first: the last one is the function that runs. */
const definitions = readdirSync(DIRECTORY)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(`${DIRECTORY}/${name}`, 'utf8') }))
  .filter(({ sql }) => DEFINITION.test(sql));

/** The function from its name to the end of its body, as written. */
function definitionOf(sql: string): string {
  const start = sql.search(DEFINITION);
  const open = sql.indexOf('AS $$', start);
  return sql.slice(sql.indexOf('public.start_generation(', start), sql.indexOf('$$;', open + 5));
}

const running = definitions[definitions.length - 1];
const PROMPT_WRITTEN = /nullif\(left\(coalesce\(p_prompt, ''\), (\d+)\), ''\)/g;

describe('the prompt a start saves', () => {
  it('is saved as long as a prompt box takes, so reusing a creation brings back all of it', () => {
    const caps = [...definitionOf(running.sql).matchAll(PROMPT_WRITTEN)].map(([, cap]) => Number(cap));
    // One write, held to the box's own ceiling: raising the ceiling needs a new migration, or the
    // end of a longer prompt is lost again. Postgres counts characters and the boxes UTF-16 units,
    // which are never fewer, so nothing a box takes is over it.
    expect(caps).toEqual([GENERATION_PROMPT_CEILING]);
  });

  it('is all that changed in the start', () => {
    const presets = definitions.find(({ name }) => name === '20261130190651_generation_presets.sql');
    expect(running.name).not.toBe(presets?.name);
    expect(definitionOf(running.sql).replace(PROMPT_WRITTEN, 'PROMPT'))
      .toBe(definitionOf(presets!.sql).replace(PROMPT_WRITTEN, 'PROMPT'));
  });

  it('replaces the function in place and leaves it to the service role', () => {
    const signature = 'public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid)';
    expect(running.sql).toContain('CREATE OR REPLACE FUNCTION public.start_generation(');
    expect(running.sql).not.toMatch(/DROP FUNCTION/);
    expect(running.sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
    expect(running.sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
  });

  it('touches no saved row', () => {
    const outside = running.sql.replace(definitionOf(running.sql), '').replace(/--[^\n]*/g, '');
    expect(outside).not.toMatch(/\b(UPDATE|DELETE|INSERT|ALTER TABLE|LOCK)\b/i);
  });
});
