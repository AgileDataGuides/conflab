// Site settings. The repo is where ratings are sent (as GitHub issues) and stored.
window.UC_CONFIG = {
  repo: 'AgileDataGuides/untapped-conferences',
  branch: 'main',
  issueTemplate: 'rate-a-conference.yml',
  // What each star count means. The site sends the number, the words are a hint.
  scoreWords: { 5: 'Unmissable', 4: 'Great', 3: 'Good', 2: 'Fair', 1: 'Poor' },
  roles: ['Attendee', 'Speaker', 'Sponsor or exhibitor', 'Organiser or volunteer'],
  firstRatingYear: 2019, // Keep FIRST_YEAR in scripts/ingest-rating.mjs the same.
};
