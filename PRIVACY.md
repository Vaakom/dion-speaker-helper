# Privacy

Only a click on the toolbar icon during a presentation or on the popup capture button requests one frame from the meeting's shared video. It is transferred in memory over a dedicated Native Messaging connection and saved locally as a PNG in the configured notes directory. No browser screenshot, DOM dump, OCR, model call or network upload is part of this action. Anything shown inside the presenter's own video, including notifications, may be visible. The notes directory may be synced by your software. The contextMenus permission adds commands only to the extension icon. A short result message is kept in session storage per tab.

The extension observes DION participant labels, active-speaker indicators, meeting page titles, timestamps, tab/document identifiers and hashed meeting routes. The local Native Messaging helper saves these on the same computer. The extension has no audio recorder, analytics or upload endpoint.

Automatic journaling runs while an observable DION meeting is open. Close the meeting or disable the extension to stop. Local files remain until you remove them. Your storage location may be synchronized by other software.

The diagnostic button is optional and saves bounded DOM fragments and styles; review and redact diagnostic files before sharing. Hashed URLs are identifiers, not a guarantee of anonymization.
