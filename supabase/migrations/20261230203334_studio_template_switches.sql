-- The studio's templates (Anime Studio, In the Hood, Manga to anime) are part of the site and of the
-- app, so until now none could be taken off without a release and an app update. One row here is a
-- template an operator has switched off or back on in the console (owner, 2026-12-31): off, it leaves
-- Templates on the website and in both apps, and no new run of it starts. A template with no row is on.

SET lock_timeout = '5s';

CREATE TABLE public.studio_template_switches (
  template text PRIMARY KEY CHECK (template ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(template) <= 64),
  is_on boolean NOT NULL,
  changed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX studio_template_switches_changed_by_idx ON public.studio_template_switches (changed_by);

-- The server's alone: the clients are told which templates are shown, never who changed one.
ALTER TABLE public.studio_template_switches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.studio_template_switches FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.studio_template_switches TO service_role;

COMMENT ON TABLE public.studio_template_switches IS
  'Studio templates an operator switched off or back on in the console. No row: on.';

RESET lock_timeout;
