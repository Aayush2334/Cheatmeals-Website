-- CheatMeals — Business Tracker (replaces Cheatmeals_2026_Workbook.xlsx)
-- Stores ONLY raw entries: daily revenue, weekly vendor spend, fixed monthly
-- costs, employees and their weekly shifts. Every rollup (weekly/monthly totals,
-- growth %, labour $, dashboard KPIs) is COMPUTED in the app — nothing derived is
-- stored, so it can never break like the workbook's #REF! cells.
--
-- Weeks run Sunday–Saturday. 2026 week 1 is the partial Jan 1–3 (Thu–Sat);
-- week 2 starts Sun Jan 4. weekly_expenses.week_start holds that Sunday
-- (or 2026-01-01 for week 1). See src/lib/weeks.js — the single source of truth.
--
-- PRIVACY: financials are authenticated-only (no public read), same as inventory.

create extension if not exists pgcrypto;
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end;
$$;

-- ============================================================
-- daily_sales — one revenue figure per day
-- ============================================================
create table public.daily_sales (
  id         uuid primary key default gen_random_uuid(),
  date       date not null unique,
  revenue    numeric not null default 0,
  notes      text,
  updated_at timestamptz not null default now()
);

create trigger daily_sales_touch
  before update on public.daily_sales
  for each row execute function public.touch_updated_at();

-- ============================================================
-- expense_vendors — the columns of "Weekly Exp by Location"
-- category ∈ packaging | vehicle_delivery | grocery | food_misc
-- ============================================================
create table public.expense_vendors (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  category   text not null check (category in ('packaging','vehicle_delivery','grocery','food_misc')),
  sort_order int  not null default 0,
  is_active  boolean not null default true
);

-- ============================================================
-- weekly_expenses — one amount per (week, vendor)
-- ============================================================
create table public.weekly_expenses (
  id         uuid primary key default gen_random_uuid(),
  week_start date not null,
  vendor_id  uuid not null references public.expense_vendors (id) on delete cascade,
  amount     numeric not null default 0,
  updated_at timestamptz not null default now(),
  unique (week_start, vendor_id)
);

create index weekly_expenses_week_idx on public.weekly_expenses (week_start);

create trigger weekly_expenses_touch
  before update on public.weekly_expenses
  for each row execute function public.touch_updated_at();

-- ============================================================
-- fixed_monthly_costs — the dashboard's editable fixed costs
-- name ∈ 'POS transaction fees','POS equipment rental','Rent','Utilities','Miscellaneous'
-- ============================================================
create table public.fixed_monthly_costs (
  id     uuid primary key default gen_random_uuid(),
  month  date not null,               -- first of month
  name   text not null,
  amount numeric not null default 0,
  unique (month, name)
);

-- ============================================================
-- employees + schedule_shifts
-- day_of_week: 0=Sunday … 6=Saturday. A shift with end_time <= start_time
-- crosses midnight (hours = (24 - start) + end); computed in the app.
-- ============================================================
create table public.employees (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  role       text,
  wage       numeric not null default 16,
  sort_order int  not null default 0,
  is_active  boolean not null default true
);

create table public.schedule_shifts (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  day_of_week int not null check (day_of_week between 0 and 6),
  start_time  time,
  end_time    time,
  unique (employee_id, day_of_week)
);

create index schedule_shifts_emp_idx on public.schedule_shifts (employee_id);

-- ============================================================
-- Row Level Security — authenticated staff only (no public read)
-- ============================================================
alter table public.daily_sales         enable row level security;
alter table public.expense_vendors     enable row level security;
alter table public.weekly_expenses     enable row level security;
alter table public.fixed_monthly_costs enable row level security;
alter table public.employees           enable row level security;
alter table public.schedule_shifts     enable row level security;

create policy "staff all" on public.daily_sales         for all to authenticated using (true) with check (true);
create policy "staff all" on public.expense_vendors     for all to authenticated using (true) with check (true);
create policy "staff all" on public.weekly_expenses     for all to authenticated using (true) with check (true);
create policy "staff all" on public.fixed_monthly_costs for all to authenticated using (true) with check (true);
create policy "staff all" on public.employees           for all to authenticated using (true) with check (true);
create policy "staff all" on public.schedule_shifts     for all to authenticated using (true) with check (true);
