import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const assets = fileURLToPath(new URL('../frontend/static/', import.meta.url));
for (const file of readdirSync(assets, { recursive: true }).sort()) {
  if (file.endsWith('.js') || file.endsWith('.mjs')) {
    execFileSync(process.execPath, ['--check', join(assets, file)], { stdio: 'inherit' });
  }
}
