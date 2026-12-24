// replay.mjs — check that a saved run still renders without any network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, 'cache', (process.argv[2] || 'demo-household') + '.json');
if (!fs.existsSync(file)) {
  console.log('no cache yet at demo/cache/' + path.basename(file) + ' — run demo/record.mjs with a key first');
  process.exit(0);
}
const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log('cached run from ' + cache.at + ', Rs ' + cache.monthlyTotal + ' a month, ' + Object.keys(cache.explanations).length + ' plain lines');
