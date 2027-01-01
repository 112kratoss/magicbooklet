-- The studio templates' switches are the service role's alone: no client reads or changes one, a
-- switch is never deleted by the server, and it outlives the operator who set it.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

select ok(
  not has_table_privilege('anon', 'public.studio_template_switches', 'SELECT, INSERT, UPDATE, DELETE'),
  'anon can do nothing with a switch'
);
select ok(
  not has_table_privilege('authenticated', 'public.studio_template_switches', 'SELECT, INSERT, UPDATE, DELETE'),
  'signed-in clients can do nothing with a switch'
);
select ok(
  has_table_privilege('service_role', 'public.studio_template_switches', 'SELECT')
    and has_table_privilege('service_role', 'public.studio_template_switches', 'INSERT')
    and has_table_privilege('service_role', 'public.studio_template_switches', 'UPDATE'),
  'the server reads and sets switches'
);
select ok(
  not has_table_privilege('service_role', 'public.studio_template_switches', 'DELETE'),
  'the server never deletes one'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.studio_template_switches'::regclass),
  'row level security is on'
);

select throws_ok(
  $$insert into public.studio_template_switches (template, is_on) values ('Not A Template!', false)$$,
  '23514',
  null,
  'a name no template can have is refused'
);

insert into auth.users (id, email, created_at)
values ('00000000-0000-4000-8000-00000000b501', 'template-switch@example.test', now());
insert into public.studio_template_switches (template, is_on, changed_by)
values ('test-template', false, '00000000-0000-4000-8000-00000000b501');
delete from auth.users where id = '00000000-0000-4000-8000-00000000b501';

select is(
  (select is_on from public.studio_template_switches where template = 'test-template'),
  false,
  'a template stays off after the operator who switched it is gone'
);
select is(
  (select changed_by from public.studio_template_switches where template = 'test-template'),
  null::uuid,
  'and names nobody'
);

select * from finish();
rollback;
