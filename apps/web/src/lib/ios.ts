/** iPhone, iPad (which calls itself a Mac), or iPod. Same test as the viewport script in index.html. */
export function isIOS() {
  if (typeof navigator === 'undefined') return false
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  )
}
