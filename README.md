# Smart Student Workspace

A file explorer, document viewer, note-taker and classroom room in one app.

## Run it

Needs Node.js 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000.

You can also open `client/index.html` through any static server (for example `npx serve client`).
Everything except rooms works without the Node server.
An internet connection is needed the first time, to load PDF.js, JSZip and the font from CDNs.

## What it does

| Area | Features |
|---|---|
| Explorer | Open a whole folder, add files, drag and drop, create folders, rename, move, delete, search by name, filter by type, sort by name/date/size |
| Viewer | PDF (PDF.js), PPTX slides (text rendered from the file), JPG/PNG/GIF/WebP, TXT/MD. Zoom, page navigation, arrow-key paging |
| Annotation | Pen, highlighter, eraser, undo, colour picker. Drawings are saved per page in the browser and stay separate from your original file |
| Notes | Notes linked to a file and page, tags, tag filter, search across all notes, export to Markdown |
| Study tools | Quiz maker: builds fill-in-the-blank questions from the text of a PDF, deck or text file |
| Rooms | Join a room code to share notes, chat and send files to classmates (relayed live, not stored on the server) |

## Project layout

```
client/index.html   page structure
client/styles.css   styles
client/app.js       explorer, viewer, annotation, notes, quiz, room client
server/server.js    Express static server + WebSocket room relay
```

## Known limits

- Data is stored in the browser (IndexedDB) on one device. Cloud sync (Google Drive, OneDrive, LMS) is not built in yet.
- Legacy `.ppt` files are not supported; save as `.pptx`. Slides show their text only, not images or layout.
- The quiz maker is rule-based, so it works on text-based files, not scanned PDFs.
- Room notes and chat live in server memory and are cleared when the server restarts. There is no login, so anyone with a room code can join.
- Files shared in a room are limited to about 12 MB.

## Ideas for next steps

1. Text-selection highlighting on PDFs (PDF.js text layer).
2. Google Drive / OneDrive pickers for the explorer.
3. Accounts and persistent storage (Firebase or Postgres) for rooms.
4. Rendering slide images with a server-side converter (LibreOffice).
5. Handwriting recognition for maths notes.
