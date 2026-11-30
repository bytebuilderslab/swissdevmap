import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import companiesRouter from './routes/companies';
import heatmapRouter from './routes/heatmap';
import commuteRouter from './routes/commute';
import statsRouter from './routes/stats';
import { scrapeJobsCh } from './scrapers/jobsch';
import { createExclusiveScrape, scheduleJobsChScrape } from './scrapers/jobschSchedule';
import { requireApiKey } from './middleware/apiKey';
import { publicApiLimiter } from './middleware/rateLimit';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// ─── Health ────────────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'SwissDevMap API', timestamp: new Date().toISOString() });
});

// ─── Core API Routes (protected by API key) ────────────────────────────────────
app.use('/api', publicApiLimiter);
app.use('/api/companies', companiesRouter);
app.use('/api/heatmap', heatmapRouter);
app.use('/api/commute', commuteRouter);
app.use('/api/stats', statsRouter);

// ─── Scraper Triggers ──────────────────────────────────────────────────────────
// Scrapes run server-side on a schedule; the manual trigger is for operators holding an API key.
// Both share one lock so a manual run never overlaps a scheduled one.
const triggerJobsChScrape = createExclusiveScrape('Jobs.ch', scrapeJobsCh);
scheduleJobsChScrape(process.env.JOBSCH_SCRAPE_CRON, triggerJobsChScrape);

app.post('/api/scrape/jobsch', requireApiKey, (_req, res) => {
    if (triggerJobsChScrape() === 'already-running') {
        res.status(409).json({ message: 'Jobs.ch scraper is already running.' });
        return;
    }
    console.log('\n🚀 Scrape triggered: Jobs.ch');
    res.json({ message: 'Jobs.ch scraper started — check server logs for progress.' });
});

// ─── Start ──────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
    console.log(`
  ██████╗ ██╗    ██╗███╗   ███╗
  ██╔══██╗██║    ██║████╗ ████║
  ██║  ██║██║ █╗ ██║██╔████╔██║
  ██║  ██║██║███╗██║██║╚██╔╝██║
  ██████╔╝╚███╔███╔╝██║ ╚═╝ ██║
  ╚═════╝  ╚══╝╚══╝ ╚═╝     ╚═╝
  SwissDevMap API — running on :${PORT}
  `);
});

export default app;
