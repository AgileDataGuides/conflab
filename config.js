// Site settings. The repo is where ratings are sent (as GitHub issues) and stored.
window.CONFLAB_CONFIG = {
  repo: 'AgileDataGuides/conflab',
  branch: 'main',
  issueTemplate: 'rate-a-conference.yml',
  // The questions and the answer words are in rating-logic.js.
  firstRatingYear: 2019, // Keep FIRST_YEAR in scripts/ingest-rating.mjs the same.
};
