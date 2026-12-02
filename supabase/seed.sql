-- Spoolroom DEVELOPMENT seed data. Loaded only by `supabase db reset` on a local stack.
-- Never run against production. All people are fictional.
--
-- Safety guard: refuse to run if the database already contains any account that is
-- not one of the fictional @spoolroom.test users (i.e. it looks like a real database).
do $$
begin
  if exists (select 1 from auth.users where email is null or email not like '%@spoolroom.test') then
    raise exception 'Refusing to load development seed data: this database contains real accounts.';
  end if;
end $$;
--
-- Accounts (password for all: spoolroom-dev)
--   ada@spoolroom.test   (owner / admin)
--   ben@spoolroom.test
--   cleo@spoolroom.test
--   dev@spoolroom.test

do $$
declare
  v_ada uuid := '11111111-1111-4111-8111-111111111111';
  v_ben uuid := '22222222-2222-4222-8222-222222222222';
  v_cleo uuid := '33333333-3333-4333-8333-333333333333';
  v_dev uuid := '44444444-4444-4444-8444-444444444444';
  v_users uuid[] := array[v_ada, v_ben, v_cleo, v_dev];
  v_names text[] := array['Ada Lovelace', 'Ben Okafor', 'Cleo Park', 'Dev Sharma'];
  v_emails text[] := array['ada@spoolroom.test', 'ben@spoolroom.test', 'cleo@spoolroom.test', 'dev@spoolroom.test'];
  v_hh uuid;
  v_printer uuid;
  v_black uuid;
  v_orange uuid;
  v_white uuid;
  v_token text;
  v_job jsonb;
  i int;
begin
  for i in 1..4 loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change,
      email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_users[i], 'authenticated', 'authenticated', v_emails[i],
      extensions.crypt('spoolroom-dev', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('display_name', v_names[i]),
      now() - interval '60 days', now(), '', '', '', '');
    insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_users[i], jsonb_build_object('sub', v_users[i]::text, 'email', v_emails[i], 'email_verified', true),
      'email', v_users[i]::text, now(), now(), now());
  end loop;

  -- Act as Ada
  perform set_config('request.jwt.claims', json_build_object('sub', v_ada, 'role', 'authenticated')::text, true);
  v_hh := public.create_household('Flat 4B', 'Sovol SV06', 'Sovol SV06');
  select id into v_printer from public.printers where household_id = v_hh;

  for i in 2..4 loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_ada)::text, true);
    v_token := public.create_invitation(v_hh) ->> 'token';
    perform set_config('request.jwt.claims', json_build_object('sub', v_users[i])::text, true);
    perform public.accept_invitation(v_token);
  end loop;

  perform set_config('request.jwt.claims', json_build_object('sub', v_ada)::text, true);
  v_black := (public.create_spool(v_hh, jsonb_build_object(
    'name', 'Galaxy Black', 'brand', 'Sunlu', 'material_name', 'PLA', 'color_name', 'Galaxy Black', 'color_hex', '#26262B',
    'net_weight_g', 1000, 'density_g_cm3', 1.24, 'empty_spool_weight_g', 180, 'purchase_price_cents', 1899,
    'storage_location', 'Shelf A · dry box', 'purchase_date', (current_date - 40)::text)) ->> 'spool_id')::uuid;
  v_orange := (public.create_spool(v_hh, jsonb_build_object(
    'name', 'Signal Orange', 'brand', 'Prusament', 'material_name', 'PETG', 'color_name', 'Orange', 'color_hex', '#FF5A1F',
    'net_weight_g', 1000, 'density_g_cm3', 1.27, 'empty_spool_weight_g', 201, 'purchase_price_cents', 2999,
    'excluded_user_ids', jsonb_build_array(v_dev), 'storage_location', 'Shelf A')) ->> 'spool_id')::uuid;
  v_white := (public.create_spool(v_hh, jsonb_build_object(
    'name', 'Arctic White', 'brand', 'eSun', 'material_name', 'PLA+', 'color_name', 'White', 'color_hex', '#F2F1EC',
    'net_weight_g', 1000, 'remaining_weight_g', 640, 'density_g_cm3', 1.24, 'purchase_price_cents', 2199,
    'storage_location', 'Drawer 2')) ->> 'spool_id')::uuid;
  perform public.load_spool(v_printer, v_black);

  -- History on Galaxy Black: A 100 g, B 50 g, C 25 g (the spec's worked example)
  perform set_config('request.jwt.claims', json_build_object('sub', v_ada)::text, true);
  perform public.create_print_job(v_hh, jsonb_build_object('name', 'Cable organiser', 'source_url', 'https://www.thingiverse.com/thing:2851499', 'spool_id', v_black, 'printer_id', v_printer, 'manual_weight_g', 100, 'status', 'completed'));
  perform set_config('request.jwt.claims', json_build_object('sub', v_ben)::text, true);
  perform public.create_print_job(v_hh, jsonb_build_object('name', '3DBenchy', 'source_url', 'https://www.printables.com/model/3161-3d-benchy', 'spool_id', v_black, 'printer_id', v_printer, 'manual_weight_g', 50, 'status', 'completed'));
  perform set_config('request.jwt.claims', json_build_object('sub', v_cleo)::text, true);
  perform public.create_print_job(v_hh, jsonb_build_object('name', 'Plant pot hanger', 'source_url', 'https://makerworld.com/en/models/12345', 'spool_id', v_black, 'printer_id', v_printer, 'manual_weight_g', 25, 'status', 'completed'));

  -- A failed print on orange (Ben)
  perform set_config('request.jwt.claims', json_build_object('sub', v_ben)::text, true);
  v_job := public.create_print_job(v_hh, jsonb_build_object('name', 'Headphone stand', 'spool_id', v_orange, 'printer_id', v_printer, 'manual_weight_g', 80, 'status', 'queued'));
  perform public.start_print_job((v_job ->> 'id')::uuid);
  perform public.fail_print_job((v_job ->> 'id')::uuid, 'percentage', 30, null, 'Warped off the bed');

  -- A quota transfer: Ben gives Cleo 20 g of orange
  perform public.transfer_quota(v_orange, v_cleo, 20000, 'For the lamp shade');

  -- Queue: Dev printing on black, Cleo + Ada queued
  perform set_config('request.jwt.claims', json_build_object('sub', v_dev)::text, true);
  v_job := public.create_print_job(v_hh, jsonb_build_object('name', 'Desk hook ×4', 'spool_id', v_black, 'printer_id', v_printer, 'manual_weight_g', 36.5, 'status', 'queued'));
  perform public.start_print_job((v_job ->> 'id')::uuid);
  update public.print_jobs set started_at = now() - interval '25 minutes', estimated_duration_s = 5400 where id = (v_job ->> 'id')::uuid;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cleo)::text, true);
  perform public.create_print_job(v_hh, jsonb_build_object('name', 'Lamp shade', 'description', 'Own design — twisted vase mode', 'spool_id', v_orange, 'printer_id', v_printer, 'manual_weight_g', 64.2, 'status', 'queued'));
  perform set_config('request.jwt.claims', json_build_object('sub', v_ada)::text, true);
  perform public.create_print_job(v_hh, jsonb_build_object('name', 'Calibration cube', 'spool_id', v_white, 'printer_id', v_printer, 'manual_weight_g', 8.1, 'status', 'queued'));

  -- Purchases (money only)
  perform public.create_expense(v_hh, jsonb_build_object('description', 'Galaxy Black PLA', 'amount_cents', 1899, 'paid_by', v_ada,
    'spool_id', v_black, 'split_mode', 'equal', 'participants', jsonb_build_array(v_ada, v_ben, v_cleo, v_dev)));
  perform public.create_expense(v_hh, jsonb_build_object('description', 'Signal Orange PETG', 'amount_cents', 2999, 'paid_by', v_ben,
    'spool_id', v_orange, 'split_mode', 'equal', 'participants', jsonb_build_array(v_ada, v_ben, v_cleo)));

  -- Backdate history so analytics have a timeline
  update public.print_jobs set created_at = created_at - interval '12 days', started_at = started_at - interval '12 days', finished_at = finished_at - interval '12 days'
   where household_id = v_hh and status in ('completed', 'failed') and name in ('Cable organiser', '3DBenchy');
  update public.print_jobs set created_at = created_at - interval '5 days', started_at = started_at - interval '5 days' - interval '40 minutes', finished_at = finished_at - interval '5 days'
   where household_id = v_hh and name in ('Plant pot hanger', 'Headphone stand');
end $$;
