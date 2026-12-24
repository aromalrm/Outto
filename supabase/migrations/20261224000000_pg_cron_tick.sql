-- Runs the scheduler every minute from inside Supabase, so sending doesn't depend on
-- Vercel Hobby's 15-minute schedules. The app URL and CRON_SECRET are read from Vault
-- at run time (never stored here). Until both Vault secrets exist, the job does nothing.
--
-- One-time setup (SQL editor), with the same CRON_SECRET as the Vercel env var:
--   select vault.create_secret('https://<your-app>.vercel.app', 'outto_app_url');
--   select vault.create_secret('<CRON_SECRET>', 'outto_cron_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.outto_call_cron(p_path text)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'outto_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'outto_cron_secret';
  if v_url is null or v_secret is null then return null; end if;
  return net.http_post(
    url := rtrim(v_url, '/') || p_path,
    headers := jsonb_build_object(
      'authorization', 'Bearer ' || v_secret,
      'content-type', 'application/json',
      'x-outto-trigger', 'pg_cron'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end $$;

revoke execute on function public.outto_call_cron(text) from public, anon, authenticated;

-- re-runnable: replace the job if it exists
select cron.unschedule(jobid) from cron.job where jobname = 'outto-tick';
select cron.schedule('outto-tick', '* * * * *', $$select public.outto_call_cron('/api/cron/tick')$$);
