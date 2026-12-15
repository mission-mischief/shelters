import fetch from 'node-fetch';
import fs from 'fs';
import { createReadStream } from 'fs';
import { createInterface } from 'readline';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';

// IRS splits US data across 4 files; eo_xx.csv is foreign orgs only
const BMF_FILES = ['eo1.csv', 'eo2.csv', 'eo3.csv', 'eo4.csv'].map(
  f => `https://www.irs.gov/pub/irs-soi/${f}`
);

const US_STATES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY','DC','PR','VI','GU','AS','MP'
]);

async function downloadBMF() {
  for (let i = 0; i < BMF_FILES.length; i++) {
    const url = BMF_FILES[i];
    const file = `data/eo_bmf_${i + 1}.csv`;
    console.log(`Downloading ${url}...`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`IRS BMF download failed: ${res.status} ${url}`);
    await pipeline(res.body, createWriteStream(file));
    console.log(`Saved ${file}`);
  }
}

async function parseFile(filePath, shelters) {
  const rl = createInterface({ input: createReadStream(filePath) });
  let headers = null;

  for await (const line of rl) {
    if (!line.trim()) continue;
    const cols = line.split(',');
    if (!headers) { headers = cols.map(h => h.trim().toUpperCase()); continue; }

    const row = Object.fromEntries(headers.map((h, idx) => [h, (cols[idx] || '').trim()]));
    const ntee = (row['NTEE_CD'] || '').toUpperCase();
    const state = (row['STATE'] || '').trim().toUpperCase();

    if (!US_STATES.has(state)) continue;
    if (!ntee.startsWith('D')) continue;

    // 1. Active orgs only (STATUS 01 = unconditional exemption)
    if (row['STATUS'] !== '01') continue;

    // 2. Exclude private foundations (FOUNDATION 02-04); keep 15, 16 (public charities)
    const foundation = row['FOUNDATION'] || '';
    if (['02','03','04'].includes(foundation)) continue;

    // 3. Exclude PO Boxes — likely foster networks or fundraising chapters, not physical shelters
    const street = (row['STREET'] || '').toUpperCase();
    if (/^P[\.\s]?O[\.\s]?\s*BOX/i.test(street)) continue;

    // 4. Keyword filter on name
    const name = (row['NAME'] || '').toUpperCase();
    const KEEP = /SHELTER|HUMANE|SPCA|RESCUE|ANIMAL CONTROL|ANIMAL CARE|ANIMAL SERVICES|ADOPTION|SANCTUARY/;
    const DROP = /WILDLIFE|EQUINE|HORSE|\bBIRD\b|RAPTOR|MARINE|\bALLIANCE\b|\bCOALITION\b|\bFUND\b|\bFOUNDATION\b|FRIENDS OF/;
    if (!KEEP.test(name)) continue;
    if (DROP.test(name)) continue;

    const stateSlug = state.toLowerCase();
    const citySlug = (row['CITY'] || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    shelters.push({
      id: `irs_${stateSlug}_${citySlug}_${row['EIN']}`,
      name: row['NAME'] || 'Unknown Shelter',
      type: 'shelter',
      address: row['STREET'] || '',
      city: row['CITY'] || '',
      state,
      zip: (row['ZIP'] || '').substring(0, 5),
      lat: null,
      lng: null,
      website: null,
      phone: null,
      hasEvents: false,
      sourceId: `irs:${row['EIN']}`,
      source: 'irs',
      lastUpdated: new Date().toISOString().split('T')[0]
    });
  }
}

async function parseBMF() {
  const shelters = [];
  for (let i = 0; i < BMF_FILES.length; i++) {
    await parseFile(`data/eo_bmf_${i + 1}.csv`, shelters);
    console.log(`Parsed eo_bmf_${i + 1}.csv — ${shelters.length} animal orgs so far`);
  }
  return shelters;
}

async function geocodeAddress(address, city, state, zip) {
  try {
    const full = `${address}, ${city}, ${state} ${zip}`;
    const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(full)}&benchmark=2020&format=json`;
    const res = await fetch(url);
    const data = await res.json();
    const match = data.result?.addressMatches?.[0];
    if (match) return { lat: parseFloat(match.coordinates.y), lng: parseFloat(match.coordinates.x) };
  } catch (e) {}
  return { lat: null, lng: null };
}

async function fetchIRS() {
  fs.mkdirSync('data', { recursive: true });

  // Skip download if BMF files already exist (resume after interruption)
  const bmfExists = fs.existsSync('data/eo_bmf_1.csv');
  if (!bmfExists) await downloadBMF();
  else console.log('BMF files already present, skipping download.');

  const shelters = await parseBMF();
  console.log(`Found ${shelters.length} shelters after filtering (from ~42,000 D-category orgs)`);

  // Load already-geocoded records to skip them
  const doneMap = new Map();
  if (fs.existsSync('data/irs-shelters.json')) {
    const existing = JSON.parse(fs.readFileSync('data/irs-shelters.json', 'utf8'));
    for (const s of existing) doneMap.set(s.sourceId, s);
    console.log(`Resuming — ${doneMap.size} already geocoded, skipping those.`);
  }

  for (let i = 0; i < shelters.length; i++) {
    const s = shelters[i];
    if (doneMap.has(s.sourceId)) {
      const cached = doneMap.get(s.sourceId);
      s.lat = cached.lat;
      s.lng = cached.lng;
      continue;
    }
    const { lat, lng } = await geocodeAddress(s.address, s.city, s.state, s.zip);
    s.lat = lat;
    s.lng = lng;
    if (i % 100 === 0) {
      console.log(`Geocoded ${i}/${shelters.length}`);
      // Save progress every 100 so interruptions don't lose work
      const soFar = shelters.slice(0, i + 1).filter(s => s.lat && s.lng);
      fs.writeFileSync('data/irs-shelters.json', JSON.stringify(soFar, null, 2));
    }
    await new Promise(r => setTimeout(r, 200));
  }

  const withCoords = shelters.filter(s => s.lat && s.lng);
  fs.writeFileSync('data/irs-shelters.json', JSON.stringify(withCoords, null, 2));
  console.log(`Written ${withCoords.length} shelters to data/irs-shelters.json`);

  for (let i = 0; i < BMF_FILES.length; i++) {
    const f = `data/eo_bmf_${i + 1}.csv`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

fetchIRS().catch(console.error);
