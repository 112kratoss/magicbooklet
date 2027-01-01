import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  SEARCH_SUGGEST_MAX_COMPLETIONS,
  SEARCH_SUGGEST_MAX_CREATORS,
  SEARCH_SUGGEST_MAX_ENTITIES,
} from '@/lib/search-suggest';

// What the migration does to real rows is held by
// supabase/tests/database/search_suggestions.test.sql: who and what is never
// offered, the orders, the odd input. This file holds the parts a later
// CREATE OR REPLACE could quietly undo: a completion needs two creators, the
// dictionary's words still come only from the documents the public can read,
// a creator is never a guest, a suspended account or either side of a block,
// the functions stay the service role's, and the route calls the one function
// by the names of its parameters.

const migrationsDirectory = join(process.cwd(), 'supabase/migrations');
const migrationNames = readdirSync(migrationsDirectory).filter((name) => name.endsWith('.sql')).sort();
const MIGRATION = '20261112144018_search_suggestions_typeahead.sql';
const withoutComments = (sql: string) => sql.replace(/--.*$/gm, '');
const migration = readFileSync(join(migrationsDirectory, MIGRATION), 'utf8');
const statements = withoutComments(migration);
const serviceSource = readFileSync(join(process.cwd(), 'src/lib/search-suggest-service.ts'), 'utf8');
// The file that fills the place this one left for models and tools.
const ENTITIES_MIGRATION = '20261112192423_search_suggestions_entities.sql';
const entitiesMigration = readFileSync(join(migrationsDirectory, ENTITIES_MIGRATION), 'utf8');
const entitiesStatements = withoutComments(entitiesMigration);

const COMPLETIONS_SIGNATURE = 'public.search_suggest_completions(text, integer)';
const CREATORS_SIGNATURE = 'public.search_suggest_creators(text, uuid, boolean, integer)';
const SUGGESTIONS_SIGNATURE = 'public.search_suggestions(text, uuid, boolean, integer, integer)';

/** The newest migration that defines `public.<name>`, and that definition, comments left out. */
function newestDefinition(name: string): { file: string; definition: string } {
  const pattern = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${name}\\s*\\(`, 'i');
  const definers = migrationNames.filter((file) => pattern.test(withoutComments(readFileSync(join(migrationsDirectory, file), 'utf8'))));
  expect(definers.length, `${name} must be defined`).toBeGreaterThan(0);
  const file = definers[definers.length - 1];
  const sql = withoutComments(readFileSync(join(migrationsDirectory, file), 'utf8'));
  const fromDefinition = sql.slice(sql.search(pattern));
  const closing = fromDefinition.search(/\n\$(?:function)?\$;/);
  expect(closing, `the newest definition of ${name} must close`).toBeGreaterThan(0);
  return { file, definition: fromDefinition.slice(0, closing) };
}

// The file that re-creates the completions, the creators and the one call for
// phrases, any word of a name and pictures; what it must still hold is in
// search-content-suggestions-migration.test.ts.
const CONTENT_MIGRATION = '20261115105944_search_content_suggestions.sql';

/** A function as one migration defines it, comments left out. */
function definitionIn(sql: string, name: string): string {
  const pattern = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${name}\\s*\\(`, 'i');
  const start = sql.search(pattern);
  expect(start, `${name} must be defined here`).toBeGreaterThanOrEqual(0);
  const fromDefinition = sql.slice(start);
  const closing = fromDefinition.search(/\n\$(?:function)?\$;/);
  expect(closing, `the definition of ${name} must close`).toBeGreaterThan(0);
  return fromDefinition.slice(0, closing);
}

/** The tables and views a definition names, schema included. */
function relationsOf(definition: string): string[] {
  return Array.from(new Set(
    Array.from(definition.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+((?:public|auth)\.\w+)(?!\()/g), (match) => match[1]),
  )).sort();
}

describe('search suggestions migration', () => {
  it('runs after the ranking migration, whose creator score it calls, as one transaction that gives up on a busy table', () => {
    expect(migrationNames.indexOf(MIGRATION)).toBeGreaterThan(
      migrationNames.indexOf('20261112103547_search_ranking_tiers_decay_latest.sql'),
    );
    expect(migrationNames.indexOf('20261112103547_search_ranking_tiers_decay_latest.sql')).toBeGreaterThanOrEqual(0);
    expect(statements.trim()).toMatch(/^BEGIN;\s+SET LOCAL lock_timeout = '5s';/);
    expect(statements.match(/\bBEGIN;/g)).toHaveLength(1);
    expect(statements.match(/\bCOMMIT;/g)).toHaveLength(1);
    // The dictionary is rebuilt last, so the new counts are filled at release.
    expect(statements.trim()).toMatch(/SELECT \* FROM public\.rebuild_search_terms\(\);\s+COMMIT;$/);
  });

  it('takes the rebuild’s lock, then the creators’ documents, then the dictionary, and nothing a save holds', () => {
    const advisory = statements.indexOf("SELECT pg_advisory_xact_lock(hashtext('public.rebuild_search_terms'));");
    const creators = statements.indexOf('LOCK TABLE public.creator_search_documents IN SHARE MODE;');
    const dictionary = statements.indexOf('LOCK TABLE public.search_terms IN ACCESS EXCLUSIVE MODE;');
    const firstChange = statements.search(/\b(?:ALTER TABLE|CREATE (?:OR REPLACE )?FUNCTION|CREATE INDEX)\b/);
    // The advisory lock first: the rebuild at the end of the file then cannot
    // find it held by a job waiting on the table, and skip itself.
    expect(advisory).toBeGreaterThan(0);
    expect(creators).toBeGreaterThan(advisory);
    // The dictionary last, as 20261111231942 takes it.
    expect(dictionary).toBeGreaterThan(creators);
    expect(firstChange).toBeGreaterThan(dictionary);
    expect(statements.match(/\bLOCK TABLE\b/g)).toHaveLength(2);
    // Nothing here stops a read of posts or drops what a search is using.
    expect(statements).not.toMatch(/\bDROP\s+(?:TRIGGER|FUNCTION|INDEX|TABLE|COLUMN)\b/i);
    expect(statements).not.toMatch(/CREATE (?:OR REPLACE )?TRIGGER/);
  });

  it('leaves search itself alone', () => {
    for (const notThisFiles of [
      'search_public_posts', 'search_public_creators', 'search_post_score', 'search_creator_score',
      'search_corrected_query', 'refresh_post_search_documents', 'refresh_creator_search_documents',
    ]) {
      expect(statements, notThisFiles).not.toMatch(new RegExp(`FUNCTION public\\.${notThisFiles}\\(`));
    }
    // The job and both forms of search_corrected_query read these as before.
    expect(statements).not.toMatch(/DROP COLUMN|ALTER COLUMN|RENAME/i);
    expect(newestDefinition('search_corrected_query').file).toBe('20261111231942_recipe_search_recall_and_relevance.sql');
  });

  it('gives each word its counts, and no index that would end an in-place update of one', () => {
    expect(statements).toMatch(
      /ALTER TABLE public\.search_terms\s+ADD COLUMN post_count integer NOT NULL DEFAULT 0,\s+ADD COLUMN creator_count integer NOT NULL DEFAULT 0,\s+ADD CONSTRAINT search_terms_counts_hold CHECK \(\s+post_count >= 0 AND creator_count >= 0 AND creator_count <= post_count\s+\);/,
    );
    const indexes = Array.from(statements.matchAll(/CREATE INDEX[\s\S]*?;/g), (match) => match[0].replace(/\s+/g, ' '));
    expect(indexes).toEqual([
      'CREATE INDEX search_terms_term_prefix_idx ON public.search_terms (term text_pattern_ops);',
      'CREATE INDEX creator_search_documents_username_prefix_idx ON public.creator_search_documents (username_normalized text_pattern_ops);',
      'CREATE INDEX creator_search_documents_display_name_prefix_idx ON public.creator_search_documents (display_name_normalized text_pattern_ops);',
    ]);
    // An index naming a count, in a column, an INCLUDE or a WHERE, would make
    // every hourly rebuild write the trigram index again for each moved word.
    expect(indexes.join(' ')).not.toMatch(/post_count|creator_count|WHERE|INCLUDE|CONCURRENTLY/);
  });

  it('counts a word only where a public document shows it, and reads names only to leave a post out', () => {
    const { file, definition } = newestDefinition('rebuild_search_terms');
    expect(file).toBe(MIGRATION);
    expect(definition).toContain('SECURITY DEFINER');
    expect(definition).toContain("SET search_path = ''");
    expect(definition).toContain("IF NOT pg_try_advisory_xact_lock(hashtext('public.rebuild_search_terms')) THEN");
    // Every counted word is a lexeme of a document's own text: the documents
    // stay the one place that says what the public can read.
    expect(definition).toContain("CROSS JOIN LATERAL unnest(to_tsvector('pg_catalog.simple', documents.search_text)) AS words");
    expect(definition).toContain('WHERE posts.is_nsfw = false');
    // Never from a post's own columns or a recipe's, which hold what a
    // document leaves out (a paid recipe's caption, a prompt, the items).
    expect(definition).not.toMatch(/posts\.(?:title|body|prompt)\b/);
    expect(definition).not.toMatch(/post_resource_bundles|resource_items|resource_sections|prompt_text|notes_markdown/);
    // The names are the document's own: a template result's model is the name
    // public reads give it, never its real one. A count that followed the
    // hidden model would say, by a word being offered or not, whether that
    // model's name holds the word.
    expect(definition).toMatch(
      /SELECT CASE\s+WHEN generations\.template_run_id IS NOT NULL OR generations\.template_run_step_id IS NOT NULL\s+THEN 'template-workflow'\s+ELSE generations\.model\s+END/,
    );
    expect(definition.match(/generations\.model\b/g)).toHaveLength(1);
    const document = newestDefinition('refresh_post_search_documents').definition;
    expect(document).toMatch(
      /WHEN generations\.template_run_id IS NOT NULL OR generations\.template_run_step_id IS NOT NULL\s+THEN 'template-workflow'\s+ELSE lower\(btrim\(generations\.model\)\)/,
    );
    // The names take a post out of a count and can do nothing else.
    expect(definition).toContain('NOT (words.lexeme = ANY (names.words)) AS written');
    expect(definition.match(/names\.words/g)).toHaveLength(1);
    expect(definition).toContain('count(*) FILTER (WHERE post_lexemes.written) AS written_posts');
    expect(definition).toMatch(
      /sum\(creator_words\.written_posts\)::integer AS post_count,\s+\(count\(\*\) FILTER \(WHERE creator_words\.written_posts > 0\)\)::integer AS creator_count\s+FROM creator_words\s+GROUP BY creator_words\.term/,
    );
    expect(definition).toContain('GROUP BY post_lexemes.term, post_lexemes.creator_user_id');
    // The letters-only test once per word, behind a fence the planner cannot move it through.
    expect(definition).toContain('counted AS MATERIALIZED (');
    expect(definition.match(/~ '\^\[\[:alpha:\]\]\{4,40\}\$'/g)).toHaveLength(2);
    // The counts are written with the flags, and only when something moved.
    expect(definition).toMatch(
      /INSERT INTO public\.search_terms AS terms \(term, in_posts, in_recipes, post_count, creator_count\)\s+SELECT shown\.term, shown\.in_posts, shown\.in_recipes, shown\.post_count, shown\.creator_count/,
    );
    expect(definition).toMatch(/post_count = excluded\.post_count, creator_count = excluded\.creator_count\s+WHERE \(terms\.in_posts, terms\.in_recipes, terms\.post_count, terms\.creator_count\)\s+IS DISTINCT FROM/);
    // Its shape, as the search-dictionary job reads it.
    expect(definition).toMatch(/^CREATE OR REPLACE FUNCTION public\.rebuild_search_terms\(\)\s+RETURNS TABLE\(added integer, removed integer\)/);
    expect(definition).toContain('RETURN QUERY SELECT v_added, v_removed;');
    expect(statements).toContain('REVOKE ALL ON FUNCTION public.rebuild_search_terms() FROM PUBLIC, anon, authenticated;');
    expect(statements).toContain('GRANT EXECUTE ON FUNCTION public.rebuild_search_terms() TO service_role;');
  });

  it('offers a completion only for a word, or a phrase, that two creators write', () => {
    // As this file made it. 20261115105944 re-creates it with phrases from
    // search_phrases and a viewer; its test holds the rules below to that one.
    expect(newestDefinition('search_suggest_completions').file).toBe(CONTENT_MIGRATION);
    const definition = definitionIn(statements, 'search_suggest_completions');
    expect(definition).toContain('c_min_creators CONSTANT integer := 2;');
    // Both readings of the dictionary, the one word and a phrase's word.
    expect(definition.match(/AND terms\.in_posts\s+AND terms\.creator_count >= c_min_creators/g)).toHaveLength(2);
    expect(definition.match(/\bcreator_count\b/g)).toHaveLength(3);
    // A phrase's word comes from the unlabelled posts that hold the earlier
    // words as typed (the simple reading, no stems: that is what makes each
    // phrase one search finds) and counts only when two creators' posts hold it.
    expect(definition).toMatch(/WHERE posts\.is_nsfw = false\s+AND documents\.search_vector @@ public\.search_query_tsquery\(v_head \|\| ' ' \|\| v_last, false\)\s+LIMIT c_phrase_posts_read/);
    expect(definition).toContain('count(DISTINCT matched.creator_user_id) AS creators');
    expect(definition).toMatch(/WHERE found\.creators >= c_min_creators\s+AND terms\.in_posts\s+AND terms\.creator_count >= c_min_creators/);
    expect(definition).toContain('JOIN public.search_terms AS terms ON terms.term = found.term');
    // A ceiling on what one call reads.
    expect(definition).toMatch(/c_phrase_posts_read CONSTANT integer := \d+;/);
    // A withdrawn word: not alone, not as a phrase's word, and no phrase for a query that holds it.
    expect(definition.match(/SELECT 1 FROM public\.search_suggestion_denylist AS denied WHERE denied\.term = (?:terms|found)\.term/g)).toHaveLength(2);
    expect(definition).toMatch(
      /IF EXISTS \(\s+SELECT 1\s+FROM public\.search_suggestion_denylist AS denied\s+WHERE denied\.term = ANY \(tsvector_to_array\(\s+to_tsvector\('pg_catalog\.simple', v_head\)\s+\|\| to_tsvector\('pg_catalog\.simple', public\.search_split_terms\(v_head\)\)\s+\)\)\s+\) THEN\s+RETURN;/,
    );
    expect(definition).toContain('v_limit integer := least(greatest(coalesce(p_limit, 6), 0), 10);');
    // Only letters reach a LIKE, so nothing typed is a wildcard.
    const lettersOnly = definition.indexOf("IF v_last IS NULL OR v_last !~ '^[[:alpha:]]{2,39}$' THEN");
    expect(lettersOnly).toBeGreaterThan(0);
    expect(definition.indexOf('LIKE v_last')).toBeGreaterThan(lettersOnly);
    // It reads the dictionary and the public documents, and nothing else.
    expect(relationsOf(definition)).toEqual([
      'public.post_search_documents', 'public.posts', 'public.search_suggestion_denylist', 'public.search_terms',
    ]);
    // With the caller's rights: the service role's own grants are enough.
    expect(definition).not.toContain('SECURITY DEFINER');
    expect(definition).toContain("SET search_path = ''");
    expect(definition).toMatch(/\bSTABLE\b/);
  });

  it('offers creators by prefix, in search’s order, and never a guest, a suspended account or a blocked pair', () => {
    // As this file made it. 20261115105944 re-creates it to match any word of
    // a display name too; its test holds the rules below to that one.
    expect(newestDefinition('search_suggest_creators').file).toBe(CONTENT_MIGRATION);
    const definition = definitionIn(statements, 'search_suggest_creators');
    expect(definition).toMatch(/RETURNS TABLE\(\s+creator_user_id uuid,\s+username text,\s+display_name text,\s+avatar_url text,\s+is_following boolean\s+\)/);
    // A %, an _ or a \ typed matches itself.
    expect(definition).toContain(String.raw`v_like := replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';`);
    expect(definition).toMatch(/WHERE \(\s+documents\.username_normalized LIKE v_like\s+OR \(NOT v_handles_only AND documents\.display_name_normalized LIKE v_like\)\s+\)/);
    // No other way in: not a word inside a name, not a near miss, not the bio.
    expect(definition).not.toMatch(/OPERATOR\(extensions\.<?%\)|search_vector @@|ILIKE/);
    // Search's own score, so the two agree on who comes first.
    expect(definition).toContain('public.search_creator_score(');
    expect(definition).toContain('ORDER BY scored.search_score DESC, scored.creator_user_id ASC');
    expect(definition).toMatch(/c_candidates CONSTANT integer := \d+;/);
    // Two cuts: the strongest matches, and the matches the viewer follows, so
    // a follow is never lost to the first.
    expect(definition.match(/LIMIT c_candidates/g)).toHaveLength(2);
    expect(definition).toMatch(/LIMIT c_candidates\s+\)\s+UNION\s+\(\s+SELECT eligible\.creator_user_id, eligible\.is_following\s+FROM eligible\s+WHERE eligible\.is_following/);
    expect(definition).toContain('v_limit integer := least(greatest(coalesce(p_limit, 5), 0), 10);');
    // A creator is an account in good standing.
    expect(definition).toContain('JOIN auth.users AS users ON users.id = documents.creator_user_id');
    expect(definition).toContain('users.is_anonymous IS NOT TRUE');
    expect(definition).toContain('AND (users.banned_until IS NULL OR users.banned_until <= now())');
    expect(definition).toContain("AND profiles.identity_state = 'active'");
    // Neither side of a block, before the limit.
    expect(definition).toMatch(/AND NOT EXISTS \(\s+SELECT 1\s+FROM public\.user_blocks AS blocks\s+WHERE blocks\.blocker_user_id = p_viewer_user_id\s+AND blocks\.blocked_user_id = documents\.creator_user_id\s+\)/);
    expect(definition).toMatch(/AND NOT EXISTS \(\s+SELECT 1\s+FROM public\.user_blocks AS blocks\s+WHERE blocks\.blocker_user_id = documents\.creator_user_id\s+AND blocks\.blocked_user_id = p_viewer_user_id\s+\)/);
    // Everyone who may not be offered is left out before either cut, so the
    // cut is never spent on them.
    const firstCut = definition.indexOf('LIMIT c_candidates');
    for (const exclusion of ['users.is_anonymous IS NOT TRUE', 'users.banned_until', "profiles.identity_state = 'active'"]) {
      expect(definition.indexOf(exclusion), exclusion).toBeGreaterThan(0);
      expect(definition.indexOf(exclusion), exclusion).toBeLessThan(firstCut);
    }
    expect(definition.lastIndexOf('public.user_blocks')).toBeLessThan(firstCut);
    // It reads auth.users, which the service role may not: definer rights, on an empty search path.
    expect(definition).toContain('SECURITY DEFINER');
    expect(definition).toContain("SET search_path = ''");
    expect(relationsOf(definition)).toEqual([
      'auth.users', 'public.creator_search_documents', 'public.follows', 'public.profiles', 'public.user_blocks',
    ]);
  });

  it('keeps the withdrawn words in a table that is the service role’s alone', () => {
    expect(statements).toMatch(
      /CREATE TABLE public\.search_suggestion_denylist \(\s+term text PRIMARY KEY CHECK \(term ~ '\^\[\^\[:space:\]\]\{1,40\}\$' AND term = lower\(term\)\),\s+note text NOT NULL DEFAULT '' CHECK \(char_length\(note\) <= 500\),\s+created_at timestamptz NOT NULL DEFAULT now\(\)\s+\);/,
    );
    expect(statements).toContain('ALTER TABLE public.search_suggestion_denylist ENABLE ROW LEVEL SECURITY;');
    expect(statements).toContain('REVOKE ALL ON TABLE public.search_suggestion_denylist FROM PUBLIC, anon, authenticated, service_role;');
    expect(statements).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.search_suggestion_denylist TO service_role;');
    // No policy: the Data API roles see and write nothing.
    expect(statements).not.toMatch(/CREATE POLICY/i);
    // Completions read it, and the entities of search_suggestions since 20261112192423:
    // search, spelling and creator suggestions do not.
    for (const reader of ['search_suggest_creators', 'rebuild_search_terms', 'search_public_entities', 'search_public_posts']) {
      expect(newestDefinition(reader).definition, reader).not.toContain('search_suggestion_denylist');
    }
  });

  it('answers the route in one call, with a marked place for model and tool suggestions', () => {
    // This file's own definition: the newest is the entities migration's, held below.
    const start = statements.indexOf('CREATE FUNCTION public.search_suggestions(');
    const definition = statements.slice(start, statements.indexOf('\n$function$;', start));
    expect(start).toBeGreaterThan(0);
    expect(definition).toMatch(/RETURNS jsonb\s+LANGUAGE sql\s+STABLE\s+SET search_path = ''/);
    expect(definition).not.toContain('SECURITY DEFINER');
    expect(definition).toContain("'creators', coalesce((");
    expect(definition).toContain("'completions', coalesce((");
    for (const key of ['id', 'username', 'display_name', 'avatar_url', 'is_following']) {
      expect(definition, key).toContain(`'${key}', creators.`);
    }
    expect(definition).toContain("jsonb_build_object('text', completions.completion)");
    // A query typed as a handle is offered no words.
    expect(definition).toContain('WHERE NOT coalesce(p_handles_only, false)');
    // The seam: named in this file's SQL, and filled by the entities migration.
    expect(migration).toContain("-- SEAM (model and tool suggestions): 'entities', a third key, joins here.");
    expect(definition).not.toContain("'entities'");
  });

  it('keeps every function off the client roles', () => {
    for (const signature of [COMPLETIONS_SIGNATURE, CREATORS_SIGNATURE, SUGGESTIONS_SIGNATURE]) {
      expect(statements).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
      expect(statements).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
    }
    expect(statements).not.toMatch(/GRANT[^;]*\bTO\b[^;]*\b(?:anon|authenticated|PUBLIC)\b/i);
  });

  it('is called by the service under its parameters’ names, with the caps it defaults to', () => {
    const header = /CREATE FUNCTION public\.search_suggestions\(([\s\S]*?)\)\s+RETURNS jsonb/.exec(statements);
    expect(header).not.toBeNull();
    const parameters = header![1].split(',').map((parameter) => parameter.trim().split(/\s+/)[0]);
    expect(parameters).toEqual(['p_query', 'p_viewer_user_id', 'p_handles_only', 'p_creator_limit', 'p_completion_limit']);
    // PostgREST finds a function by its arguments' names: each one the service sends must be one of these.
    // The five of this file first, as it named them; the sixth is 20261115105944's (p_catalog).
    const sent = Array.from(serviceSource.matchAll(/^\s+(p_\w+):/gm), (match) => match[1]);
    expect(sent.slice(0, parameters.length)).toEqual(parameters);
    expect(sent.slice(parameters.length)).toEqual(['p_catalog']);
    expect(serviceSource).toContain(".rpc('search_suggestions', {");
    expect(header![1]).toContain(`p_creator_limit integer DEFAULT ${SEARCH_SUGGEST_MAX_CREATORS}`);
    expect(header![1]).toContain(`p_completion_limit integer DEFAULT ${SEARCH_SUGGEST_MAX_COMPLETIONS}`);
  });
});

describe('search suggestions entities migration', () => {
  it('runs after the typeahead and entities migrations, as one transaction that changes no table', () => {
    for (const earlier of [MIGRATION, '20261112174210_search_entities_filters_corrected_reading.sql']) {
      expect(migrationNames.indexOf(earlier), earlier).toBeGreaterThanOrEqual(0);
      expect(migrationNames.indexOf(ENTITIES_MIGRATION)).toBeGreaterThan(migrationNames.indexOf(earlier));
    }
    expect(entitiesStatements.trim()).toMatch(/^BEGIN;\s+SET LOCAL lock_timeout = '5s';/);
    expect(entitiesStatements.trim()).toMatch(/COMMIT;$/);
    expect(entitiesStatements).not.toMatch(/\b(?:CREATE|ALTER|DROP) (?:TABLE|INDEX|TRIGGER)\b|\bLOCK TABLE\b/i);
    expect(entitiesStatements).not.toMatch(/\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\./i);
  });

  it('re-creates search_suggestions under the parameters the live route calls it by', () => {
    // As this file made it; 20261115105944 re-creates it again, under the same parameters.
    expect(newestDefinition('search_suggestions').file).toBe(CONTENT_MIGRATION);
    const definition = definitionIn(entitiesStatements, 'search_suggestions');
    // CREATE OR REPLACE: the same five parameters, or Postgres refuses it. No second function of the name.
    expect(entitiesStatements).not.toMatch(/DROP FUNCTION/i);
    const header = /CREATE OR REPLACE FUNCTION public\.search_suggestions\(([\s\S]*?)\)\s+RETURNS jsonb/.exec(entitiesStatements);
    expect(header).not.toBeNull();
    const earlier = /CREATE FUNCTION public\.search_suggestions\(([\s\S]*?)\)\s+RETURNS jsonb/.exec(statements);
    expect(header![1].replace(/\s+/g, ' ')).toBe(earlier![1].replace(/\s+/g, ' '));
    expect(definition).toMatch(/RETURNS jsonb\s+LANGUAGE sql\s+STABLE\s+SET search_path = ''/);
    expect(definition).not.toContain('SECURITY DEFINER');
    expect(entitiesStatements).toContain(`REVOKE ALL ON FUNCTION ${SUGGESTIONS_SIGNATURE} FROM PUBLIC, anon, authenticated;`);
    expect(entitiesStatements).toContain(`GRANT EXECUTE ON FUNCTION ${SUGGESTIONS_SIGNATURE} TO service_role;`);
    expect(entitiesStatements).not.toMatch(/GRANT[^;]*\bTO\b[^;]*\b(?:anon|authenticated|PUBLIC)\b/i);
  });

  it('keeps the two lists the live route reads exactly as they were', () => {
    const definition = definitionIn(entitiesStatements, 'search_suggestions');
    const start = statements.indexOf('CREATE FUNCTION public.search_suggestions(');
    const earlier = statements.slice(start, statements.indexOf('\n$function$;', start));
    const squash = (sql: string) => sql.replace(/\s+/g, ' ');
    const list = (sql: string, key: string) => {
      const from = sql.indexOf(`'${key}', coalesce((`);
      expect(from, key).toBeGreaterThan(0);
      return squash(sql.slice(from, sql.indexOf("'[]'::jsonb)", from)));
    };
    expect(list(definition, 'creators')).toBe(list(earlier, 'creators'));
    expect(list(definition, 'completions')).toBe(list(earlier, 'completions'));
    // The helpers are not re-created by the entities file: the dictionary's
    // rebuild is the typeahead file's still, the other two 20261115105944's.
    for (const helper of ['search_suggest_creators', 'search_suggest_completions', 'rebuild_search_terms']) {
      expect(entitiesStatements, helper).not.toMatch(new RegExp(`FUNCTION public\\.${helper}\\(`));
    }
    expect(newestDefinition('rebuild_search_terms').file).toBe(MIGRATION);
  });

  it('takes entities from search itself, and only takes away from its answer', () => {
    // As this file made it. 20261115105944 re-creates the function to add the
    // product's own catalog models; its test holds what is kept of this.
    const definition = definitionIn(entitiesStatements, 'search_suggestions');
    // The one source: the call /api/search makes, for this query and viewer, with no filter of its own.
    expect(definition).toContain('FROM public.search_public_entities(p_query, p_viewer_user_id, 10, NULL)');
    expect(definition.match(/search_public_entities/g)).toHaveLength(1);
    expect(newestDefinition('search_public_entities').file).toBe('20261112174210_search_entities_filters_corrected_reading.sql');
    // Every row offered is one of that call's rows: the subquery reads `found` and nothing joins a row in.
    expect(definition).toMatch(/SELECT found\.kind, found\.key, found\.label, found\.post_count, found\.post_count_capped, found\.position\s+FROM public\.search_public_entities/);
    for (const key of ['kind', 'key', 'label', 'post_count', 'post_count_capped']) {
      expect(definition, key).toContain(`'${key}', offered.${key}`);
    }
    // Not for a query typed as a handle; at most the cap, in search's order.
    expect(definition).toMatch(/WITH ORDINALITY AS found\(kind, key, label, post_count, post_count_capped, position\)\s+WHERE NOT coalesce\(p_handles_only, false\)/);
    // Three then; four since 20261115105944, whose own test holds the cap now.
    expect(definition).toContain('ORDER BY found.position\n        LIMIT 3');
    // Two creators, of unlabelled posts, within a bounded read.
    expect(definition).toMatch(/WHERE makers\.creator_user_id <> \(/);
    expect(definition.match(/AND posts\.is_nsfw = false/g)).toHaveLength(2);
    expect(definition).toMatch(/AND posts\.is_nsfw = false\s+LIMIT 500/);
    // No withdrawn word in the name or the key.
    expect(definition).toMatch(/AND NOT EXISTS \(\s+SELECT 1\s+FROM public\.search_suggestion_denylist AS denied\s+WHERE denied\.term = ANY \(tsvector_to_array\(to_tsvector\(\s+'pg_catalog\.simple',\s+coalesce\(public\.search_term_variants\(found\.label\), ''\) \|\| ' ' \|\| coalesce\(public\.search_term_variants\(found\.key\), ''\)/);
  });

  it('holds the entity lookup to nested loops, and nothing after re-creates it without them', () => {
    for (const setting of ['enable_hashjoin', 'enable_mergejoin']) {
      expect(entitiesStatements).toContain(
        `ALTER FUNCTION public.search_public_entities(text, uuid, integer, text) SET ${setting} = off;`,
      );
    }
    // CREATE OR REPLACE resets a function's settings: a later file that re-creates it must set them again.
    const later = migrationNames
      .filter((file) => file > ENTITIES_MIGRATION)
      .filter((file) => {
        const sql = withoutComments(readFileSync(join(migrationsDirectory, file), 'utf8'));
        return /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.search_public_entities\s*\(/i.test(sql)
          && !/enable_hashjoin\s*(?:=|TO)\s*off/i.test(sql);
      });
    expect(later).toEqual([]);
  });

  it('is read by the service list for list, with the cap the SQL holds', () => {
    expect(serviceSource).toContain('entityRows.slice(0, SEARCH_SUGGEST_MAX_ENTITIES).map((row) => entityFromRow(client, row))');
    for (const column of ['kind', 'key', 'label', 'post_count', 'post_count_capped']) {
      expect(serviceSource, column).toContain(`row.${column}`);
    }
    // The service sends the five arguments it sent, and since 20261115105944 a sixth.
    expect(Array.from(serviceSource.matchAll(/^\s+(p_\w+):/gm), (match) => match[1]))
      .toEqual(['p_query', 'p_viewer_user_id', 'p_handles_only', 'p_creator_limit', 'p_completion_limit', 'p_catalog']);
  });
});
