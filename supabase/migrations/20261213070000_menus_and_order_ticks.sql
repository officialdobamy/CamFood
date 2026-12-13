-- CamFood: menu stored in Supabase (replaces the Google Sheet), order ticks, 011 phone numbers.

-- One menu per pickup day. The admin posts it from admin.html.
create table public.menus (
  menu_date       date primary key,                       -- the day the food is picked up
  name            text not null check (char_length(name) between 1 and 80),
  items           text not null default '' check (char_length(items) <= 200),
  unit_price_rm   numeric(8,2) not null check (unit_price_rm >= 0),
  bundle_qty      integer check (bundle_qty is null or bundle_qty >= 2),
  bundle_price_rm numeric(8,2) check (bundle_price_rm is null or bundle_price_rm >= 0),
  pickup_place    text not null check (char_length(pickup_place) between 1 and 80),
  max_bungkus     integer check (max_bungkus is null or max_bungkus >= 1), -- optional limit for the day
  updated_at      timestamptz not null default now(),
  constraint menus_bundle_pair check ((bundle_qty is null) = (bundle_price_rm is null))
);

alter table public.menus enable row level security;

create policy "anyone reads menus" on public.menus
  for select to anon, authenticated using (true);
create policy "admins add menus" on public.menus
  for insert to authenticated with check (private.is_admin());
create policy "admins change menus" on public.menus
  for update to authenticated using (private.is_admin()) with check (private.is_admin());
create policy "admins delete menus" on public.menus
  for delete to authenticated using (private.is_admin());

-- Ticks the admin sets at pickup time.
alter table public.orders
  add column picked_up boolean not null default false,
  add column paid      boolean not null default false,
  add column cancelled boolean not null default false;

create index orders_order_date_idx on public.orders (order_date);

-- Malaysian mobile numbers: +60 then 1 and 8 or 9 more digits (so 011 numbers pass).
alter table public.orders drop constraint orders_phone_check;
alter table public.orders add constraint orders_phone_check check (phone ~ '^\+601[0-9]{8,9}$');
