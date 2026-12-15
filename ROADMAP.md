# missionmischief-shelters — Repo Roadmap & Handoff Notes

## What This Repo Is

Standalone data repo for Mission Mischief.
Collects every animal shelter and rescue organization in the USA from multiple sources,
deduplicates and merges, stores as flat JSON, serves via GitHub Pages at zero cost.

Fetch URL:
```
https://mission-mischief.github.io/data/shelters.json
```

---

## Repo Structure

```
missionmischief-shelters/
├── data/
│   ├── shelters.json                  ← merged output (committed)
│   ├── irs-shelters.json              ← per-source cache (gitignored or committed)
│   ├── osm-shelters.json
│   ├── overture-shelters.json
│   └── rescuegroups-shelters.json
├── scripts/
│   ├── fetch-osm.js                   ← OpenStreetMap (no key needed)
│   ├── fetch-irs.js                   ← IRS EO BMF (no key needed)
│   ├── fetch-overture.js              ← Overture Maps (no key needed)
│   ├── fetch-rescuegroups.js          ← Rescue Groups (waiting on API key)
│   └── merge.js                       ← field-level merge of all sources
├── .github/
│   └── workflows/
│       └── refresh.yml
└── ROADMAP.md
```

---

## Data Sources

| Source | What it adds | Key needed | Status |
|---|---|---|---|
| IRS EO BMF (NTEE D-codes) | Trust anchor — verified active 501(c)(3) nonprofits with EIN | No | ✅ Ready |
| Overture Maps (places layer) | Coordinates, website, phone for ~13k US animal orgs | No | ✅ Ready |
| OpenStreetMap (`amenity=animal_shelter`) | Community-tagged shelters with coordinates | No | ✅ Ready |
| Rescue Groups API | Active rescues, many not 501(c)(3) registered | Yes | ⏳ Waiting on key |
| Petfinder API | Largest pet-specific database | Yes | ❌ Developer portal down |

### Source Tracking

| Source | Last Checked | Pace | Status |
|---|---|---|---|
| IRS EO BMF | — | Monthly (when IRS publishes) | Pending automation |
| Overture Maps | — | Quarterly | Pending automation |
| OpenStreetMap | — | Monthly | Pending automation |
| Rescue Groups | — | Weekly | Waiting on API key |

---

## Merge Strategy

Merge is field-level, not last-source-wins. Each field takes the best available value.

**Base:** Overture Maps (~13k records with coordinates, website, phone)
**Trust signal:** IRS match adds `irsVerified: true` and `ein` field
**Coordinate fallback:** OSM fills lat/lng where Overture is missing
**Addendum:** IRS-only records (verified nonprofits not yet in Overture) appended after
**Future addendum:** Rescue Groups non-501(c)(3) rescues appended last

### Matching Logic

Records are matched across sources using three keys, tried in order:
1. **Slug+zip key** — legal suffixes (Inc, LLC, Corp, etc.) stripped, name normalized, matched against zip5. Most reliable — catches name variations across sources
2. **Name key** — `normalized_name|STATE` — catches records missing zip codes
3. **Address key** — `house_number|zip5|STATE` — catches name variations at the same physical address

### Current Results (as of first run)

| Metric | Count | % |
|---|---|---|
| Total shelters | 22,377 | — |
| IRS verified | 10,797 | 48% |
| With website | 10,854 | 49% |
| With phone | 12,311 | 55% |
| Multi-source enriched | 1,929 | — |
| IRS only (not in Overture) | 9,435 | — |

---

## Accuracy Assessment

**What you can trust:**
- `irsVerified: true` records are confirmed active 501(c)(3) nonprofits — EIN is valid, STATUS=01, not a private foundation
- Coordinates from Overture are GPS-accurate (sourced from Meta/Microsoft/TomTom)
- IRS geocoded coordinates are Census API matches — generally accurate to street level

**Known limitations:**
- **Name matching misses ~90% of cross-source duplicates** — "Franklin County Animal Shelter Inc" and "Franklin County Animal Shelter" won't match. Address key catches many of these but not all
- **Some Overture records are not shelters** — kennels, boarding facilities, and vet clinics can appear in the animal shelter category. The `irsVerified` flag helps filter these out on the consumer side
- **IRS data lags reality by months** — an org revoked in October may still appear as active until the next BMF publish
- **Overture is quarterly** — a shelter that opened or closed recently may not reflect current status
- **~9,435 IRS-only records have no website/phone** — these will be enriched when Rescue Groups key arrives
- **Geocoding failure rate ~8%** — 922 of 11,541 IRS records had addresses the Census API couldn't match (PO boxes that slipped through, incomplete addresses, etc.)

**Recommended consumer-side filter for highest quality subset:**
```js
shelters.filter(s => s.irsVerified && s.lat && s.lng)
// Returns ~10,783 verified nonprofits with coordinates
```

---

## Scripts

### fetch-osm.js
- Queries Overpass API for all `amenity=animal_shelter` nodes/ways in the US
- Already has coordinates — no geocoding needed
- Free, no key
- Run: `node scripts/fetch-osm.js` *(~2 min)*

### fetch-irs.js
- Downloads IRS EO BMF across 4 regional files (eo1–eo4.csv)
- Filters ~42,000 D-category orgs to ~11,500 using:
  - **STATUS = 01** — active unconditional exemption only
  - **FOUNDATION ≠ 02/03/04** — excludes private foundations
  - **No PO Boxes** — drops non-physical entries
  - **Keyword keep** — name must contain: `SHELTER`, `HUMANE`, `SPCA`, `RESCUE`, `ANIMAL CONTROL`, `ANIMAL CARE`, `ANIMAL SERVICES`, `ADOPTION`, or `SANCTUARY`
  - **Keyword drop** — name must not contain: `WILDLIFE`, `EQUINE`, `HORSE`, `BIRD`, `RAPTOR`, `MARINE`, `ALLIANCE`, `COALITION`, `FUND`, `FOUNDATION`, or `FRIENDS OF`
- Geocodes via Census API with resume support — saves every 100 records, safe to interrupt
- Run: `node scripts/fetch-irs.js` *(~40 min first run, faster on resume)*

### fetch-overture.js
- Queries Overture Maps S3 Parquet directly via DuckDB — no full download
- Filters to animal shelter taxonomy categories, US only
- Already has coordinates, website, phone
- Check latest release version at: `https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`
- Run: `node scripts/fetch-overture.js` *(~5 min)*

### fetch-rescuegroups.js
- Requires `RESCUEGROUPS_API_KEY` env var
- Paginates all US orgs, geocodes via Census API
- Run: `node scripts/fetch-rescuegroups.js` *(once key arrives)*

### merge.js
- Overture as base, IRS as trust signal, OSM as coordinate fallback
- Matches on name+state then address (house number + zip5 + state)
- Appends IRS-only and RescueGroups-only records after
- Run: `node scripts/merge.js` *(~5 sec)*

---

## GitHub Action — .github/workflows/refresh.yml

Runs every Monday 6AM UTC. Uses `actions/cache` to persist per-source JSON files
between runs so geocoding only processes new/changed records — not the full dataset.

The cache key is OS-based and restores on every run. IRS resume logic handles
incremental geocoding automatically when the cache is restored.

Rescue Groups step is skipped automatically if `RESCUEGROUPS_API_KEY` secret is not set.

---

## package.json Scripts

```
npm run fetch:osm       — fetch OpenStreetMap only
npm run fetch:irs       — fetch IRS EO BMF only
npm run fetch:overture  — fetch Overture Maps only
npm run fetch:rg        — fetch Rescue Groups only
npm run merge           — merge all available source files
npm run fetch           — fetch OSM + IRS + Overture then merge
```

---

## GitHub Pages Setup

1. Repo Settings → Pages → Deploy from branch → main → /root
2. Add `.nojekyll` file at root
3. Add `_config.yml`: `plugins: []`
4. Live at: `https://mission-mischief.github.io/data/shelters.json`

---

## Important Notes

- IRS geocoding takes ~40 min first run — subsequent runs are fast due to resume/cache
- Overture version tag needs updating quarterly — check S3 bucket URL in fetch-overture.js
- Census geocoder is free but slow — 200ms pause between calls is intentional
- GitHub Actions cache expires after 7 days of no use — first run after expiry will re-geocode
- GitHub Actions job timeout is set to 120 minutes — sufficient for all sources sequentially

---

## First Run Checklist

- [x] Create repo on GitHub
- [ ] `npm install`
- [ ] `npm run fetch:osm`
- [ ] `npm run fetch:irs` *(slow — ~40 min)*
- [ ] `npm run fetch:overture`
- [ ] `npm run merge`
- [ ] Commit and push `data/shelters.json`
- [ ] Enable GitHub Pages
- [ ] Add `.nojekyll` and `_config.yml`
- [ ] Add GitHub Action workflow
- [ ] Confirm live at GitHub Pages URL
- [ ] Add `RESCUEGROUPS_API_KEY` secret when key arrives

---

## Status

- [x] Initial data seeded (IRS + OSM + Overture)
- [ ] GitHub Action running
- [ ] GitHub Pages live
- [ ] Rescue Groups API key received and added
