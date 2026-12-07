import { beforeEach, describe, expect, it, vi } from 'vitest';

const { schedule } = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock('node-cron', async (importOriginal) => ({
    ...(await importOriginal<typeof import('node-cron')>()),
    schedule,
}));

import { createExclusiveScrape, DEFAULT_JOBSCH_SCRAPE_CRON, scheduleJobsChScrape } from './jobschSchedule';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const deferred = () => {
    let resolve = () => {};
    const promise = new Promise<void>((r) => {
        resolve = r;
    });
    return { promise, resolve: () => resolve() };
};

/** Schedules with the given env value and returns what node-cron received, including the tick function. */
const scheduleAndCaptureTick = (cronExpression: string | undefined, scrape: () => Promise<unknown>) => {
    scheduleJobsChScrape(cronExpression, createExclusiveScrape('Jobs.ch', scrape));
    const [pattern, tick, options] = schedule.mock.calls[0];
    return { pattern, tick: tick as () => void, options };
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('scheduleJobsChScrape', () => {
    it('runs the scrape on each tick, nightly in Zurich time by default', async () => {
        const scrape = vi.fn().mockResolvedValue({ scraped: 3 });
        const { pattern, tick, options } = scheduleAndCaptureTick(undefined, scrape);

        expect(pattern).toBe(DEFAULT_JOBSCH_SCRAPE_CRON);
        expect(options).toMatchObject({ timezone: 'Europe/Zurich' });
        expect(scrape).not.toHaveBeenCalled();

        tick();
        await settle();
        expect(scrape).toHaveBeenCalledTimes(1);
    });

    it('uses the expression from JOBSCH_SCRAPE_CRON', () => {
        const { pattern } = scheduleAndCaptureTick(' */30 * * * * ', vi.fn());
        expect(pattern).toBe('*/30 * * * *');
    });

    it('schedules nothing when set to off', () => {
        expect(scheduleJobsChScrape('off', createExclusiveScrape('Jobs.ch', vi.fn()))).toBeNull();
        expect(schedule).not.toHaveBeenCalled();
    });

    it('fails at startup on an invalid expression', () => {
        expect(() => scheduleJobsChScrape('every night', createExclusiveScrape('Jobs.ch', vi.fn()))).toThrow(
            /JOBSCH_SCRAPE_CRON/
        );
        expect(schedule).not.toHaveBeenCalled();
    });

    it('skips a tick while the previous scrape is still running', async () => {
        const run = deferred();
        const scrape = vi.fn().mockReturnValue(run.promise);
        const { tick } = scheduleAndCaptureTick(undefined, scrape);

        tick();
        tick();
        await settle();
        expect(scrape).toHaveBeenCalledTimes(1);
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('still in progress'));

        run.resolve();
        await settle();
        tick();
        await settle();
        expect(scrape).toHaveBeenCalledTimes(2);
    });
});

describe('createExclusiveScrape', () => {
    it('shares one lock between the scheduler and manual triggers', async () => {
        const run = deferred();
        const trigger = createExclusiveScrape('Jobs.ch', vi.fn().mockReturnValue(run.promise));

        expect(trigger()).toBe('started');
        expect(trigger()).toBe('already-running');
        run.resolve();
        await settle();
        expect(trigger()).toBe('started');
    });

    it.each([
        ['rejects', () => Promise.reject(new Error('jobs.ch down'))],
        [
            'throws synchronously',
            () => {
                throw new Error('jobs.ch down');
            },
        ],
    ])('logs a scrape that %s without throwing, then releases the lock', async (_label, failingScrape) => {
        const scrape = vi.fn(failingScrape);
        const trigger = createExclusiveScrape('Jobs.ch', scrape);

        expect(trigger()).toBe('started');
        await settle();
        expect(console.error).toHaveBeenCalledWith('Jobs.ch scrape failed:', expect.any(Error));

        expect(trigger()).toBe('started');
        await settle();
        expect(scrape).toHaveBeenCalledTimes(2);
    });
});
