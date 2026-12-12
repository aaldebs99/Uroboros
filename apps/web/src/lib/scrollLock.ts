/**
 * For an element fixed across the window's width (the top bar, the phone's tab bar). A dialog
 * locks the page's scrolling and hides its scrollbar, giving the window that much more width;
 * Radix's lock (react-remove-scroll-bar) keeps the page's own content in place with a margin, and
 * pulls an element with this class back from the right by the same width, so it doesn't widen
 * into the freed space and jump. routes/root.test.tsx pins the name against the library.
 */
export const KEEP_PLACE_WHEN_LOCKED = "right-scroll-bar-position";
