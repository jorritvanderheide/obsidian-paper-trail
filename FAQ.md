# Frequently asked questions

Can't find your answer here? Please
[open an issue](https://github.com/jorritvanderheide/obsidian-paper-trail/issues/new/choose).

- [Connecting to Zotero](#connecting-to-zotero)
- [Papers and notes](#papers-and-notes)
- [Annotations](#annotations)
- [Citations](#citations)
- [Settings](#settings)

## Connecting to Zotero

### "Zotero is not answering. Is it running?"

Paper Trail reads everything from Zotero while it runs, so Zotero has to be
open. Start Zotero, then click back into Obsidian. The queue asks again whenever
Obsidian gets focus.

If Zotero is open and you still see this, something else may be using port
23119, or security software may be blocking connections between programs on
your computer.

### "Zotero said no. Allow other applications in its Settings → Advanced."

Zotero doesn't let other programs read your library until you turn on *Allow
other applications on this computer to communicate with Zotero*, in Zotero's
Settings → Advanced. It's off by default, and you need Zotero 7 or later to
have it. Once
it's on, click back into Obsidian, and the queue asks Zotero again.

### Does it work on mobile?

No. Paper Trail talks to the Zotero desktop app running on the same computer,
and on a phone or tablet there isn't one to talk to. Your paper notes do sync to
mobile and are plain markdown there, but the queue and the commands need
Obsidian on your desktop.

## Papers and notes

### I read a paper, but it still has no note

That's on purpose. Reading a paper doesn't write anything to your vault. The
note is made when you decide what came of it. Tick the paper off in the queue
and choose an answer, and the note is written then, with all your annotations
in it.

### Can I take notes while I read?

Yes. Right-click the paper in Read and choose **Open note**, or **Make note**
when it doesn't have one yet. Making the note doesn't decide anything, so the
paper stays in Read. A sync only rewrites Paper Trail's own properties and the
annotations section, so everything else you type in the note stays as you
wrote it. Highlights and comments in Zotero work too. They come into the
note's annotations section when you open the note, or right away with
**Refresh paper from Zotero**.

### A paper I saved doesn't show up in the queue

A few things to check:

- **Is Zotero running?** The queue only knows what Zotero tells it.
- **Did you save it while you were in Obsidian?** The queue asks Zotero what's
  new when Obsidian gets focus. Click into another window and back, and it's
  there.
- **Is it under Papers from?** Only papers in the libraries and collections
  listed there show up. With **Include subcollections** off, a paper that is
  only in a subcollection doesn't.
- **Is a collection filter on?** A line under the pane's buttons says
  "Only papers in" and the collection. Click **Show all**.
- **Is it in Triage?** If the dropdown next to where it came from, under
  **Papers from**, says Triage first, it waits there instead of in Read.
- **Is it in a group library?** Add the group, or a collection in it, under
  **Papers from**. Groups aren't read until you do.

### Can Paper Trail read my Zotero feeds?

No. Zotero only lets other programs read your own library and your groups,
and feeds aren't part of either. Zotero's feed reader makes a good first
triage, though. Skim the titles and abstracts there, and add the papers
you want to a collection like Inbox with **Add to My Library**. Add that
collection under **Papers from**, with Triage first or Straight to Read. A
paper that comes in this way also has its PDF, its annotations and a citation
key, which a feed item doesn't have.

### I stopped taking papers from a source by accident

Add it again under Settings → Paper Trail → **Papers from**. Nothing was
deleted, and Zotero and your notes didn't change. A source you add goes to the
bottom of the list. Drag it back to where it was, and set its dropdown to what
it was before, Triage first or Straight to Read. Then its papers without a
note are back where they were.

### "The collection you were showing isn't in Zotero anymore, so the queue shows all your papers again."

The pane's filter was showing one collection, and that collection was deleted
in Zotero, or moved to another library. The filter is off now, and nothing in
your notes changed. Click the filter button to pick another collection.

### "Zotero doesn't have any collections in the libraries the queue reads. Make one in Zotero, then try again."

The filter can only show a collection from a library under **Papers from**,
and those libraries have no collections yet. Make one in Zotero and put papers
in it, then click the filter button again.

### "This queue block has a line Paper Trail doesn't understand: …"

A queue block can be empty, for the whole queue, or have one line naming a
collection, like `collection: Thesis / Chapter 3`. The message quotes the
line it didn't understand. Fix it or delete it in the note.

### "Zotero has no collection called "…" in the libraries under Papers from. …"

The collection a queue block names wasn't found. It may have been renamed or
deleted in Zotero, or it's in a library that isn't under **Papers from**.
Check the path in the block against Zotero's collection list, with a slash
between a collection and the one inside it.

### "Zotero has more than one collection called "…" in the same place. Rename one of them in Zotero, so the block can tell them apart."

Zotero lets two collections side by side have the same name, but then no path
in a queue block can tell them apart. Rename one of them in Zotero, and use its
new name in the block.

### "More than one library has a collection called "…". …"

Two libraries under **Papers from** have a collection with that path, for
example your own and a group's. Put the library's name in front in the block,
like `collection: My library / Thesis`.

### "A collection under Papers from isn't in Zotero anymore"

A collection you added under **Papers from** was deleted in Zotero. In Paper
Trail's settings it's marked as not in Zotero. Delete it from the list, or add
the one you meant. The other sources keep working.

### "A group under Papers from isn't in Zotero anymore, or you've left it"

Zotero doesn't list that group anymore, because it was deleted or you left
it. In Paper Trail's settings it's marked as not in Zotero. Delete it from the
list. Notes you already have for its papers keep working, and the other sources
do too.

### The same paper is in my library and a group's

Zotero keeps them as two items, but the queue shows the paper once, from
whichever of the two comes first under **Papers from**. They count as the same
paper when they have the same DOI, or the same citation key and title. A note
for either copy counts as the paper's note.

### "Nothing is chosen under Papers from"

The list under **Papers from** is empty, so no papers come in from Zotero.
Papers that already have a note still work. Add your library, or a collection
in it, in Paper Trail's settings.

### "… isn't a paper's note, because it has no zotero-key property."

Paper Trail recognises a paper by one property, which holds the Zotero item
key. A note without it isn't a paper, wherever it is in your
vault. If your existing literature notes keep the key under another name, set
**Item key property** to that name and they are recognised as they are.

### My existing literature notes aren't recognised

If they already hold the Zotero item key under another property, point **Item
key property** at it.

If they don't have the item key at all, which is how Zotero Integration and
the Citations plugin make them, run **Link existing notes to Zotero**. It
matches each note to its paper by citation key, from a `citekey` property or
from the note's name, with or without an `@` in front. Before it changes
anything, it tells you how many notes it found and which of their properties
will be replaced with what Zotero has. It only adds the item key property, and
the rest is filled in when you open each note. The linked papers show up in
Triage, where you can mark the ones you've already read.

### "Zotero didn't give any of your papers a citation key, so there's nothing to match your notes by"

**Link existing notes to Zotero** matches notes by citation key, and Zotero
only has those with [Better BibTeX](https://retorque.re/zotero-better-bibtex/)
installed. Install it, and run the command again.

### "Found no notes to link"

None of your notes has a `citekey` property or a name that matches a citation
key in your Zotero library. A note that's already a paper's note, or that has
the item key property with something else in it, isn't looked at.

### Can I change a paper's status by hand?

Yes. Change `reading` in the note's properties and the queue follows, because
the note is the record. A value Paper Trail doesn't recognise counts as
`untriaged`. Only a decision made in Paper Trail tidies up the fields around it,
such as the reason and the dates.

### I renamed a heading in the settings, and now a paper has two

Paper Trail finds the Summary and Assessment headings by their names. Vaults
set up before 2.7.0 call the first one Claim, and keep that name until you
change it. When you rename a heading in the settings, notes that already have
the old heading keep it, and when one of those papers needs the section again,
it gets a second heading with the new name. The setting warns about this and
tells you how many papers use the current name. To avoid it, rename the
heading in those notes too, for example with Obsidian's search and replace.

## Annotations

### Whose annotations are in a group paper's note?

Everyone's. In a group library, the paper's note gets every annotation on its
PDF, yours and the rest of the group's, the way Zotero shows them. Zotero
doesn't tell Paper Trail who made which, so it can't leave out other people's.

### The annotations section is empty

Check these in order:

- **Was Zotero running when you opened the note?** Annotations are only
  refreshed then. Open the note again, or run **Refresh paper from Zotero**.
- **Are the annotations on this paper's PDF?** Paper Trail reads one attachment
  per paper: the first PDF, or an EPUB or web snapshot if there is no PDF.
  Annotations on a second PDF, such as a supplement, aren't synced.
- **Do they have text?** Only annotations with text or a comment come through:
  highlights, underlines and notes. A drawing or an image selection without a
  comment has nothing to show.
- **Are they underlines?** With **Include underlines** off, an underline only
  comes through if you commented on it.

### Why is an annotation a plain quote instead of coloured?

Its colour isn't one of the eight in Zotero's reader. That happens with
annotations that were already in the PDF when you added it, which keep the
colour of whatever program made them. Paper Trail doesn't guess the nearest
colour, so it shows them as a plain quote.

### Can I edit the annotations in the note?

You can, but your edits are replaced at the next refresh. Everything between
`<!--paper-trail-->` and `<!--/paper-trail-->` belongs to Paper Trail. Write
your thoughts under the Summary or Assessment heading instead, or add a comment
to the annotation in Zotero, which does come through.

### "The annotations in … weren't updated, because the lines that mark where they go are missing or doubled."

Paper Trail only replaces what's between one `<!--paper-trail-->` line and one
`<!--/paper-trail-->` line below it. If one of them was deleted, or there are
two of either, it can't tell your writing from its annotations, so it leaves
the note alone until you fix it. A marker only counts on a line of its own,
right at the start of the line. One in a sentence, a list, a quote or a code
block, joined to other text, or with spaces in front of it doesn't count. Open
the note in source mode, keep one `<!--paper-trail-->` line and one
`<!--/paper-trail-->` line around the annotations, each on a line of its own
with nothing in front, and run **Refresh paper from Zotero** again.

Both lines can also be there and still not count. That happens when a comment
from Zotero starts a code block with ```` ``` ```` and never closes it, because
the closing marker then sits inside the code block. Paper Trail no longer
writes anything from Zotero that starts a code block, but a note synced by an
older version keeps the open one. Add a line with only ```` ``` ```` under that
comment, and run **Refresh paper from Zotero** again.

### "The annotations in … weren't added, because the lines that mark where they go are missing or doubled in your template, …"

Every new paper note starts from your Paper template, in the template folder.
Its marker lines are broken, so the new note's are too, and its annotations
can't go in. Open the template in source mode and keep one `<!--paper-trail-->`
line with one `<!--/paper-trail-->` line below it, each on a line of its own
with nothing in front. Do the same in the new note,
and run **Refresh paper from Zotero** on it.

## Citations

### Where did Insert citation go?

It moved to [Due Credit](https://community.obsidian.md/plugins/due-credit) in
Paper Trail 2.0.0, along with **Add page to citation**. Due Credit is for
citing and Paper Trail is for reading, and each works without the other. Due
Credit's **Insert citation** picks from your bibliography (the `.bib` file
Better BibTeX exports). That's the same file it cites from when it exports, so
every paper you can pick is one it can cite. Bind its commands to the hotkeys
you had for Paper Trail's. Without Due
Credit, type the link yourself: `[[citekey]]`.

### How do I export my citations to Word or PDF?

Paper Trail doesn't export anything itself. Use
[Due Credit](https://community.obsidian.md/plugins/due-credit), which turns your
`[[citekey]]` links into real citations and a reference list.

### "There's no note for … yet, so the link goes to the paper in Zotero. Its note is written when you decide what came of it."

You followed a citation, like `[[smith2020]]`, to a paper under **Papers
from** that you haven't decided on yet. Its note doesn't exist until you do,
and Obsidian would have made an empty one in your new-note folder. That empty
note gets in the way later: once Paper Trail writes the real note, both have
the same name, and a link can open the wrong one. So Paper Trail selects the
paper in Zotero, and nothing is written to your vault. Decide what came of it
in the queue, and once its note exists, the link opens it.

A few ways of following a link go around Paper Trail and still make the empty
note. Those are dragging the link onto a tab, a canvas card for a note that
doesn't exist, and picking the note's name from the quick switcher's
suggestions. **Create file** in a link's menu and Shift+Enter in the quick
switcher go to Zotero, like a click.

### "Paper Trail couldn't check whether … is a paper, so the link opened the usual way. …"

You followed a link to a note that doesn't exist yet while Zotero wasn't
answering, and Paper Trail hadn't read your library from it yet since Obsidian
started. The end of the message says why Zotero didn't answer. Without
your library, Paper Trail can't tell a citation from any other new note, so the
link opened the way Obsidian always opens it. For an ordinary note that's what
you wanted. For a citation like `[[smith2020]]` it made an empty note in your
new-note folder. Delete it, start Zotero, and follow the link again.

The message appears once, and again only after Zotero has answered in between.
Once Paper Trail has read your library, it checks links against what it read,
even when Zotero is closed.

### My citation comes out with double parentheses

Don't put your own parentheses around a citation, because the export adds
them. Write `as shown by [[a]]`, not `as shown by ([[a]])`.

## Settings

### Can I add my own stage or reading status?

No, and that's on purpose. The stages and statuses are what make the queue
work, because it knows what each one means and what to do next. You can switch
Triage, Summary and Assessment off, and keep extra steps of your own in your own
properties next to Paper Trail's. See
[Your own views](README.md#93-your-own-views).

### Why don't the commands have hotkeys?

You already have hotkeys Paper Trail knows nothing about, and a default that
collides with one of yours is worse than no default. Pick your own in Settings
→ Hotkeys.
