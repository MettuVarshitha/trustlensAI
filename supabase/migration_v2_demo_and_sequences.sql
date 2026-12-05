-- =============================================================================
-- TrustLens AI — Additive Migration v2 (Demo Isolation, Abort Policy, Sequences)
-- Run this ONCE in your Supabase SQL Editor BEFORE running the SQLite migration.
--
-- Safety guarantees:
--   • Does NOT disable Row Level Security (RLS remains ENABLED on all 8 tables)
--   • Does NOT drop or duplicate any existing tables or policies
--   • Strictly additive & idempotent (safe to re-run)
-- =============================================================================

-- 1. Add is_demo boolean flag to the 7 domain tables for Live vs. Demo isolation
alter table public.profiles
  add column if not exists is_demo boolean not null default false;

alter table public.claims
  add column if not exists is_demo boolean not null default false;

alter table public.uploaded_images
  add column if not exists is_demo boolean not null default false;

alter table public.ai_detection_results
  add column if not exists is_demo boolean not null default false;

alter table public.admin_reviews
  add column if not exists is_demo boolean not null default false;

alter table public.refunds
  add column if not exists is_demo boolean not null default false;

alter table public.notifications
  add column if not exists is_demo boolean not null default false;

-- 2. Add indexes to keep Live vs. Demo filtered queries fast
create index if not exists idx_profiles_role_demo
  on public.profiles (role, is_demo);

create index if not exists idx_claims_customer_demo_created
  on public.claims (customer_id, is_demo, created_at desc);

create index if not exists idx_claims_demo_status
  on public.claims (is_demo, status);

create index if not exists idx_uploaded_images_claim
  on public.uploaded_images (claim_id);

create index if not exists idx_uploaded_images_demo
  on public.uploaded_images (is_demo);

create index if not exists idx_ai_results_claim_demo
  on public.ai_detection_results (claim_id, is_demo);

create index if not exists idx_admin_reviews_claim
  on public.admin_reviews (claim_id, reviewed_at desc);

create index if not exists idx_refunds_customer_demo
  on public.refunds (customer_id, is_demo);

create index if not exists idx_notifications_user_demo_created
  on public.notifications (user_id, is_demo, created_at desc);

-- 3. Allow customers to roll back an incomplete newly submitted claim
--    (strictly restricted to own unreviewed claims during multi-batch upload abort)
drop policy if exists "claims_delete_own_unreviewed" on public.claims;
create policy "claims_delete_own_unreviewed"
  on public.claims for delete
  using (
    auth.uid() = customer_id
    and status in ('Submitted', 'AI Verification Pending', 'Manual Review Required')
    and not exists (
      select 1 from public.admin_reviews ar where ar.claim_id = id
    )
  );

-- 4. Allow admins to delete demo claims/records cleanly when clearing Demo Mode
drop policy if exists "claims_delete_admin" on public.claims;
create policy "claims_delete_admin"
  on public.claims for delete
  using (public.is_admin());

-- 5. Allow private claim-evidence bucket to store demo SVG placeholders alongside
--    live customer JPG/PNG/WEBP evidence (customer uploads still enforce JPG/PNG/WEBP
--    magic-byte validation on the backend)
update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
where id = 'claim-evidence';

-- 6. Server-only helper function to synchronize PostgreSQL identity sequences
--    after migrating explicit numeric IDs from SQLite
create or replace function public.sync_identity_sequences()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claims bigint;
  v_images bigint;
  v_ai bigint;
  v_reviews bigint;
  v_refunds bigint;
  v_notifs bigint;
begin
  select coalesce(max(id), 0) into v_claims from public.claims;
  select coalesce(max(id), 0) into v_images from public.uploaded_images;
  select coalesce(max(id), 0) into v_ai from public.ai_detection_results;
  select coalesce(max(id), 0) into v_reviews from public.admin_reviews;
  select coalesce(max(id), 0) into v_refunds from public.refunds;
  select coalesce(max(id), 0) into v_notifs from public.notifications;

  perform setval(pg_get_serial_sequence('public.claims', 'id'), greatest(v_claims, 1), v_claims > 0);
  perform setval(pg_get_serial_sequence('public.uploaded_images', 'id'), greatest(v_images, 1), v_images > 0);
  perform setval(pg_get_serial_sequence('public.ai_detection_results', 'id'), greatest(v_ai, 1), v_ai > 0);
  perform setval(pg_get_serial_sequence('public.admin_reviews', 'id'), greatest(v_reviews, 1), v_reviews > 0);
  perform setval(pg_get_serial_sequence('public.refunds', 'id'), greatest(v_refunds, 1), v_refunds > 0);
  perform setval(pg_get_serial_sequence('public.notifications', 'id'), greatest(v_notifs, 1), v_notifs > 0);

  return jsonb_build_object(
    'claims', v_claims,
    'uploaded_images', v_images,
    'ai_detection_results', v_ai,
    'admin_reviews', v_reviews,
    'refunds', v_refunds,
    'notifications', v_notifs
  );
end;
$$;

revoke all on function public.sync_identity_sequences() from public, anon, authenticated;
grant execute on function public.sync_identity_sequences() to service_role;
