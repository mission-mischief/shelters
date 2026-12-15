import fetch from 'node-fetch';
import fs from 'fs';

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

const QUERY = `
[out:json][timeout:120];
(
  node["amenity"="animal_shelter"]["addr:country"="US"];
  way["amenity"="animal_shelter"]["addr:country"="US"];
  node["amenity"="animal_shelter"]["addr:state"];
  way["amenity"="animal_shelter"]["addr:state"];
);
out center;
`;

async function fetchOSM() {
  console.log('Fetching from OpenStreetMap Overpass API...');
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    body: `data=${encodeURIComponent(QUERY)}`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  const data = await res.json();
  const elements = data.elements || [];

  const shelters = elements
    .filter(el => el.tags?.['addr:state'])
    .map((el, i) => {
      const tags = el.tags || {};
      const lat = el.lat ?? el.center?.lat ?? null;
      const lng = el.lon ?? el.center?.lon ?? null;
      const city = (tags['addr:city'] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const state = (tags['addr:state'] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return {
        id: `osm_${state}_${city}_${el.id}`,
        name: tags.name || 'Unknown Shelter',
        type: 'shelter',
        address: tags['addr:street'] ? `${tags['addr:housenumber'] || ''} ${tags['addr:street']}`.trim() : '',
        city: tags['addr:city'] || '',
        state: tags['addr:state'] || '',
        zip: tags['addr:postcode'] || '',
        lat,
        lng,
        website: tags.website || tags.url || null,
        phone: tags.phone || tags['contact:phone'] || null,
        hasEvents: false,
        sourceId: `osm:${el.id}`,
        source: 'osm',
        lastUpdated: new Date().toISOString().split('T')[0]
      };
    })
    .filter(s => s.lat && s.lng);

  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync('data/osm-shelters.json', JSON.stringify(shelters, null, 2));
  console.log(`Written ${shelters.length} shelters to data/osm-shelters.json`);
}

fetchOSM().catch(console.error);
