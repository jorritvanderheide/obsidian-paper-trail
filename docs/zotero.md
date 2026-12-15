# Zotero

Everything Paper Trail needs is on Zotero's local server, port 23119: the local
API under `/api/`, which mirrors Web API v3, and Better BibTeX under
`/better-bibtex/`. Not `zotero.sqlite`, which is locked while Zotero runs, and
not Zotero's storage folder.

## Requests

All of them are in `src/source.ts`. Paths are under `/api/`, and
`users/0` is the user's own library (group libraries use `groups/<id>`).

| Path | Used for |
| --- | --- |
| `<library>/items/top?since=<v>` | What changed since library version `v`, paged. The catch-up on focus, per library under **Papers from** |
| `<library>/collections` | Collection names and nesting, for **Papers from**, subcollections and the collection filter. When a source names a collection or the filter shows one, again when the library version moves, for every library read when the filter's list opens, and for the sources' libraries when a block that names a collection opens or Obsidian gets focus with one on screen |
| `users/0/groups` | The groups you are in, for **Papers from**, and to notice one you have left. Once a session, and when the settings tab opens |
| `<library>/items/<key>` | One item's metadata, for writing a note. Also an annotation's, whose `parentItem` is the attachment **Show in Zotero** opens |
| `<library>/items/<key>/children` | An item's attachments |
| `<library>/items/<attachment>/children?itemType=annotation` | An attachment's annotations |
| `/better-bibtex/cayw?probe=true` | Whether Better BibTeX is installed, for the settings tab. Answers `ready` or `starting` and opens nothing; Zotero answers 404 without Better BibTeX |

Zotero puts the library version and the result count on every response
(`Last-Modified-Version`, `Total-Results`), and `src/http.ts` keeps both, so
neither costs its own request.

## Quirks

**Requests that look like a web page are dropped.** Zotero refuses any request
with a `Mozilla/` user agent or an `Origin` header, so that websites cannot read
your library. Obsidian's `requestUrl` sends both. `src/http.ts` uses Node's
`http` instead, which sends neither. This is why the plugin is desktop only.

**Annotations are children of the attachment, not the item.** And on the local
API, `/children` alone omits them: `?itemType=annotation` is required. The web
API behaves differently, so code written from its documentation returns an
empty list and reports no error.

**A sort index can name only the page.** `annotationSortIndex` is page,
character offset and distance from the top, zero-padded so it sorts as text.
An annotation made on a page whose text the reader had not loaded gets offset
and top both zero, `00002|000000|00000`, and sorts to the top of its page.
Reading Mode in Zotero 10 does this. `annotations()` places those by the
rectangles in `annotationPosition` instead.

**An annotation is opened through its attachment.**
`zotero://open-pdf/<library>/items/<attachment>?annotation=<key>` turns to the
annotation and selects it; Zotero's `open-pdf` handler reads
`annotation` next to `page`. A note records only the annotation's key, so
**Show in Zotero** asks for the annotation first to learn its `parentItem`.

**A collection's items are read as the whole library.** There is no request
for a collection with its subcollections, and one for a collection that is gone
answers 200 with the entire library. So `src/library.ts` holds whole libraries,
and `place` in `src/core/sources.ts` picks out each source's papers by the
collection keys every item lists in `data.collections`. A change of sources
reads nothing again.

**Every item says which library it is in.** `library: {type, id, name}` on each
item, with `type` `user` and your Zotero user id for your own (not `0`), and
`group` with the group id for a group's. `refOf` in `src/core/zotero.ts` reads
it. A note for a group paper stores `<key>g<id>` under the item key property
(`storedKey`), because item keys are only unique within a library.

**Annotations in a group carry no author.** The local API leaves out who made
an annotation, so a group paper's note has everyone's.

**`Total-Results` counts the query, not the library.** On a `?since=` request it
is how much changed, and nothing like the number of items Zotero holds.

**The port is fixed.** Zotero has no setting for it, so neither does Paper
Trail.

**Feeds aren't on the local API.** It reaches a library only as `users/0` or
`groups/<id>`, and has no route for a feed (checked in Zotero 10.0.2's
`server_localAPI.js`; `/api/users/0/feeds` answers 404). So a feed can't be
a source under **Papers from**. The FAQ says how to bring a feed's papers in
through a collection.

## When Zotero is not there

Every request goes through `api()` in `src/source.ts`, which records whether
Zotero answered (`lastContact`). The queue reads that to say Zotero is closed or
refusing, rather than drawing an empty list, and so does the **Connection** row
at the top of the settings tab, along with what the Better BibTeX probe said.
The probe does not go through `api()`: it is not a local API request, and
Better BibTeX answers it whether the local API is on or not. A refused request means the local
API is off: *Allow other applications on this computer to communicate with
Zotero*, in Zotero's Settings → Advanced.

## Better BibTeX

Optional. With it, a note is named for the citation key; without it, for
author, title and year, and has no `citekey`, so a citation to it in Due Credit
or In the Open comes out as plain text. **Link existing notes to Zotero** needs
it too, since it matches notes by key. Due Credit's **Insert citation** reads
keys from the `.bib` Better BibTeX exports, not from here.

## Not to depend on

Zotero's storage folder and `.zotero-ft-cache`. A pane once read the full-text
cache to show a paper's outline, introduction and conclusion. Measured on a real
shelf it found the conclusion once in four, because the papers that failed had
no Conclusion heading to find. Cutting it removed a data-directory setting, an
attachment cache and every filesystem call, and what is left cannot break
because a library is somewhere the plugin did not guess.
