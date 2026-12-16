# missionmischief-shelters

A free, open dataset of every animal shelter and rescue organization in the United States. Refreshed weekly via GitHub Actions and served as flat JSON via GitHub Pages at zero cost.

**Live data endpoint:**
```
https://mission-mischief.github.io/shelters/data/shelters.json
```

## Dataset

~23,700 US animal shelters and rescue organizations, merged from four independent sources:

| Field | Description |
|---|---|
| `id` | Unique stable identifier |
| `name` | Organization name |
| `address` / `city` / `state` / `zip` | Physical location |
| `lat` / `lng` | Coordinates |
| `website` | Organization website |
| `phone` | Contact phone |
| `irsVerified` | `true` if confirmed active 501(c)(3) nonprofit |
| `ein` | IRS Employer Identification Number (if verified) |
| `sourceIds` | Source record IDs for traceability |
| `lastUpdated` | Date record was last refreshed |

**Recommended filter for highest-quality subset:**
```js
shelters.filter(s => s.irsVerified && s.lat && s.lng)
// ~10,800 verified nonprofits with confirmed coordinates
```

## Data Sources & Credits

This dataset is compiled from the following open data sources. Use of this dataset requires compliance with each source's terms.

### IRS Exempt Organizations Business Master File (EO BMF)
- **Provider:** US Internal Revenue Service
- **URL:** https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf
- **License:** US Government open data — public domain
- **Usage:** Filtered to active 501(c)(3) nonprofits with NTEE D-category codes (Animal-Related). Provides EIN, name, and address. Used as the trust anchor for `irsVerified` flag.

### Overture Maps Foundation
- **Provider:** Overture Maps Foundation (Meta, Microsoft, Amazon, TomTom)
- **URL:** https://overturemaps.org
- **License:** [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/)
- **Usage:** Places layer filtered to animal shelter taxonomy. Provides coordinates, website, and phone. Used as the base layer for the merged dataset.

### OpenStreetMap
- **Provider:** OpenStreetMap contributors
- **URL:** https://www.openstreetmap.org
- **License:** [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/)
- **Credit required:** © OpenStreetMap contributors
- **Usage:** `amenity=animal_shelter` nodes and ways in the US. Provides coordinates as a fallback where Overture data is unavailable.

### RescueGroups.org
- **Provider:** RescueGroups.org
- **URL:** https://rescuegroups.org
- **License:** Data provided via API under [RescueGroups.org Terms of Service](https://rescuegroups.org/terms-of-service/)
- **Usage:** Public organization search API. Provides active rescue organizations, many of which are not 501(c)(3) registered. Provides website and phone enrichment.

## License

The **code** in this repository (scripts, workflow) is licensed under the [MIT License](LICENSE) — © 2026 Loyal9 LLC.

The **data** (`data/shelters.json`) is a compilation of the sources above. Your use of the data is subject to the licenses of each upstream source, in particular:
- OpenStreetMap data requires attribution: **© OpenStreetMap contributors**
- Overture Maps data is under CDLA Permissive 2.0
- RescueGroups.org data is subject to their Terms of Service

## Refresh Schedule

Data is automatically refreshed every Monday at 6AM UTC via GitHub Actions.
