-- Spoolroom — authoritative privileges. Runs last; re-run safe.
-- Supabase grants ALL on new public tables/functions to anon and authenticated by
-- default. We revoke everything and grant back the minimum explicitly.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Reads (row visibility is governed by RLS)
grant select on
  public.profiles, public.households, public.household_members, public.household_invitations,
  public.activity_log, public.filament_materials, public.printers, public.filament_spools,
  public.spool_allocation_policies, public.spool_allocation_targets, public.spool_member_exclusions,
  public.allocation_reviews, public.filament_ledger, public.spool_balances, public.quota_transfers,
  public.reconciliation_records, public.member_spool_quotas, public.print_files, public.print_analysis,
  public.print_jobs, public.filament_reservations, public.quota_requests, public.expenses, public.expense_splits
to authenticated;

-- Metadata-only direct writes (RLS restricts rows). Nothing that affects accounting.
grant update (display_name, avatar_path, accent_hex) on public.profiles to authenticated;
grant update (name, currency) on public.households to authenticated;
grant insert (household_id, name, base_type, density_g_cm3), update (name, base_type, density_g_cm3), delete
  on public.filament_materials to authenticated;
grant update (name, brand, color_name, color_hex, storage_location, notes, status, purchase_date,
  purchase_price_cents, empty_spool_mg) on public.filament_spools to authenticated;
grant update (name, model, manual_status, status_note) on public.printers to authenticated;
grant update (name, notes) on public.print_jobs to authenticated;

-- Helpers evaluated inside RLS policies
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid), private.is_admin(uuid), private.shares_household(uuid),
  private.spool_household(uuid), private.storage_household(text) to authenticated;

-- RPCs
grant execute on function
  public.create_household(text, text, text),
  public.create_invitation(uuid, public.member_role, uuid[], int, int),
  public.revoke_invitation(uuid),
  public.get_invitation(text),
  public.accept_invitation(text, text),
  public.remove_member(uuid, uuid, text),
  public.leave_household(uuid, text),
  public.set_member_role(uuid, uuid, public.member_role),
  public.transfer_ownership(uuid, uuid),
  public.create_spool(uuid, jsonb, text),
  public.duplicate_spool(uuid, text),
  public.preview_allocation(uuid, public.allocation_mode, jsonb, bigint),
  public.apply_allocation(uuid, public.allocation_mode, jsonb, bigint, bigint, text),
  public.dismiss_allocation_review(uuid),
  public.set_spool_eligibility(uuid, uuid, boolean, text),
  public.transfer_quota(uuid, uuid, bigint, text, text),
  public.reconcile_spool(uuid, numeric, numeric, text, uuid, text, bigint, text),
  public.verify_spool_ledger(uuid),
  public.load_spool(uuid, uuid),
  public.create_printer(uuid, text, text),
  public.register_print_file(uuid, text, bigint),
  public.delete_print_file(uuid),
  public.estimate_for_spool(uuid, uuid),
  public.create_print_job(uuid, jsonb, text),
  public.queue_print_job(uuid, text),
  public.unqueue_print_job(uuid, text),
  public.start_print_job(uuid, uuid, text),
  public.complete_print_job(uuid, numeric, text, text, text),
  public.fail_print_job(uuid, text, numeric, numeric, text, text, text),
  public.cancel_print_job(uuid, numeric, text, text),
  public.repeat_print_job(uuid, text, uuid, text),
  public.reassign_print_job(uuid, uuid, text),
  public.create_quota_request(uuid, text, bigint, uuid, uuid, text),
  public.resolve_quota_request(uuid, boolean, text),
  public.create_expense(uuid, jsonb),
  public.set_expense_settled(uuid, uuid, boolean),
  public.delete_expense(uuid)
to authenticated;

-- Trusted server (service role): writes analysis results and file status after
-- re-parsing uploads server-side. It bypasses RLS but still cannot touch the ledger
-- directly except through the append-only trigger path.
grant usage on schema public to service_role;
grant select, insert, update on public.print_files, public.print_analysis to service_role;
grant select on all tables in schema public to service_role;
revoke update, delete, truncate on public.filament_ledger from service_role;
