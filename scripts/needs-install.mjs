// Sai com 0 se node_modules está em dia com package-lock.json (evita reinstalar a cada início); 1 = instalar.
import { statSync } from 'node:fs';
try {
  const lock = statSync('package-lock.json').mtimeMs, installed = statSync('node_modules/.package-lock.json').mtimeMs;
  process.exit(installed >= lock ? 0 : 1);
} catch { process.exit(1); }
