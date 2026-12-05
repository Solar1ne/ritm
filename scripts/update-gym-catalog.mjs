// Refresh the curated catalogue from the primary OpenStreetMap API.
import { readFile, writeFile } from 'node:fs/promises';
import { gymDetailsFromTags } from '../frontend/static/gym-details.js';

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4) {
  throw new Error('Usage: node scripts/update-gym-catalog.mjs INPUT.json NEW-OUTPUT.json');
}
const catalog = JSON.parse(await readFile(input, 'utf8'));
const ids = catalog.map(gym => gym.id);
if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !/^node\/[1-9]\d*$/.test(id))) {
  throw new Error('Expected unique OpenStreetMap node IDs');
}
const nodes = new Map();
for (let offset = 0; offset < ids.length; offset += 100) {
  const batch = ids.slice(offset, offset + 100).map(id => id.slice(5)).join(',');
  const response = await fetch('https://api.openstreetmap.org/api/0.6/nodes.json?nodes=' + batch, {
    headers: {'User-Agent':'Ritm-Gym-Catalog/1.0 (https://github.com/Solar1ne/ritm)'},
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('OpenStreetMap returned HTTP ' + response.status);
  for (const node of (await response.json()).elements) nodes.set(node.type + '/' + node.id, node);
}
const result = catalog.map(({id, city, country}) => {
  const node = nodes.get(id);
  const tags = node?.tags;
  if (!city || !country || !Number.isFinite(node?.lat) || !Number.isFinite(node?.lon) ||
      !tags?.name?.trim() || tags.leisure !== 'fitness_centre' || ['no','private'].includes(tags.access)) {
    throw new Error('Review https://www.openstreetmap.org/' + id);
  }
  const gym = {id, name:tags.name.trim(), city, country, lat:node.lat, lon:node.lon, source:'https://www.openstreetmap.org/' + id};
  const street = tags['addr:street'] || tags['addr:place'];
  const address = tags['addr:full'] || (street && [street, tags['addr:housenumber']].filter(Boolean).join(', '));
  if (address) gym.address = address;
  return { ...gym, ...gymDetailsFromTags(tags) };
});
await writeFile(output, JSON.stringify(result, null, 2) + '\n', {flag:'wx'});
console.log(result.length + ' venues verified');
