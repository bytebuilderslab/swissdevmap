import { schedule, validate, type ScheduledTask } from 'node-cron';

export const DEFAULT_JOBSCH_SCRAPE_CRON = '0 3 * * *';
const SCRAPE_DISABLED = 'off';

export type ScrapeStart = 'started' | 'already-running';
export type ScrapeTrigger = () => ScrapeStart;

/**
 * Wraps a scrape so at most one run is in flight. Callers (cron ticks and the
 * HTTP trigger) fire and forget, so failures are logged here instead of thrown.
 */
export function createExclusiveScrape(name: string, scrape: () => Promise<unknown>): ScrapeTrigger {
    // shortcut: the lock lives in this process, so two backend instances can scrape at once;
    // set JOBSCH_SCRAPE_CRON=off on all but one instance, or move to a Postgres advisory lock when scaling out.
    let running = false;
    return () => {
        if (running) return 'already-running';
        running = true;
        Promise.resolve()
            .then(scrape)
            .then((result) => console.log(`${name} scrape done`, result))
            .catch((err: unknown) => console.error(`${name} scrape failed:`, err))
            .finally(() => {
                running = false;
            });
        return 'started';
    };
}

/**
 * Schedules the jobs.ch scrape from `JOBSCH_SCRAPE_CRON` (unset: nightly at 03:00 Zurich time,
 * `off`: disabled). Throws on an invalid expression so a misconfigured server fails at startup.
 */
export function scheduleJobsChScrape(cronExpression: string | undefined, trigger: ScrapeTrigger): ScheduledTask | null {
    const pattern = cronExpression?.trim() || DEFAULT_JOBSCH_SCRAPE_CRON;
    if (pattern === SCRAPE_DISABLED) {
        console.log('Jobs.ch scheduled scrape disabled (JOBSCH_SCRAPE_CRON=off)');
        return null;
    }
    if (!validate(pattern)) {
        throw new Error(`JOBSCH_SCRAPE_CRON is not a valid cron expression: "${pattern}"`);
    }
    console.log(`Jobs.ch scrape scheduled: "${pattern}" (Europe/Zurich)`);
    return schedule(
        pattern,
        () => {
            if (trigger() === 'already-running') {
                console.warn('Skipping scheduled Jobs.ch scrape: the previous run is still in progress');
            }
        },
        { name: 'jobsch-scrape', timezone: 'Europe/Zurich' }
    );
}
