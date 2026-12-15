// Overture Maps Places — free, no key, open data by Meta/Amazon/Microsoft/TomTom
// Queries the places layer directly from S3 via DuckDB — no full dataset download needed
// Overture release: https://overturemaps.org/download/
import duckdb from 'duckdb';
import fs from 'fs';

// Latest Overture release path on S3 (update version tag quarterly)
// Check latest release: list S3 bucket at
// https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/
const OVERTURE_VERSION = '2026-11-18.0';
const S3_PATH = `s3://overturemaps-us-west-2/release/${OVERTURE_VERSION}/theme=places/type=place/*`;

const ANIMAL_CATEGORIES = [
  'animal_shelter',
  'animal_rescue',
  'humane_society',
  'pet_adoption',
  'spca',
  'animal_control',
  'animal_sanctuary',
];

// Names that indicate boarding/grooming/vet businesses — not shelters or rescues
const DROP_NAME_RE = /\b(boarding|kennel|grooming|groomers?|groomer|pet hotel|daycare|day care|veterinar|vet clinic|vet hospital|animal hospital|animal clinic|pet shop|pet store|pet supply|pet supplies|pet sitting|pet sitter|dog training|dog trainer|obedience|doggy daycare|doggy day care|cattery|aquarium|zoo|wildlife center|wildlife centre|wildlife rehab|wildlife rehabilitation|taxidermy|feed store|farm supply|tack shop)\b/i;

function runQuery(db, sql) {
  return new Promise((resolve, reject) => {
    db.all(sql, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

async function fetchOverture() {
  fs.mkdirSync('data', { recursive: true });

  const db = new duckdb.Database(':memory:');

  console.log('Installing DuckDB extensions...');
  await runQuery(db, `INSTALL httpfs; LOAD httpfs;`);
  await runQuery(db, `INSTALL spatial; LOAD spatial;`);
  await runQuery(db, `SET s3_region='us-west-2';`);

  console.log('Querying Overture Maps places (US animal shelters)...');

  const categoryFilter = ANIMAL_CATEGORIES
    .map(c => `taxonomy.primary = '${c}' OR basic_category = '${c}'`)
    .join(' OR ');

  const sql = `
    SELECT
      id,
      names.primary                                    AS name,
      taxonomy.primary                                 AS category,
      addresses[1].freeform                            AS address,
      addresses[1].locality                            AS city,
      addresses[1].region                              AS state,
      addresses[1].postcode                            AS zip,
      addresses[1].country                             AS country,
      ST_X(geometry)                                   AS lng,
      ST_Y(geometry)                                   AS lat,
      websites[1]                                      AS website,
      phones[1]                                        AS phone,
      operating_status
    FROM read_parquet('${S3_PATH}', hive_partitioning=1)
    WHERE (${categoryFilter})
      AND addresses[1].country = 'US'
  `;

  let rows;
  try {
    rows = await runQuery(db, sql);
  } catch (err) {
    console.error('Query failed:', err.message);
    console.log('\nTip: Check the latest Overture release version at:');
    console.log('https://github.com/OvertureMaps/data/blob/main/README.md');
    console.log(`Current version set to: ${OVERTURE_VERSION}`);
    process.exit(1);
  }

  console.log(`Found ${rows.length} places from Overture Maps`);

  const shelters = rows
    .filter(r => r.state && r.lat && r.lng)
    .filter(r => !DROP_NAME_RE.test(r.name || ''))
    .map(r => {
      // Normalize state: strip 'US-' prefix if present
      const state = (r.state || '').toUpperCase().replace(/^US-/, '');
      const city = (r.city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      // Null out Google Maps short URLs — not real websites
      const website = (r.website && !r.website.includes('maps.app.goo.gl')) ? r.website : null;
      return {
        id: `overture_${state.toLowerCase()}_${city}_${r.id}`,
        name: r.name || 'Unknown Shelter',
        type: 'shelter',
        address: r.address || '',
        city: r.city || '',
        state,
        zip: r.zip || '',
        lat: parseFloat(r.lat),
        lng: parseFloat(r.lng),
        website,
        phone: r.phone || null,
        hasEvents: false,
        sourceId: `overture:${r.id}`,
        source: 'overture',
        lastUpdated: new Date().toISOString().split('T')[0]
      };
    });

  fs.writeFileSync('data/overture-shelters.json', JSON.stringify(shelters, null, 2));
  console.log(`Written ${shelters.length} shelters to data/overture-shelters.json`);

  db.close();
}

fetchOverture().catch(console.error);
