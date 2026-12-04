-- Pause in place: preserve schedules, integration secrets, and cached history.
-- Endpoints also enforce the pause, including for already-open browser tabs.
DO $$
DECLARE
  job record;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR job IN SELECT jobid FROM cron.job
    WHERE jobname IN (
      'sync-twelve-data-cfd-quotes',
      'sync-twelve-data-crypto-quotes',
      'warm-twelve-data-crypto-charts',
      'prune-twelve-data-cfd-history',
      'prune-twelve-data-crypto-history'
    )
    OR command ILIKE '%twelvedata.com%'
    OR command ILIKE '%/functions/v1/cfd-market-data%'
    OR command ILIKE '%/functions/v1/twelve-crypto-market-data%'
    LOOP
      PERFORM cron.alter_job(job_id := job.jobid, active := false);
    END LOOP;
  END IF;
END;
$$;
