/**
 * The largest file a form may carry, whatever it is (a diver's document, a list to import). The web app's host turns
 * a request above 4.5 MB down before the app sees it, so the limit sits under that with room for the form's other
 * fields: a larger file is refused in the browser and again on the server, each with a message, instead of failing
 * on the way. The texts that state the limit are checked against it (apps/web/src/i18n/messages.test.ts).
 */
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
