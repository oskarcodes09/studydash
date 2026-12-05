/*
 * Physique Log configuration (same Client ID as StudyDash).
 * The OAuth *Client ID* is public by design (it is not a secret). No client secret is used anywhere:
 * sign-in uses Google's browser token flow, so there is nothing secret to leak from the frontend.
 * See README.md → "Google Cloud setup" for how to create it.
 */
window.STUDYDASH_CONFIG = {
  googleClientId: '808563317662-3vbik9521t9ob41g32htrrboflrn27b0.apps.googleusercontent.com'
};
