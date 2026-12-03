# Conflab

Ratings for data conferences, written by people who went. The goal: help someone else see which conference is worth attending.

## How it works

There is no server and no database. The whole app is this repo.

| Part | What it is |
|---|---|
| The site | Static files (`index.html`, `app.js`, `style.css`) served by GitHub Pages |
| The conference list | `data/conferences.json`, built from two public lists (see Data) |
| A rating | One GitHub issue, opened by the person who rates. Their GitHub account is their identity |
| The robot | A GitHub Action (`.github/workflows/ingest-rating.yml`) that checks each rating issue, saves it as a file, and closes the issue |
| Stored ratings | One file per rating in `data/ratings/<conference>/<user>-<year>.json` |
| The summary | `data/ratings.json`, rebuilt by the robot. The site reads this file |
| Your circle | The people whose opinion you trust. A list of GitHub names kept in your own browser (`localStorage`). It is never stored in the repo |

### The rating flow

1. A person opens a conference on the site and fills in the rating form.
2. The site opens a GitHub issue form with the answers filled in.
3. The person signs in to GitHub and presses **Create**.
4. The robot checks the rating. It saves a good one and replies with the reason for a bad one.
5. The site shows the rating a few minutes later.

One person gets one rating per conference per year attended. A second rating for the same year replaces the first.

## Run it on your machine

```bash
./start.sh
```

On macOS you can also double-click `start.command`. The site opens at `http://localhost:8765`.

## Scripts

| Command | What it does |
|---|---|
| `node scripts/harvest-conferences.mjs` | Reads the conference list from the Call for Data Speakers API, merges double ups, and updates `data/conferences.json` |
| `node scripts/add-data-conference-database.mjs "/path/to/conferences.json"` | Adds the conferences from a Data Conference Database extract (basic facts only) |
| `node scripts/ingest-rating.mjs --rebuild-only` | Rebuilds `data/ratings.json` from the rating files |
| `node scripts/test-ingest.mjs` | Tests the rating checks |
| `node scripts/test-double-ups.mjs` | Tests the double-up check, and checks the committed list has none |

Both list scripts run the same double-up check (`scripts/lib/conference-list.mjs`). A script stops, and writes nothing, when it finds two entries that look like one conference. You then tell it to merge the pair or to keep both.

## One-time setup on GitHub

1. Turn on GitHub Pages: Settings, Pages, deploy from the `main` branch, root folder.
2. Create two labels: `rating` and `conference-suggestion`. GitHub drops a label from an issue form when the repo does not have it.
3. Check that Actions has read and write permission: Settings, Actions, General, Workflow permissions.

## Data

- Ratings in `data/ratings/` are written by their authors and are public.
- The conference list comes from two sources. The footer of the site credits both.
  - [Call for Data Speakers](https://callfordataspeakers.com/list), run by Structured Concepts for the data platform community. The harvest uses the site's public events API, drops user groups, links each conference to its own event page, and never stores organiser email addresses.
  - [Data Conference Database](https://data-conference-database.com/conferences) by Query.Farm. This list holds basic facts only (name, short organiser name, type, topics, place, dates, and a "last held" note), and each of these conference pages links back to its full record. Their history, talk, speaker and sponsor data stays on their site.
- The live site reads `data/ratings.json` straight from this repo, so a new rating shows without a site rebuild.

An [AgileDataGuides](https://agiledataguides.com) app.
