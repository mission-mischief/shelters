import fs from 'fs';

const US_STATES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY','DC','PR','VI','GU','AS','MP'
]);

const LEGAL_SUFFIXES = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|nfp|npc|nonprofit|non-profit|dba|assoc|assn|association|trust|society)\b/gi;

const DROP_NAME_RE = /\b(boarding|kennel|grooming|groomers?|groomer|pet hotel|daycare|day care|veterinar|vet clinic|vet hospital|animal hospital|animal clinic|pet shop|pet store|pet supply|pet supplies|pet sitting|pet sitter|dog training|dog trainer|obedience|doggy daycare|doggy day care|cattery|aquarium|zoo|wildlife center|wildlife centre|wildlife rehab|wildlife rehabilitation|taxidermy|feed store|farm supply|tack shop)\b/i;

function slugName(s) {
  return (s || '')
    .toLowerCase()
    .replace(LEGAL_SUFFIXES, '')  // strip legal suffixes
    .replace(/[^a-z0-9]/g, '')    // strip punctuation/spaces
    .trim();
}

function normalize(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function nameKey(r) {
  return `${normalize(r.name)}|${(r.state || '').toUpperCase()}`;
}

// Primary match key: slug name + zip5 (catches Inc/LLC variations, zip+4 suffixes)
function slugZipKey(r) {
  const slug = slugName(r.name);
  const zip5 = (r.zip || '').substring(0, 5);
  if (!slug || !zip5) return null;
  return `${slug}|${zip5}`;
}

function addrKey(r) {
  // Fallback: house number + zip5 + state
  const houseNum = (r.address || '').match(/^\d+/);
  const zip5 = (r.zip || '').substring(0, 5);
  if (!houseNum || !zip5) return null;
  return `${houseNum[0]}|${zip5}|${(r.state || '').toUpperCase()}`;
}

function loadJSON(file) {
  if (!fs.existsSync(file)) { console.log(`Skipping missing: ${file}`); return []; }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Loaded ${data.length} from ${file}`);
  return data;
}

function findMatch(bySlugZip, byName, byAddr, record) {
  const sk = slugZipKey(record);
  const ak = addrKey(record);
  return (sk ? bySlugZip.get(sk) : null)
      || byName.get(nameKey(record))
      || (ak ? byAddr.get(ak) : null)
      || null;
}

function merge() {
  const irsRecords      = loadJSON('data/irs-shelters.json');
  const osmRecords      = loadJSON('data/osm-shelters.json');
  const overtureRecords = loadJSON('data/overture-shelters.json');
  const rgRecords       = loadJSON('data/rescuegroups-shelters.json');

  // Build lookup maps for each source
  const irsBySlugZip = new Map(irsRecords.map(r => [slugZipKey(r), r]).filter(([k]) => k));
  const irsByName    = new Map(irsRecords.map(r => [nameKey(r), r]));
  const irsByAddr    = new Map(irsRecords.map(r => [addrKey(r), r]).filter(([k]) => k));
  const osmBySlugZip = new Map(osmRecords.map(r => [slugZipKey(r), r]).filter(([k]) => k));
  const osmByName    = new Map(osmRecords.map(r => [nameKey(r), r]));
  const osmByAddr    = new Map(osmRecords.map(r => [addrKey(r), r]).filter(([k]) => k));
  const rgBySlugZip  = new Map(rgRecords.map(r => [slugZipKey(r), r]).filter(([k]) => k));
  const rgByName     = new Map(rgRecords.map(r => [nameKey(r), r]));
  const rgByAddr     = new Map(rgRecords.map(r => [addrKey(r), r]).filter(([k]) => k));

  // Track which IRS/RG records got matched so we can append unmatched ones
  const matchedIrsIds = new Set();
  const matchedRgIds  = new Set();

  // 1. Overture as base — enrich with IRS (trust signal + address), OSM, RescueGroups
  const merged = overtureRecords
    .filter(r => US_STATES.has((r.state || '').toUpperCase()))
    .filter(r => !DROP_NAME_RE.test(r.name || ''))
    .map(r => {
      const irsMatch = findMatch(irsBySlugZip, irsByName, irsByAddr, r);
      const osmMatch = findMatch(osmBySlugZip, osmByName, osmByAddr, r);
      const rgMatch  = findMatch(rgBySlugZip, rgByName, rgByAddr, r);

      if (irsMatch) matchedIrsIds.add(irsMatch.sourceId);
      if (rgMatch)  matchedRgIds.add(rgMatch.sourceId);

      const sourceIds = [r.sourceId];
      if (irsMatch) sourceIds.push(irsMatch.sourceId);
      if (osmMatch) sourceIds.push(osmMatch.sourceId);
      if (rgMatch)  sourceIds.push(rgMatch.sourceId);

      return {
        id: r.id,
        name: r.name,
        type: 'shelter',
        address:    r.address || irsMatch?.address || osmMatch?.address || '',
        city:       r.city    || irsMatch?.city    || '',
        state:      (r.state  || irsMatch?.state   || '').toUpperCase().replace(/^US-/, ''),
        zip:        r.zip     || irsMatch?.zip      || '',
        lat:        r.lat     ?? osmMatch?.lat      ?? irsMatch?.lat  ?? null,
        lng:        r.lng     ?? osmMatch?.lng      ?? irsMatch?.lng  ?? null,
        website:    r.website || rgMatch?.website   || null,
        phone:      r.phone   || rgMatch?.phone     || null,
        hasEvents:  false,
        irsVerified: !!irsMatch,
        ein:        irsMatch ? irsMatch.sourceId.replace('irs:', '') : null,
        sourceIds,
        lastUpdated: r.lastUpdated
      };
    });

  // 2. Append IRS records that had no Overture match — these are real verified nonprofits
  //    just not yet in Overture's dataset. Use title case for names.
  let irsOnlyCount = 0;
  for (const irs of irsRecords) {
    if (matchedIrsIds.has(irs.sourceId)) continue;
    if (!US_STATES.has((irs.state || '').toUpperCase())) continue;

    const osmMatch = findMatch(osmBySlugZip, osmByName, osmByAddr, irs);
    const rgMatch  = findMatch(rgBySlugZip, rgByName, rgByAddr, irs);
    if (osmMatch) matchedRgIds.add(osmMatch.sourceId);
    if (rgMatch)  matchedRgIds.add(rgMatch.sourceId);

    const name = irs.name.replace(/\w\S*/g, w =>
      w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    );

    merged.push({
      id: irs.id,
      name,
      type: 'shelter',
      address:  irs.address,
      city:     irs.city,
      state:    irs.state,
      zip:      irs.zip,
      lat:      irs.lat  ?? osmMatch?.lat  ?? null,
      lng:      irs.lng  ?? osmMatch?.lng  ?? null,
      website:  rgMatch?.website || null,
      phone:    rgMatch?.phone   || null,
      hasEvents: false,
      irsVerified: true,
      ein: irs.sourceId.replace('irs:', ''),
      sourceIds: [irs.sourceId, osmMatch?.sourceId, rgMatch?.sourceId].filter(Boolean),
      lastUpdated: irs.lastUpdated
    });
    irsOnlyCount++;
  }

  // 3. Append RescueGroups records not matched to anything
  let rgOnlyCount = 0;
  for (const rg of rgRecords) {
    if (matchedRgIds.has(rg.sourceId)) continue;
    merged.push({ ...rg, irsVerified: false, ein: null, sourceIds: [rg.sourceId] });
    rgOnlyCount++;
  }

  // Stats
  const withWebsite   = merged.filter(r => r.website).length;
  const withPhone     = merged.filter(r => r.phone).length;
  const irsVerified   = merged.filter(r => r.irsVerified).length;
  const multiSource   = merged.filter(r => r.sourceIds?.length > 1).length;

  console.log(`\n--- Merge Results ---`);
  console.log(`Total shelters:        ${merged.length}`);
  console.log(`IRS verified:          ${irsVerified} (${Math.round(irsVerified / merged.length * 100)}%)`);
  console.log(`With website:          ${withWebsite} (${Math.round(withWebsite / merged.length * 100)}%)`);
  console.log(`With phone:            ${withPhone} (${Math.round(withPhone / merged.length * 100)}%)`);
  console.log(`Multi-source:          ${multiSource}`);
  console.log(`IRS only (no Overture):${irsOnlyCount}`);
  console.log(`RescueGroups only:     ${rgOnlyCount}`);

  fs.writeFileSync('data/shelters.json', JSON.stringify(merged, null, 2));
  console.log(`\nWritten ${merged.length} shelters → data/shelters.json`);
}

merge();
