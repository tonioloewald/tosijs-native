// Which file inputs may bring the camera on iOS. WebKit's chooser is private, so the shell cannot
// take Take Photo or Take Video out of its menu: it changes what the input accepts instead, as it
// is opened: by a tap, a label, or the keyboard in the page, or by its own click() or showPicker(),
// in the page or not. Not seen: an input in a closed shadow root, one outside the page opened by a
// dispatched event or a label, and one whose accept the page changes in its own click listener (#6374).
//
// Picking one ends an app that lacks its usage string (WebKit bug 236981, open since 2022; board
// #4807): Take Photo needs the camera's, and a film the microphone's as well. WebKit offers them by
// what `accept` comes to as the system's types (WKFileUploadPanel.mm):
//   - a picture offers Take Photo and a film Take Video, and nothing at all offers both;
//   - `*/*` is nothing at all, and so is an extension with no MIME type (.opml, .gpx), and what isn't
//     a plain MIME type (`text/plain;charset=utf-8`, `image/png image/jpeg`): WebKit drops it unread;
//   - `audio/*` is a film, since iOS's camera records no sound alone;
//   - `capture` opens the camera at once, for everything it can do where nothing accepted fits.
// So the rule is what is known to be safe, never what is known to be dangerous (the review of
// 0.17.0): an input is left as the page wrote it only when every kind it names is known to bring
// no more than the app may have. Any other opens Files, for any file; or, where pictures are
// allowed and the page would take one, pictures and Files. Run against WebKit's rule, with the
// system's own types, in FileChooserTests.swift.

/// Files that are neither pictures nor films, each with a MIME type in WebKit's own table on iOS, which
/// has fewer than the Mac's (not .rar, .eml, .woff, or .caf: read in the Simulator, 1 January 2027).
let plainExtensions = [
    "pdf", "json", "csv", "tsv", "txt", "md", "xml", "html", "htm", "css", "js", "yaml", "zip", "gz", "rtf",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "epub", "ics", "vcf", "mp3", "m4a", "aac", "wav",
    "aif", "aiff", "flac", "ogg", "oga", "opus", "mid", "midi", "m3u", "ttf", "otf", "glb", "gltf", "obj", "usdz",
    "tar", "tgz", "bz2", "7z", "yml", "geojson", "odp", "docm", "xlsm", "pages", "numbers", "key",
]
/// Their MIME types, beside every text/…, font/… and model/…. Not audio/webm or audio/3gpp, which are films to iOS.
let plainTypes = [
    "application/pdf", "application/json", "application/xml", "application/zip", "application/x-zip-compressed",
    "application/octet-stream", "application/gzip", "application/x-gzip", "application/rtf", "application/msword",
    "application/vnd.ms-excel", "application/vnd.ms-powerpoint", "application/epub+zip",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.text", "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.oasis.opendocument.presentation", "application/x-tar", "application/x-7z-compressed",
    "application/geo+json",
    "audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/vnd.wave",
    "audio/aiff", "audio/x-aiff", "audio/ogg", "audio/flac", "audio/opus", "audio/midi", "audio/x-mpeg",
]
/// Pictures, each one the system calls a picture (not .ico: its type is one it doesn't know).
let pictureExtensions = [
    "jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "avif", "tif", "tiff", "bmp", "svg",
]
let pictureTypes = [
    "image/*", "image/jpeg", "image/jpg", "image/png", "image/gif", "image/heic", "image/heif", "image/webp",
    "image/avif", "image/tiff", "image/bmp", "image/svg+xml",
]

/// The page's half. `takesPhotos`: the app has the camera's usage string (camera or takePhoto),
/// so pictures may be taken, and films may not.
func fileChooserScript(takesPhotos: Bool) -> String {
    let list = { (names: [String]) in "[" + names.map { "'\($0)'" }.joined(separator: ", ") + "]" }
    return """
    (() => {
      const TAKES_PHOTOS = \(takesPhotos)
      const ANY_FILE = 'application/octet-stream'
      const PLAIN = new Set(\(list(plainExtensions.map { "." + $0 } + plainTypes)))
      const PICTURES = new Set(\(list(pictureExtensions.map { "." + $0 } + pictureTypes)))
      const isPlain = (kind) => PLAIN.has(kind) || /^(text|font|model)\\/[\\w.+*-]+$/.test(kind)
      // Left as written only where the system knows it for one; a page that asks for any other still wants one.
      const isPicture = (kind) => PICTURES.has(kind)
      const wantsPicture = (kind) => isPicture(kind) || kind.startsWith('image/')
      // As WebKit reads them: the ends trimmed of ASCII's spaces alone, and ASCII's letters made small.
      const read = (kind) => kind.replace(/^[\\t\\n\\f\\r ]+|[\\t\\n\\f\\r ]+$/g, '').replace(/[A-Z]/g, (letter) => letter.toLowerCase())
      let told = false
      const tame = (input) => {
        if (!input || input.localName !== 'input' || input.type !== 'file') return
        const accept = input.getAttribute('accept') || ''
        const kinds = accept.split(',').map(read).filter(Boolean)
        const pictures = TAKES_PHOTOS && kinds.some(wantsPicture)
        if (kinds.length > 0 && kinds.every((kind) => isPlain(kind) || (TAKES_PHOTOS && isPicture(kind)))) {
          // With no picture to take, `capture` would open the camera for a film as well.
          if (!pictures) input.removeAttribute('capture')
          return
        }
        input.removeAttribute('capture')
        const photosToo = TAKES_PHOTOS && (pictures || kinds.length === 0 || kinds.includes('*/*'))
        input.setAttribute('accept', photosToo ? 'image/*,' + ANY_FILE : ANY_FILE)
        if (told) return
        told = true
        console.warn('tosijs-native: a file input with accept="' + accept + '" has a kind iOS may take for ' +
          (TAKES_PHOTOS
            ? 'a film, and offer its camera for; a film needs both camera and microphone declared'
            : 'a picture or a film, and offer its camera for, which this app does not declare') +
          '. Picking that would end the app, so the input offers ' +
          (photosToo ? 'pictures and any file' : 'any file, from Files,') + ' instead.' +
          (TAKES_PHOTOS ? '' : ' Declare takePhoto in the config for Take Photo and the photo library.'))
      }
      // On the window, capturing: before any listener of the page's.
      addEventListener('click', (event) => tame(event.composedPath()[0]), true)
      const proto = HTMLInputElement.prototype
      const click = proto.click
      proto.click = function () { tame(this); return click.call(this) }
      if (proto.showPicker) {
        const showPicker = proto.showPicker
        proto.showPicker = function () { tame(this); return showPicker.call(this) }
      }
    })()
    """
}
