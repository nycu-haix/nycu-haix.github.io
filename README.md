# NYCU Human-AI & Creative Computing (HAIX) Lab Website

This site is a Hugo website with a Homepage and People pages:
- Homepage sections: research areas, latest five publications, latest five news items, `Join & visit`
- Complete News archive: `/news/`, updated from the same spreadsheet feed
- Research page: `/research/`, with publications grouped by year and searchable
- People page: `/people/`, searchable by name, role and topic, with profile pages at `/people/<username>/`
- Manual people photos with local WebP assets and WebP placeholders
- Spreadsheet/CSV-driven people, news, publications, and research areas
- Lab branding and logo
- SEO-ready static rendering for homepage and people profile pages (`/people/<username>/`)

## Development location

Primary development checkout: `sky-mini:/Users/skyhong/Projects/nycu-haix.github.io`.
T3 project on sky-mini: `HAIX Lab Website`. GitHub Pages continues to deploy from `main`.

## Run locally

```bash
python3 scripts/sync_sheet.py --fetch --generate-og
hugo server
```

## SEO and static profile generation

To generate all SEO pages/data from current CSV files:

```bash
python3 scripts/sync_sheet.py --generate-og
```

To fetch latest Google Spreadsheet CSV first:

```bash
python3 scripts/sync_sheet.py --fetch --generate-og
```

Generated outputs:

- `content/people/*.md` (profile pages routed as `/people/<username>/`)
- `data/generated/*.json` (server-rendered homepage content)
- `static/og/*.webp` (people-specific OG images converted to WebP)

SEO coverage now includes:

- Unique `title` + `description` per page
- `og:*` + `twitter:*` tags per page (`og:image` uses local WebP assets)
- Canonical URLs per page
- `robots.txt` + `sitemap.xml`
- Structured data (`Organization`, `Person`, `ItemList`/`ScholarlyArticle`)

## Data source setup (Google Sheet or CSV)

Update:

`static/data/sources.json`

Current spreadsheet:

- `https://docs.google.com/spreadsheets/d/1_L3tFxWwN1jLGDb94X7ewO4VMo9p0q9jvubQ96vutUI/edit`
- Sheet tabs / `gid`:
  - `people` → `0`
  - `publications` → `313564106`
  - `news` → `1707205392`
  - `research` → `1173471225`

Recommended config for this project:

```json
{
  "peopleCsvUrl": "https://docs.google.com/spreadsheets/d/1_L3tFxWwN1jLGDb94X7ewO4VMo9p0q9jvubQ96vutUI/export?format=csv&gid=0",
  "publicationsCsvUrl": "https://docs.google.com/spreadsheets/d/1_L3tFxWwN1jLGDb94X7ewO4VMo9p0q9jvubQ96vutUI/export?format=csv&gid=313564106",
  "newsCsvUrl": "https://docs.google.com/spreadsheets/d/1_L3tFxWwN1jLGDb94X7ewO4VMo9p0q9jvubQ96vutUI/export?format=csv&gid=1707205392",
  "researchCsvUrl": "https://docs.google.com/spreadsheets/d/1_L3tFxWwN1jLGDb94X7ewO4VMo9p0q9jvubQ96vutUI/export?format=csv&gid=1173471225",
  "peopleLocalCsv": "/data/people.csv",
  "publicationsLocalCsv": "/data/publications.csv",
  "newsLocalCsv": "/data/news.csv",
  "researchLocalCsv": "/data/research.csv"
}
```

Pages are rendered from the saved data, then updated in the browser only when the live sheet differs. If the sheet is
unreachable or takes longer than 8 seconds, the saved copy stays and a notice offers to try again.
After editing a CSV under `static/data/` by hand, run `python3 scripts/sync_sheet.py` so the rendered pages match it.
The Google Sheet stays the source of truth: the live sheet and the weekly sync override hand edits to these files.

Important:
- Use `.../export?format=csv&gid=...` URLs, not `gviz` URLs.
- Keep row 1 as exact header names (for example `name`, `degree`, `year`, `title`, `authors`, `date`, `content`).
- Spreadsheet must be shared as viewable by the website runtime (for public site, usually "Anyone with the link can view").

## CSV columns

### People (`people.csv`)

Required:
- `name`

Recommended:
- `degree` (e.g., Master, PhD)
- `year` (cohort/admission year, e.g., 2024, 2025)
- `role`
- `email`
- `github`
- `orcid`
- `scholar` (Google Scholar URL)
- `website`
- `photo` (e.g., `/images/people/alice.webp`)
- `description`
- `tags` (people-defined tags for People filtering; separate multiple tags with `,`, `;`, `/`, `|`, `、`, or `，`)
- `username` (URL slug for modal route, e.g., `grace`)
- `profile_markdown` (popup content, supports new lines, headings `#`~`######`, links, lists, and images `![alt](url)`)

Photo fallback order:
1. `photo`
2. `/images/people/<username>.webp` when a matching local file exists
3. `/images/people/people-placeholder.webp`

People route behavior:
- People list page is available at `/people/`
- People profile pages are generated at `/people/<username>/`
- Short links `/<username>/` are generated as aliases and redirect to `/people/<username>/`
- Opening a person from the list shows a dialog; opening `/people/<username>/` directly shows the full page
- Filters are part of the address, e.g. `/people/?topic=hri` or `/research/?q=feedback&year=2017`
- Unknown paths show `layouts/404.html`. Known usernames are forwarded; anything else gets a search box and close matches

### Topic names in a second language

`data/topic_labels.json` maps a tag (lowercase) to its other-language name, e.g. `"hri": "Human-robot interaction"`.
It is shown next to the tag and is searchable. Tags without an entry are shown as they are.

### Graduate alumni theses

Set `role` to `Alumni` and keep `year` as the admission year. In `profile_markdown`, show only the verified thesis title linked to its library record. Preserve other profile content. Maintain this in the existing Google Sheet; it appears in the profile page and People modal.

### News (`news.csv`)

Required:
- `content` or `title`

Recommended:
- `date` (`YYYY-MM-DD`). Leave it empty for a standing notice such as recruitment: it appears under `Join & visit` on the homepage and first on `/news/`
- `title`
- `content` (supports `[label](https://example.com)` and plain `https://...` links)
- `link_url`
- `link_text`

### Publications (`publications.csv`)

Required:
- `title`

Recommended:
- `key` (stable identifier, e.g., `omniobserve`; do not change when title changes)
- `authors`
- `author_usernames` (comma-separated People usernames in the same order as `authors`; leave a blank for someone outside the lab, e.g., `alice,,grace`)
- `proceedings`
- `year`
- `doi` (raw DOI or full URL)
- `thumbnail` (e.g., `/images/publications/paper1.webp`)
- `pdf`
- `video` (e.g., YouTube URL)
- `website`
- `award`

### Research (`research.csv`)

Required:
- `topic` (or `title`)

Recommended:
- `description`
- `order` (numeric sort order, e.g., `1`, `2`, `3`)

## Image replacement

- Lab logo: update `static/images/haix-logo.svg`; rendered pages and favicon both use this source vector. Keep `static/images/haix-logo.webp` only as a raster fallback asset.
- Group photo: replace `static/images/group-photo.webp`
- People photos: add files under `static/images/people/` and set CSV `photo` path
- News data: update `static/data/news.csv` or set `newsCsvUrl` in `static/data/sources.json`
- Publication thumbnails: add files under `static/images/publications/` and set CSV `thumbnail` path
- Research data: update `static/data/research.csv` or set `researchCsvUrl` in `static/data/sources.json`
