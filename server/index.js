import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSeeded } from './db.js';
import { core } from './routes/core.js';
import { money } from './routes/money.js';
import { ops } from './routes/ops.js';
import { insight } from './routes/insight.js';
import { agentsRouter } from './routes/agents.js';
import { publicSite } from './routes/publicsite.js';
import { intake } from './routes/intake.js';
import { giving } from './routes/giving.js';
import { startRunner } from './lib/runner.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5174);

const app = express();
app.use(express.json({ limit: '2mb' }));

// Request log, quiet enough to leave on.
app.use((req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => console.log(`  ${req.method} ${req.originalUrl} → ${res.statusCode}`));
  }
  next();
});

app.use('/api', core, money, ops, insight, agentsRouter, publicSite, intake, giving);
app.get('/api/health', (req, res) => res.json({ ok: true, seeded: isSeeded() }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

// Serve the built client in production; in development Vite proxies /api here.
const dist = join(__dirname, '..', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(join(dist, 'index.html')));
}

if (!isSeeded()) {
  console.log('No grants found — seeding the demo portfolio.');
  const { seed } = await import('./seed.js');
  console.log('Seeded:', seed());
}

// Agent tasks advance on a timer so that watching one is watching work, not a
// spinner. One step per tick.
startRunner();

app.listen(PORT, () => console.log(`Grants API on http://localhost:${PORT}`));
