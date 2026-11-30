import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const marker = 'node_modules/.wf-installed-sha256';
const h = createHash('sha256').update(readFileSync('package-lock.json')).digest('hex');
if (process.argv.includes('--mark')) { writeFileSync(marker, h); process.exit(0); }
process.exit(existsSync(marker) && existsSync('node_modules/.bin/vite.cmd') && readFileSync(marker, 'utf8') === h ? 0 : 1);
