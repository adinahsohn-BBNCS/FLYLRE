-- Per-section admin access via app_metadata:
--   Full:  {"admin_role":"full"}
--   Custom: {"admin_role":"custom","admin_tabs":["notams","pilots","events","flyouts","messages"]}
-- Legacy:  {"admin_role":"notams"}  → treated as Notams only
-- Run once in Supabase → SQL Editor.

create or replace function public.is_full_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() -> 'app_metadata' ->> 'admin_role', 'full') = 'full';
$$;

create or replace function public.has_admin_tab(tab text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'admin_role', 'full') = 'full'
      or (
        coalesce(auth.jwt() -> 'app_metadata' ->> 'admin_role', '') = 'notams'
        and tab = 'notams'
      )
      or (
        coalesce(auth.jwt() -> 'app_metadata' ->> 'admin_role', '') = 'custom'
        and coalesce(auth.jwt() -> 'app_metadata' -> 'admin_tabs', '[]'::jsonb) ? tab
      )
    );
$$;

create or replace function public.can_manage_notams()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_admin_tab('notams');
$$;

revoke all on function public.is_full_admin() from public;
revoke all on function public.has_admin_tab(text) from public;
revoke all on function public.can_manage_notams() from public;
grant execute on function public.is_full_admin() to authenticated;
grant execute on function public.has_admin_tab(text) to authenticated;
grant execute on function public.can_manage_notams() to authenticated;

-- Planes
drop policy if exists "Admin can read all pilot submissions" on public.pilot_submissions;
create policy "Admin can read all pilot submissions"
  on public.pilot_submissions for select to authenticated
  using (public.has_admin_tab('pilots'));

drop policy if exists "Admin can update pilot submissions" on public.pilot_submissions;
create policy "Admin can update pilot submissions"
  on public.pilot_submissions for update to authenticated
  using (public.has_admin_tab('pilots'))
  with check (public.has_admin_tab('pilots') and status in ('pending', 'approved', 'rejected'));

-- Events
drop policy if exists "Admin can read all event submissions" on public.event_submissions;
create policy "Admin can read all event submissions"
  on public.event_submissions for select to authenticated
  using (public.has_admin_tab('events'));

drop policy if exists "Admin can update event submissions" on public.event_submissions;
create policy "Admin can update event submissions"
  on public.event_submissions for update to authenticated
  using (public.has_admin_tab('events'))
  with check (public.has_admin_tab('events') and status in ('pending', 'approved', 'rejected'));

drop policy if exists "Admin can read all event RSVPs" on public.event_rsvps;
create policy "Admin can read all event RSVPs"
  on public.event_rsvps for select to authenticated
  using (public.has_admin_tab('events'));

drop policy if exists "Admin can update event RSVPs" on public.event_rsvps;
create policy "Admin can update event RSVPs"
  on public.event_rsvps for update to authenticated
  using (public.has_admin_tab('events'))
  with check (public.has_admin_tab('events') and status in ('pending', 'approved', 'rejected'));

drop policy if exists "Admin can read all event photos" on public.event_photos;
create policy "Admin can read all event photos"
  on public.event_photos for select to authenticated
  using (public.has_admin_tab('events'));

drop policy if exists "Admin can update event photos" on public.event_photos;
create policy "Admin can update event photos"
  on public.event_photos for update to authenticated
  using (public.has_admin_tab('events'))
  with check (public.has_admin_tab('events') and status in ('pending', 'approved', 'rejected'));

-- Fly-outs
drop policy if exists "Admin can read all flyout submissions" on public.flyout_submissions;
create policy "Admin can read all flyout submissions"
  on public.flyout_submissions for select to authenticated
  using (public.has_admin_tab('flyouts'));

drop policy if exists "Admin can update flyout submissions" on public.flyout_submissions;
create policy "Admin can update flyout submissions"
  on public.flyout_submissions for update to authenticated
  using (public.has_admin_tab('flyouts'))
  with check (public.has_admin_tab('flyouts') and status in ('pending', 'approved', 'rejected'));

-- Messages
drop policy if exists "Admin can read contact messages" on public.contact_messages;
create policy "Admin can read contact messages"
  on public.contact_messages for select to authenticated
  using (public.has_admin_tab('messages'));

drop policy if exists "Admin can update contact messages" on public.contact_messages;
create policy "Admin can update contact messages"
  on public.contact_messages for update to authenticated
  using (public.has_admin_tab('messages'))
  with check (public.has_admin_tab('messages') and status in ('new', 'handled'));

drop policy if exists "Admin can delete contact messages" on public.contact_messages;
create policy "Admin can delete contact messages"
  on public.contact_messages for delete to authenticated
  using (public.has_admin_tab('messages'));

-- Notams (full, legacy notams-only, or custom with notams checked)
drop policy if exists "Admin can read airport NOTAM" on public.airport_notam;
create policy "Admin can read airport NOTAM"
  on public.airport_notam for select to authenticated
  using (public.has_admin_tab('notams'));

drop policy if exists "Admin can update airport NOTAM" on public.airport_notam;
create policy "Admin can update airport NOTAM"
  on public.airport_notam for update to authenticated
  using (public.has_admin_tab('notams'))
  with check (public.has_admin_tab('notams') and id = 1);

drop policy if exists "Admin can insert airport NOTAM" on public.airport_notam;
create policy "Admin can insert airport NOTAM"
  on public.airport_notam for insert to authenticated
  with check (public.has_admin_tab('notams') and id = 1);
