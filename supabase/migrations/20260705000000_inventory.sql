-- CheatMeals — Inventory Manager
-- Replaces 2026_Cheatmeals_Inventory_Sheet.xlsx: items grouped by purchase
-- location with present / min / max counts. Order Count is DERIVED in the app
-- (order = present < min ? max - present : none) — never stored, so it can't
-- go stale.
--
-- PRIVACY: unlike the menu tables (public-read), inventory is business data.
-- RLS here allows ONLY authenticated staff to read or write — the public anon
-- key can see nothing.

create extension if not exists pgcrypto; -- gen_random_uuid()

-- Generic updated_at bumper, reused by the business tables too. Idempotent.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ============================================================
-- inventory_locations — where an item is purchased
-- (Costco, Wholesale, Bombay Spices, India, Warehouse, Dollarama)
-- ============================================================
create table public.inventory_locations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  sort_order int  not null default 0,
  created_at timestamptz not null default now()
);

-- ============================================================
-- inventory_items
-- unit:  free text, e.g. "Pack of 16", "1 L", "Kirkland cheddar"
-- counts: nullable, numeric (support 0.5 bags / 0.25 reams)
-- ============================================================
create table public.inventory_items (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.inventory_locations (id) on delete cascade,
  name          text not null,
  unit          text,
  present_count numeric,
  min_count     numeric,
  max_count     numeric,
  notes         text,
  is_active     boolean not null default true,
  sort_order    int not null default 0,
  updated_at    timestamptz not null default now(),
  unique (location_id, name)
);

create index inventory_items_location_idx on public.inventory_items (location_id, sort_order);

create trigger inventory_items_touch
  before update on public.inventory_items
  for each row execute function public.touch_updated_at();

-- ============================================================
-- Row Level Security — authenticated staff only (no public read)
-- ============================================================
alter table public.inventory_locations enable row level security;
alter table public.inventory_items     enable row level security;

create policy "staff all" on public.inventory_locations for all to authenticated using (true) with check (true);
create policy "staff all" on public.inventory_items     for all to authenticated using (true) with check (true);
