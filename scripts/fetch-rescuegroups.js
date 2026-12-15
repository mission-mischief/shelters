// Rescue Groups API — https://rescuegroups.org/services/
// Requires API key stored as RESCUEGROUPS_API_KEY in GitHub Actions secrets
import fetch from 'node-fetch';
import fs from 'fs';

const API_KEY = process.env.RESCUEGROUPS_API_KEY;
const BASE = 'https://api.rescuegroups.org/v5';

async function fetchAllOrgs() {
  const orgs = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const res = await fetch(`${BASE}/public/orgs?limit=100&page=${page}`, {
      headers: { 'Authorization': API_KEY, 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    totalPages = data.meta?.pages || 1;
    orgs.push(...(data.data || []));
    console.log(`Fetched page ${page}/${totalPages}`);
    page++;
    await new Promise(r => setTimeout(r, 200));
  }
  return orgs;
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

async function fetchRescueGroups() {
  const orgs = await fetchAllOrgs();
  const shelters = [];

  for (let i = 0; i < orgs.length; i++) {
    const org = orgs[i];
    const attrs = org.attributes || {};
    const { lat, lng } = await geocodeAddress(
      attrs.streetAddress || '',
      attrs.city || '',
      attrs.state || '',
      attrs.postalcode || ''
    );

    const city = (attrs.city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const state = (attrs.state || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    shelters.push({
      id: `rg_${state}_${city}_${org.id}`,
      name: attrs.name || 'Unknown Shelter',
      type: 'shelter',
      address: attrs.streetAddress || '',
      city: attrs.city || '',
      state: attrs.state || '',
      zip: attrs.postalcode || '',
      lat,
      lng,
      website: attrs.url || null,
      phone: attrs.phone || null,
      hasEvents: false,
      sourceId: `rg:${org.id}`,
      source: 'rescuegroups',
      lastUpdated: new Date().toISOString().split('T')[0]
    });

    if (i % 100 === 0) console.log(`Geocoded ${i}/${orgs.length}`);
    await new Promise(r => setTimeout(r, 200));
  }

  const withCoords = shelters.filter(s => s.lat && s.lng);
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync('data/rescuegroups-shelters.json', JSON.stringify(withCoords, null, 2));
  console.log(`Written ${withCoords.length} shelters to data/rescuegroups-shelters.json`);
}

fetchRescueGroups().catch(console.error);
