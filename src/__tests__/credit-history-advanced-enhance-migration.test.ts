import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ADVANCED_WRITER_NOT_USED_REFUND_REASON } from '@/lib/prompt-enhancement-service';

const migrationsDirectory = join(process.cwd(), 'supabase', 'migrations');
const read = (suffix: string) => {
  const name = readdirSync(migrationsDirectory).find((file) => file.endsWith(suffix));
  return { name, sql: name ? readFileSync(join(migrationsDirectory, name), 'utf8') : '' };
};
// The function as each migration defines it, from its CREATE to the end of the file.
const functionText = (sql: string) => sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.list_credit_history('));

const original = read('_credit_history.sql');
const advanced = read('_credit_history_advanced_enhance.sql');
const signature = 'public.list_credit_history(uuid[], timestamp with time zone, text, integer)';

const ADDED_SPEND = "        WHEN 'prompt_enhancement_advanced' THEN 'Advanced prompt enhancement'\n";
const NEW_REFUND = `      CASE
        -- The price above Fast's given back because Fast wrote the prompt the creator was given: the
        -- service's reason for that refund (ADVANCED_WRITER_NOT_USED_REFUND_REASON).
        WHEN e.feature = 'prompt_enhancement_advanced'
          AND e.error_message LIKE '${ADVANCED_WRITER_NOT_USED_REFUND_REASON}%' THEN 'Refund: Advanced writer not used'
        ELSE 'Refund: failed ' || CASE e.feature
          WHEN 'prompt_enhancement' THEN 'prompt enhancement'
          WHEN 'prompt_enhancement_advanced' THEN 'Advanced prompt enhancement'
          WHEN 'workflow_blueprint' THEN 'workflow blueprint'
          WHEN 'workflow_assistant' THEN 'assistant reply'
          ELSE 'AI assist'
        END
      END,`;
const OLD_REFUND = `      'Refund: failed ' || CASE e.feature
        WHEN 'prompt_enhancement' THEN 'prompt enhancement'
        WHEN 'workflow_blueprint' THEN 'workflow blueprint'
        WHEN 'workflow_assistant' THEN 'assistant reply'
        ELSE 'AI assist'
      END,`;

// Max review of PR 1133 (2026-12-20): an Advanced press listed its price above Fast's as a second
// "Prompt enhancement", and a press Fast finished as "Refund: failed prompt enhancement".
describe('credit history names an Advanced Enhance\'s price above Fast\'s', () => {
  it('replaces the function after the one it changes, closed to clients as before', () => {
    expect(original.name).toBeDefined();
    expect(advanced.name).toBeDefined();
    expect(advanced.name! > original.name!).toBe(true);
    expect(advanced.sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
    expect(advanced.sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
  });

  // Re-review of PR 1133: every refund of the row read "Advanced writer not used", a failed press's too.
  it('names the spend, and the refund by its reason, in their own words', () => {
    expect(functionText(advanced.sql)).toContain(ADDED_SPEND);
    expect(functionText(advanced.sql)).toContain(NEW_REFUND);
    // A reason LIKE reads literally: no pattern characters in it.
    expect(ADVANCED_WRITER_NOT_USED_REFUND_REASON).toMatch(/^[A-Za-z :]+$/);
  });

  it('changes nothing else in the function', () => {
    const reverted = functionText(advanced.sql).replace(ADDED_SPEND, '').replace(NEW_REFUND, OLD_REFUND);
    expect(reverted).toBe(functionText(original.sql));
  });
});
