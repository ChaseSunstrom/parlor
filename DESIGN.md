# Design

What Parlor looks and acts like, in rules with numbers. Where a rule and a page differ, the page is wrong. `tests/look.py` shoots every
page so you can see it.

## In one paragraph

A warm, dark room (aubergine `#1c1a24`, raised `#25222f`), Bricolage Grotesque, one accent a section, and the household's own pictures doing the
colour. The first screen of every page is content. A page is named once, has one thing to do, and everything else is one tap further
in a sheet. The same thing is drawn by the same function everywhere. Light mode follows the system; a TV is always dark.

| Section | Accent |
|---|---|
| Home, Music | amber `#ffb547` |
| Library, Games | sky `#6cc2ff` |
| Watch | coral `#ff6b6b` |
| Request | violet `#a58bff` |
| You, Settings, TVs | mint `#6be0c4` |

## Tokens (`app.css`)

- **Colour:** `--accent` paints (a filled button, a bar, a ring) with `--on-accent` written on it. The accent as text or an icon is
  `--accent-ink` (in light mode 55 % accent, 45 % text: 3:1 and up). Never the other way round: that is how "Skip sponsors" came to be dark on dark.
  `--tone` (9 % text) is a tonal ground, `--tone-2` (15 %) the same pressed.
- **Type, eight sizes and no other:** 12, 14, 16, 18, 22, 28, 36, 52 px (`--t-xs` … `--t-4xl`). A page's name 22; a row's name 18, 700;
  body 15 to 16; a card's name 14, 600; the line under it 13, dim. On a TV the same tokens are 15, 17, 19, 21, 24, 34, 40, 56 px on the 1280 × 720 canvas; nothing there is under 15.
- **Space, steps of 4:** 4, 8, 12, 16, 24, 32, 48 (`--s1` … `--s7`). The page's edge is 16 on a phone, 24 from 600 px, 40 from 900 px, 48 on a TV.
- **Corners:** 8 a thumbnail, 12 a card, a field, an action tile, 20 a panel and a sheet; a button is a pill.
- **One break:** 900 px. Under it the phone's frame, over it the sidebar. There is no third layout.
- **To press:** 44 px and up, always. A button may look 36 px high; its `::after` makes it 44.

## The frame on a phone (`css/shell.css`, `core.js`)

- **Top bar, 56 px, one row:** the section's name (22 px, 800) at the left; search and downloads at the right. No logo, no second row, no search
  field, no avatar: You is a tab. The downloads button carries the number running.
- **A page inside** (a film, an album, a video, one TV): **Back** at the left, then the page's name. Every page has Back but the ones the menu itself
  leads to (`atRoot`). Back is the page before; opened from a link it goes up to the page it belongs to, in this page's place in the history, and never out of Parlor (`goBack`). The same function is Back on a TV.
- **Search** covers the bar when its icon is pressed, focus in it, its arrow puts it away. A placeholder is 26 letters at most, so it shows whole at 360 px.
- **The page row, 44 px:** the section's pages as words, a 3 px line under the one you're on, under the bar and only there. Six fit at 360 px; where they don't, the row fades out at the side there is more, and
  opens with the current one in view. It scrolls away with the page. The first page of a section is never called Home: the Library's is **All**.
- **A page is named once.** With a page row, the bar names the section and the row names the page, so no title and no explanation is painted. Without
  one, the bar has the page's name. An `h1` is always in the page, for a screen reader.
- **The first card starts by 180 px** (bar, page row, a list's menus). A detail page's main button is on the first screen at 360 × 740.
- **Tab bar, 56 px and the phone's own strip,** anchored to the bottom edge, solid, six tabs with names. The current one: its icon in the accent on a 50 × 28 pill.
- **Everything that floats sits on one stack** and adds its own height to it (`--tabs-h`, `--dock-h`, `--mini-h`, summed in `--stack`): the tab bar, on it the song's bar (64), on that the small film; the TV bar, the update bar
  and a notice 12 px over those. `main` ends `--stack` + 32 px lower. Nothing has a bottom of its own in px.
- **On its side** (under 480 px high): the tabs go down the left (64 px), the bar is 48.

## Parts (`js/ui.js`, `css/parts.css`)

Use the function, not its markup. A part that has to change changes there, for everyone.

- **Card** (`card()`): art in one of four shapes (`tall` 2:3, `wide` 16:9, `square`, `round`), a name in two lines at most, one line under it. The whole card is one link. How far you are in is a 4 px line along the art's bottom edge, edge to edge, so it never crosses a poster's own words;
  watched is a small tick, top right. **No buttons on a picture**: not Request, not download, not an x. What else a card can do is behind its **⋯** beside the name (`more`, `CARD_MORE`), which opens a sheet. One word may sit on a picture, top left: a status (Available, Requested) or LIVE; a length, bottom right.
- **No picture:** the name in the art's place on a colour of its own (`noArt`, hue from the name), never an empty box. A person: their letters.
- **A row of cards** runs off both edges of the screen, 12 px apart, and always shows a piece of the next: 2.6 tall or square cards, 1.35 wide ones. Its name is at the left, **See all ›** at the far right, 44 px high.
- **A grid:** three posters across from 360 px, two squares, one video.
- **A list's menus** (`pick()`): how many there are at the left, then an order and a filter as pills. Never a second row of links.
- **Row** (songs, episodes, requests, channels): 56 px and up; a picture or a number, two lines, **one** thing at the end, which is ⋯ when there is more than one.
- **Buttons, one family:** *filled* (48 px, one a screen: the thing this page is for), *tonal* (44), *round* (44, an icon alone, only for what every phone user knows: back, search, close, play, more). Never an outline, on a picture either.
- **A detail page's actions** (`actBar()`): the filled button the full width, then up to five tonal tiles of the same width, 60 px, an icon over a word. Always in this order: Start over, Watched, My list, On TV, Save. A sixth goes in More. In force: the icon in the accent, the heart filled.
  From 900 px, on a TV and on a phone on its side it is one line.
- **Sheet** (`sheet()`): every menu and every question. On a phone from the bottom: 20 px corners, a grip, 52 px lines, at most 85 % of the height; a tap beside it, a drag down, Back and Esc close it. From 900 px a menu opens by its button (`popover()` picks). One that destroys something is the last, in red, and says what goes.
- **Nothing there, an error** (`stateBox()`, `errorBox()`): a mark, what it is in five words, one line on what to do, one button. Never a code, never a paragraph.
- **A wait:** skeletons in the shape of what comes, under the page's own head, at once. The record turns only where there is no shape to show, and only after 0.35 s. A page drawn again in place keeps what it has until the new is there.
- **Words:** what it does, not how. An explanation lives in an empty state or behind ⓘ, not over the content. Times left are "1h 2m left", never 1:02:00.
- **How far a request is** has one list of words, for every kind (`STATUS_LABEL`, `stateOf`): Requested, Waiting for approval, On its way, Partly here, Available, Declined, Needs a look. Never the name of the program behind it.
- **An error** is a sentence and what to do about it (`errSays`). A video that can't play says so over its picture and offers a way on (`filmControls` does it unless the page passes `fails: null`).

## A page about one thing (`hero()`)

- **With a wide picture:** it runs behind the bar and fades into the page's own ground over its lower half; the words sit on the page, in the page's ink, in both themes. On a phone and a TV it stands for the poster. The bar is clear, its buttons on dark discs, until the page's name has gone under it.
- **With only its own** (a cover, a book, a face): 124 px beside the name on a phone, over a wash of its colour.
- **Order on a phone:** kind, name (28 px, 24 when long), facts, actions, summary (four lines, then More), people, more like it. From 900 px the summary comes before the actions.

## Players

- **One thing plays.** What starts last pauses the other.
- **The song's bar:** picture, name, play, next, the queue; the line of where it is along its top edge. Stop is in the queue's head.
- **The small film** on a phone is a bar of the same height over the song's (picture 16:9, name, play, close; a tap opens it), not a window over the page. From 900 px it is a window in the corner. Neither shows the browser's own controls.
- **The film's page:** the picture edge to edge under the bar; under it the name, then one row of tiles (sound, subtitles, quality in one **Options** sheet; On TV; small; full screen).
- The picture stays under the bar as the page scrolls; a tap on the song's bar opens the full player; there is no Small on a TV. Paused on a TV, a mark in the middle says so and the line says OK play.
- **The remote** fits one screen at 360 × 740 with the tab bar there: what plays, the pad (at most 34 % of the height), Back, Home and OK's row, play and its jumps, volume. The rest is in a sheet.

## On a TV (`css/tv.css`, `tv.js`, `tvhome.js`, `tvscreens.js`)

A 1280 × 720 canvas which `zoom` scales, always dark, for ten feet and five keys.

- **The rail, 104 px:** every section with its name under its icon (15 px), always. It never opens, so it never covers or fades a page. In the section you're in, icon and name are lit.
- **The page's top line, 56 px:** the section's name (34 px) and its pages beside it. What you came for starts 104 px down and fills the width: seven posters, six squares or four wide pictures across, 48 px from the edges.
- **A page about one thing** fills the screen: the picture the right two thirds, up to the top edge; name, facts, three lines, who is in it and the actions at the left (660 px); the next row's name and most of its cards under them.
- **Focus, one look:** a 4 px ring in the accent, 3 px clear of it, there in the same frame as the press. A button also turns light (`--text` on `--bg`), a card also grows 6 % and its name lights, a row of a list is ringed whole. One thing is one stop: a card, a row. The focus is never on nothing.
- **Left** from the first thing of a row goes to the menu, on the section you're in; **Right** goes back to where you were. Up and Down stay in the page, or in the menu (`tvMove`).
- **A row with the focus always stands at the same height,** its name over it (`tvShow`). The first row, and the links at the top, show the page from its top.
- **Home** has its own keys: a hero that follows the focus over rows that slide under it (`tvhome.js`). It is the same hero and rows as Home on a phone and a computer.
- **Holding OK** half a second on a card opens its sheet, the one a phone has behind ⋯ (`CARD_MORE`); the first card with one says so, once. A switch, a folded section and a list answer to OK.
- **Nothing that needs a mouse or a phone's hand:** no ⋯ to see, no buttons on cards, no native lists opened, no adding of TVs.
- **An LG of 2022 is Chromium 87:** `js/old.js` rewrites the stylesheets for it, not a script's selectors: no `:is()`, `:has()` or `:not(a, b)` in `querySelector`, `matches` or `closest`. The height of a box with an `aspect-ratio` is its `::before` there: a shade goes on `::after`. `tests/test_ui_helpers.js` and `tests/old_tv.py` hold both.
- **The slowest graphics chip in the house, at 4K:** only `transform` and `opacity` move, 0.2 to 0.3 s. No `backdrop-filter`, no live blur, no animated shadow, nothing moves until a key is pressed. A picture is decoded before it fades in. `tests/perf_tv.py` measures it; a frame over 34 ms fails.
- **OLED:** every 3 minutes the fixed parts drift a few pixels; after 2 minutes without a key the screen dims, after 5 the household's pictures come, slowly, with a clock that moves.

## Home

- **The hero:** one title, its picture, facts on one line, two lines about it, one button. It is the first of the first row, then the one the pointer, the keyboard or (on a phone) a swiped row rests on, after 240 ms. It keeps its height, so the rows never move.
- **Rows:** Continue watching, Next up, what arrived, your list, what's new, what's trending. A dot in the row's colour before its name.

## Motion

Calm, and only when it says something: a page rises 8 px as it opens (0.3 s), a sheet comes up (0.28 s), a card sinks under a finger and lifts under a pointer, bars show what loads or plays, the record turns while something downloads. Nothing drifts, sweeps or glows for its own sake. Under `prefers-reduced-motion` nothing moves.
Curves: `--lift` (`cubic-bezier(.2, .8, .2, 1)`).

## Files

`app.css` tokens · `css/shell.css` the frame · `css/parts.css` the parts · one file an area (`home`, `library`, `player`, `watch`, `request`, `settings`, `remote`) · `css/tv.css` last. An area's file never restyles a shared part.
