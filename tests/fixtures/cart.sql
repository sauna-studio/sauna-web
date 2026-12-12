-- Only for the new restricted VM created by sauna-api/scripts/local_integration_db.py.
-- Keep the guard and all writes in one statement so a failed guard cannot leave partial data.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '5s';

DO $fixture$
DECLARE
    fixture_id CONSTANT uuid := 'abcdefab-1234-4000-8000-aaaaaaaaaaaa';
    sauna_id CONSTANT uuid := 'bbbbbbbb-1234-4000-8000-bbbbbbbbbbbb';
    tent_id CONSTANT uuid := 'cccccccc-1234-4000-8000-cccccccccccc';
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> 18
        OR current_setting('sauna.disposable_integration', true) IS DISTINCT FROM 'on'
        OR current_database() <> 'sauna_employment_worker_test'
        OR inet_server_addr() IS NOT NULL
        OR session_user <> 'sauna_admin' OR current_user <> 'sauna_admin'
        OR current_setting('is_superuser') <> 'off'
    THEN
        RAISE EXCEPTION 'Requires the restricted disposable PostgreSQL 18 VM';
    END IF;

    LOCK TABLE public.facilities, public.users, public.webauthn_challenges
        IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    IF EXISTS (SELECT 1 FROM public.facilities)
        OR EXISTS (SELECT 1 FROM public.users)
        OR EXISTS (SELECT 1 FROM public.webauthn_challenges)
        OR has_table_privilege('sauna_app', 'public.product_sales_rules', 'INSERT')
    THEN
        RAISE EXCEPTION 'Requires a fresh database with restricted application grants';
    END IF;

    INSERT INTO public.facilities (id, name, time_zone)
    VALUES (fixture_id, 'Synthetic cart fixture', 'Asia/Tokyo');

    INSERT INTO public.products (facility_id, id, kind, name, published, currency, unit_price_minor)
    VALUES (fixture_id, sauna_id, 'shared_sauna', 'Synthetic shared sauna', true, 'JPY', 200),
           (fixture_id, tent_id, 'overnight_tent', 'Synthetic overnight tent', true, 'JPY', 500);

    INSERT INTO public.product_offerings (
        facility_id, product_id, kind, capacity, minimum_duration_minutes, maximum_duration_minutes,
        minimum_nights, maximum_nights
    )
    VALUES (fixture_id, sauna_id, 'shared_sauna', 6, 60, 240, 0, 0),
           (fixture_id, tent_id, 'overnight_tent', 6, 60, 4320, 1, 3);

    INSERT INTO public.product_sales_rules (
        facility_id, product_id, kind, slot_minutes, check_in_minute, check_out_minute
    )
    VALUES (fixture_id, sauna_id, 'shared_sauna', 60, NULL, NULL),
           (fixture_id, tent_id, 'overnight_tent', NULL, 900, 600);

    INSERT INTO public.product_openings (facility_id, product_id, opens_at, closes_at)
    SELECT facility_id, product_id,
           timestamptz '2100-01-01 09:00+09' + n * interval '24 hours',
           timestamptz '2100-01-01 18:00+09' + n * interval '24 hours'
    FROM public.product_sales_rules CROSS JOIN generate_series(0, 3) AS n
    WHERE facility_id = fixture_id;

    INSERT INTO public.inventory_resources (facility_id, kind, name, capacity, enabled)
    VALUES (fixture_id, 'sauna', 'Sauna', 4, true),
           (fixture_id, 'tent', 'First', 6, true),
           (fixture_id, 'tent', 'Second', 6, true);

    INSERT INTO public.inventory_product_resources (
        facility_id, product_id, product_kind, resource_id, resource_kind
    )
    SELECT o.facility_id, o.product_id, o.kind, r.id, r.kind
    FROM public.product_offerings AS o
    JOIN public.inventory_resources AS r ON r.facility_id = o.facility_id
    WHERE o.facility_id = fixture_id
      AND ((o.product_id = sauna_id AND r.kind = 'sauna') OR (o.product_id = tent_id AND r.kind = 'tent'));
END
$fixture$;

SELECT 'seeded';
COMMIT;
