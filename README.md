# Conflab

Ratings for data conferences, written by people who went. The goal: help someone else see which conference is worth attending.

## Use it

The site is live at **https://agiledataguides.github.io/conflab/**

| You want to | Go to |
|---|---|
| See the ratings | [The conference list](https://agiledataguides.github.io/conflab/). Open a conference to see what people said |
| Add a rating | Open a conference and press **Rate this conference** |
| Add people to your circle | [Your circle](https://agiledataguides.github.io/conflab/#/circle). Your circle is the people whose opinion you trust |
| Add a conference that is missing | [Add a conference](https://agiledataguides.github.io/conflab/#/new) |

You need a GitHub account to add a rating or a conference. You do not need one to read the ratings or to keep a circle.

## Who made it

Conflab was created by Shane Gibson, Johnny Winter and Andy Cutler.

## How it works

There is no server and no database. The whole app is this repo.

| Part | What it is |
|---|---|
| The site | Static files (`index.html`, `app.js`, `style.css`) served by GitHub Pages |
| The rating rules | `rating-logic.js`. The questions, the answer words, the counting and the sentences a conference page shows. The site and the GitHub Action both use this one file |
| The conference list | `data/conferences.json`, built from two public lists (see Data) |
| A rating | One GitHub issue, opened by the person who rates. Their GitHub account is their identity |
| The robot | A GitHub Action (`.github/workflows/ingest-rating.yml`) that checks each rating issue, saves it as a file, and closes the issue |
| Stored ratings | One file per rating in `data/ratings/<conference>/<user>-<year>.json` |
| The summary | `data/ratings.json`, rebuilt by the robot. The site reads this file |
| A submitted conference | One GitHub issue, opened by the person who adds it. The master copy is one file in `data/submitted/<conference>.json` |
| Your circle | The people whose opinion you trust. A list of GitHub names kept in your own browser (`localStorage`). It is never stored in the repo |

### The rating flow

1. A person opens a conference on the site, presses **Rate this conference** and answers the 6 questions on the site's rating page.
2. The site opens a GitHub issue form with the answers filled in.
3. The person signs in to GitHub and presses **Create**.
4. The robot checks the rating. It saves a good one and replies with the reason for a bad one.
5. The site shows the rating a few minutes later.

One person gets one rating per conference per year attended. A second rating for the same year replaces the first.

### The rating form

There are no stars and no scores from 1 to 5. Scores bunch at the top, so every conference ends near 4.2. A person picks an answer in words. Questions 1 to 6 are required. Row 7 is two optional text lines.

Questions 2, 3 and 4 ask about the 3 parts of a conference, one part at a time. Each part gets its own answer, so a person can give all 3 parts the same answer.

| # | Question | Answers | Stored as |
|---|---|---|---|
| 1 | Are you planning to attend the next one? | No, once was enough. Yes, I plan to attend. Yes, I would not miss it | `plan`: `no`, `yes`, `must` |
| 2 | Networking (the people you met and the hallway chats) | A reason to go. Made no difference. A reason not to go | `networking`: `go`, `same`, `avoid` |
| 3 | Content (the sessions and the talks) | The same 3 answers | `content`: same codes |
| 4 | Social (the parties and the fun) | The same 3 answers | `social`: same codes |
| 5 | Venue and location (the venue and what is around it, is it a city worth visiting) | The same 3 answers as question 2 | `venue`: `go`, `same`, `avoid` |
| 6 | I went as | Attendee, Speaker, Sponsor or exhibitor, Organiser or volunteer | `role`: `attendee`, `speaker`, `sponsor`, `organiser` |
| 7 | Go if you... and Skip if you... | Two optional text lines, 120 characters each | `go_if`, `skip_if` |

There are two forms. The **site's rating page** is where a person taps the answers. The **GitHub issue form** is the page GitHub opens next, with the answers filled in.

The site's rating page also asks for the year attended, from 2019 to the current year. The site's rating page is a separate page from the conference page. It shows no result while a person rates. The conference page, which holds the button, does show the result.

The site sends the answer words to the GitHub issue form. The robot accepts the answer words or the short code from the "Stored as" column. It ignores capital letters, spaces and punctuation. It rejects any other answer, a missing answer, and a year before 2019 or after the current year.

### How a conference page shows the result

A **counted rating** is the newest rating of a person for a conference, when it is not from an organiser or volunteer. A person can rate the same conference for more than one year. Only the rating for the newest year counts. Every number below uses counted ratings only. A rating that is not counted still adds 1 to the total of ratings on the home page and to the length of the list of ratings. A **part** is one of Networking, Content and Social. A person **plans to attend** when the answer to question 1 is "Yes, I plan to attend" or "Yes, I would not miss it".

| Rule | Detail |
|---|---|
| Counts only | "14 of 16 plan to attend the next one. 6 of them would not miss it." No average and no percentage |
| By how people went | Two groups: attendees, and speakers and sponsors together. Each group shows how many of its people plan to attend: "Attendees: 8 of 9. Speakers and sponsors: 6 of 7." |
| Organisers | A rating from an organiser or volunteer is in the list of ratings. It is left out of every count on the page and of the sort orders |
| More than one year | A person who rates the same conference for 3 years has 3 ratings in the list. The rating for the newest year is counted. The older ratings show with the note "This person rated a later year. Shown, not counted." So one account cannot add 7 counted ratings to one conference |
| No counted ratings | A conference with ratings from organisers only shows "No counted ratings yet." It sorts with the conferences that have no rating. The "Rated only" filter leaves it out |
| The blunt line | The app writes it from the counts. "Go for X" needs at least half of the counted ratings to say part X was "A reason to go", and at least half to plan to attend. "Skip the X" needs at least half to say part X was "A reason not to go". "Made no difference" never gives a "Skip". When exactly half say "A reason to go" and the other half say "A reason not to go" for one part, the line names that part in neither sentence. With no "Skip", the line ends "Nothing let it down.", but only when fewer than half of the counted ratings gave "A reason not to go" for any of the 3 parts. When no sentence applies, the page shows no blunt line. The line names the parts as "the content", "the networking" and "the social events". "Skip" calls the content "the talks". When two parts each reach half, the line joins them with "and". Example: "Go for the networking and the content. Skip the social events." When all 3 parts reach half, the line reads "Go for the networking, the content and the social events." |
| The 4 charts | Networking, Content, Social, and Venue and location. Each chart shows the count for each of the 3 answers |
| Fewer than 5 counted ratings | The heading is "Early ratings. 3 so far. Too few for a verdict." with the real count. It replaces the "14 of 16 plan to attend" sentence. The page shows the list of ratings and one line of venue counts. It shows no blunt line, no group counts and no charts, so the 3 parts show only inside each rating in the list. The list of ratings, with each rater's name, shows for any number of ratings |
| Opinion is split | Shows with 10 or more counted ratings when 40% to 60% plan to attend. Exactly 40% and exactly 60% count as split. The page then adds two sentences side by side. One gives the number of people who plan to attend and the part most of them called "A reason to go". The other gives the number who do not and the part most of them called "A reason not to go". When two parts tie, the sentence names the first in the order Networking, Content, Social. When no person in a group gave that answer for any part, the sentence says "None of them said a part was a reason to go." or "None of them said a part was a reason not to go." |
| Sort by "Best rated" | Hidden weights: No 0, Yes 1, Would not miss it 3. Conferences with 5 or more counted ratings come first, in order of the average weight per counted rating. Conferences with 1 to 4 come next, in order of the low end of the Wilson interval (the lowest share of people who plan to attend that still fits so few answers). Conferences with no counted rating come last. So 3 of 3 always sorts below 14 of 16. The weights and the sort number are never shown |
| Sort by "Most rated" | The number of counted ratings, biggest first |

### Add a conference

A person can add a conference that is missing from the list. A robot checks the entry, and a maintainer approves it. A maintainer is a person with write access to this repo.

1. A person presses **Add a conference** on the site and fills in 7 fields: name, website, city and country, start date, end date, format and organiser.
2. The site opens a GitHub issue form with the answers filled in. The person presses **Create**.
3. The robot (`.github/workflows/ingest-conference.yml`) checks the entry. It never opens the website link. It replies on the issue and adds a label. The reply shows every fact the robot will store, the website link included, and ends with a check code. The check code is a short fingerprint of the issue text.
4. A maintainer reads the robot's reply and adds the label `approved` or `declined`.
5. On `approved` the robot runs every check again. It adds the conference only when the issue text and its look-alikes still give the check code of the robot's newest reply. It then replies with the link to the conference page and closes the issue.

What the robot checks:

| Check | Rule |
|---|---|
| Required fields | Name, website, city and country, start date, format |
| Form text | 20,000 characters at most. No HTML and no HTML comment. Each heading shows once |
| Name | 3 to 100 characters with at least 1 letter. The robot removes a year. No meetup series, no user groups. No word that mixes Latin letters with Cyrillic or Greek letters, because such a word can look the same as a listed name |
| Website | Starts with `https://`, a real host name, no user name, password or port. 200 characters at most, counted on the link as stored (after encoding). When the host name is in the encoded form for non-English letters (it holds `xn--`), the reply says so |
| Open suggestions | One person can have 3 open at a time. The robot closes a new one above that |
| Dates | Real dates in `YYYY-MM-DD` form, from 2019-01-01 to 3 years from today. The end date is on or after the start date, and at most 14 days after it |
| Format | In person, Online, or In person and online |
| Text | Control characters and hidden characters are removed. The rating robot uses the same list (`scripts/lib/text.mjs`). Replies show typed text as plain code text, so it cannot add a link or a mention |
| Double up | The same check the list scripts use (`findDoubleUpPairs` in `scripts/lib/conference-list.mjs`) |

The labels:

| Label | Who adds it | Meaning |
|---|---|---|
| `conference-suggestion` | The form | A person asked to add a conference |
| `ready-for-review` | Robot | All checks passed |
| `possible-double-up` | Robot | The name looks like 1 or more conferences in the list. The reply names each one and gives the count. Read them all before you decide |
| `approved` | Maintainer | Add it to the list |
| `declined` | Maintainer | Do not add it. The robot replies with a standard message and closes the issue |

The robot only acts on `approved` or `declined` when the person who added the label has write access. For any other person it takes the label off and replies that only a maintainer can approve or decline.

What happens in each case:

| Case | Result |
|---|---|
| The conference is already in the list (same short code, same website, or a near-same name) | The robot replies with the link to the conference, so the person can rate it, and closes the issue |
| The name looks like a conference in the list | The robot adds `possible-double-up` and leaves the issue open. On `approved` it adds the conference and records each pair the reply named in `data/not-double-ups.json`, so later checks accept both |
| A check fails | The robot replies with the reason and closes the issue |
| A person edits the issue text | The robot checks again, replies with the new facts and a new check code, and takes `approved` off |
| The issue text, or the conferences it looks like, change between the robot's reply and the `approved` label | The robot adds nothing. It replies that the entry changed, shows the new facts, and takes `approved` off. Read the new reply, then add `approved` again |

A submitted conference is marked `"source": "community"` in `data/conferences.json`, with the GitHub name of the person who added it (`added_by`). The conference page shows that name. Both list scripts read `data/submitted/` and put those conferences back before the double-up check, so a list refresh keeps them.

A file in `data/submitted/` must pass the same rules as the form. It holds a fixed set of keys, `"source": "community"`, a website that passes the website rule, and a GitHub user name in `added_by`. Its file name is its short code. A script skips a file that breaks a rule and prints a warning. A submitted file only adds a conference. It never changes the name or the facts of a conference that a source lists.

When a source later lists the same conference, the result depends on the name. With the same short code, the source entry wins and the submitted file changes nothing. With a name the double-up check catches, the script stops, writes nothing, and names the pair. You then add one line to merge the pair. With a name the check does not catch (for example "Zebra Lakehouse Fest" and "Zebra Lakehouse Festival"), both stay in the list until a person merges them by hand.

Adding a new year to a conference that is already in the list is not part of this flow yet.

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
| `node scripts/test-ingest.mjs` | Tests the rating checks, the counting, the blunt line and the sort order |
| `node scripts/ingest-conference.mjs check` | Checks one "Add a conference" issue. It reads the issue from environment variables and writes nothing |
| `node scripts/ingest-conference.mjs add` | Checks again, then adds the conference to `data/submitted/` and `data/conferences.json` |
| `node scripts/test-ingest-conference.mjs` | Tests the conference checks, the double-up cases and the list refresh |
| `node scripts/test-double-ups.mjs` | Tests the double-up check, and checks the committed list has none |

Both list scripts run the same double-up check (`scripts/lib/conference-list.mjs`). A script stops, and writes nothing, when it finds two entries that look like one conference. You then tell it to merge the pair or to keep both.

## One-time setup on GitHub

1. Turn on GitHub Pages: Settings, Pages, deploy from the `main` branch, root folder.
2. Create two labels: `rating` and `conference-suggestion`. GitHub drops a label from an issue form when the repo does not have it. The robot makes the other 4 conference labels (`ready-for-review`, `possible-double-up`, `approved`, `declined`) only when a label call fails, which is its first run. A maintainer can also create the 4 labels once by hand.
3. Check that Actions has read and write permission: Settings, Actions, General, Workflow permissions.

## Data

- Ratings in `data/ratings/` are written by their authors and are public.
- The conference list comes from two sources. The footer of the site credits both.
  - [Call for Data Speakers](https://callfordataspeakers.com/list), run by Structured Concepts for the data platform community. The harvest uses the site's public events API, drops user groups, links each conference to its own event page, and never stores organiser email addresses.
  - [Data Conference Database](https://data-conference-database.com/conferences) by Query.Farm. This list holds basic facts only (name, short organiser name, type, topics, place, dates, and a "last held" note), and each of these conference pages links back to its full record. Their history, talk, speaker and sponsor data stays on their site.
- The live site reads `data/ratings.json` straight from this repo, so a new rating shows without a site rebuild.

An [AgileDataGuides](https://agiledataguides.com) app.
