-- =====================================================================
-- Urbania Intelligence · esquema Supabase
-- Ejecuta este archivo en: Supabase → SQL Editor → New query → Run
-- =====================================================================

-- Avisos (uno por usuario + id de aviso)
create table if not exists public.listings (
  owner            uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id               text not null,
  url              text,
  title            text,
  operation        text,             -- venta | alquiler
  property_type    text,             -- departamento | casa | terreno | oficina | ...
  price            numeric,
  currency         text,             -- USD | PEN
  maintenance      numeric,
  maintenance_currency text,
  area_total       numeric,
  area_built       numeric,
  bedrooms         int,
  bathrooms        int,
  parking          int,
  age_years        int,
  district         text,
  city             text,
  address          text,
  lat              double precision,
  lng              double precision,
  publisher        text,
  posted_days      int,
  is_development   boolean default false,
  images           text[],
  description      text,
  first_seen       timestamptz default now(),
  last_seen        timestamptz default now(),
  raw              jsonb,
  updated_at       timestamptz default now(),
  primary key (owner, id)
);

create index if not exists listings_district_idx on public.listings (owner, district);
create index if not exists listings_op_type_idx  on public.listings (owner, operation, property_type);

-- Historial de precios (se llena solo con el trigger)
create table if not exists public.price_history (
  id          bigserial primary key,
  owner       uuid not null references auth.users(id) on delete cascade,
  listing_id  text not null,
  price       numeric not null,
  currency    text,
  observed_at timestamptz not null default now()
);
create index if not exists price_history_listing_idx on public.price_history (owner, listing_id, observed_at);

create or replace function public.track_price_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.price is not null)
     or (tg_op = 'UPDATE' and new.price is distinct from old.price and new.price is not null) then
    insert into public.price_history (owner, listing_id, price, currency, observed_at)
    values (new.owner, new.id, new.price, new.currency, coalesce(new.last_seen, now()));
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_track_price on public.listings;
create trigger trg_track_price before insert or update on public.listings
for each row execute function public.track_price_change();

-- Vista de métricas por distrito (respeta RLS del usuario que consulta)
create or replace view public.district_metrics with (security_invoker = true) as
select owner, district, operation, property_type,
       count(*)                                                         as listings,
       percentile_cont(0.5) within group (order by price)               as median_price,
       percentile_cont(0.5) within group (order by price / nullif(coalesce(area_built, area_total), 0)) as median_ppm2,
       currency
from public.listings
group by owner, district, operation, property_type, currency;

-- Seguridad: cada usuario solo ve y edita sus propios datos
alter table public.listings      enable row level security;
alter table public.price_history enable row level security;

drop policy if exists "own listings" on public.listings;
create policy "own listings" on public.listings
  for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists "own history read" on public.price_history;
create policy "own history read" on public.price_history
  for select to authenticated using (owner = auth.uid());
