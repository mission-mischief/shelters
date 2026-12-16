// RescueGroups.org HTTP API v2
// Docs: https://userguide.rescuegroups.org/display/APIDG/HTTP+API
// Requires RESCUEGROUPS_API_KEY env var
import fetch from 'node-fetch';
import fs from 'fs';

const API_KEY = process.env.RESCUEGROUPS_API_KEY;
const API_URL = 'https://api.rescuegroups.org/http/v2.json';
const RESULT_LIMIT = 100;

const FIELDS = [
  'orgID', 'orgName', 'orgAddress', 'orgCity', 'orgState',
  'orgPostalcode', 'orgCountry', 'orgPhone', 'orgWebsiteUrl', 'orgType'
];

if (!API_KEY) {
  console.error('Missing RESCUEGROUPS_API_KEY env var');
  process.exit(1);
}

async function searchOrgs(resultStart) {
  const body = {
    apikey: API_KEY,
    objectType: 'orgs',
    objectAction: 'publicSearch',
    search: {
      resultStart: String(resultStart),
      resultLimit: String(RESULT_LIMIT),
      resultSort: 'orgID',
      resultOrder: 'asc',
      filters: [{ fieldName: 'orgID', operation: 'greaterthan', criteria: '0' }],
      filterProcessing: '1',
      fields: FIELDS
    }
  };

  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function fetchRescueGroups() {
  fs.mkdirSync('data', { recursive: true });

  const shelters = [];
  let resultStart = 0;
  let totalCount = null;

  console.log('Fetching orgs from RescueGroups...');

  do {
    const data = await searchOrgs(resultStart);

      if (data.status === 'error') {
      console.error('API error:', data.message);
      process.exit(1);
    }

    // First response tells us total count
    if (totalCount === null) {
      totalCount = parseInt(data.foundRows || 0, 10);
      console.log(`Total orgs: ${totalCount}`);
    }

    const records = Object.values(data.data || {});
    if (records.length === 0) break;

    for (const org of records) {
      const state = (org.orgState || '').toUpperCase();
      if (!state || org.orgCountry?.toLowerCase().includes('canada')) continue;

      const city = (org.orgCity || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const stateSlug = state.toLowerCase();

      shelters.push({
        id: `rg_${stateSlug}_${city}_${org.orgID}`,
        name: org.orgName || 'Unknown',
        type: 'shelter',
        address:  org.orgAddress   || '',
        city:     org.orgCity      || '',
        state,
        zip:      org.orgPostalcode || '',
        lat:      null,
        lng:      null,
        website:  org.orgWebsiteUrl || null,
        phone:    org.orgPhone      || null,
        hasEvents: false,
        sourceId: `rg:${org.orgID}`,
        source:   'rescuegroups',
        lastUpdated: new Date().toISOString().split('T')[0]
      });
    }

    console.log(`Fetched ${resultStart + records.length} / ${totalCount}`);
    resultStart += records.length;

    await new Promise(r => setTimeout(r, 250));
  } while (resultStart < totalCount);

  fs.writeFileSync('data/rescuegroups-shelters.json', JSON.stringify(shelters, null, 2));
  console.log(`Written ${shelters.length} orgs to data/rescuegroups-shelters.json`);
}

fetchRescueGroups().catch(console.error);
