# Design language

One page of decisions so every surface, old or new, reads as one product. The map shell
(`css/map-shell.css`, `map.css`, `map-search.css`) is the reference
dialect; everything else migrates to it. Tokens live in `frontend/css/tokens.css`, shared components
in `frontend/css/primitives.css`; both load first. Tests in `backend/test/` keep the rules from
drifting (`design-tokens.test.js`, `i18n-style.test.js`, `page-chrome.test.js`,
`css-conflicting-selectors.test.js`).

## Names

| Thing | Name | Where |
|---|---|---|
| The product | **Consensus Builder** | app, guides, every `<title>` ("Page · Consensus Builder"; the landing pages may put the product first) |
| The organisation | **Urban Game Theory** | one byline per page, the social handles, the API host |
| The hackathon campaign | **Hyperstition: Markets for Possible Cities** | only `deck.html` and `hackathon-demo.html` |
| The betting surface | **Bets**, tagline **Bet on cities** | dated agreement questions, YES/NO shares and buy/sell quotes; "hyperstition" and "prediction market" stay campaign and API words |

Every non-map page carries the same header: logo, "Back to the map", language. No page is a dead end.

## Vocabulary

| Concept | Use | Do not use |
|---|---|---|
| A change to land, buildings, infrastructure or rules | **Design** in the UI. “Proposal” is informal language and an internal code name. | proposal, object, record, replacement, project, scenario as UI labels for a design |
| A named collection of designs | **Plan** | proposal or design for the collection |
| An editable design or agreement unpublished in its current form | **Draft** | use the map's applied state to determine draft status |
| Land | **parcel** (a cadastral unit); **plot** only for the new parcels a design cuts; **site** only for a drawn outline | lot, land, ground, slice, piece, geography |
| Reshaping parcels | **Land readjustment** | reparcellization, subdivide, readjust, repartition |
| The official plan | **official road plan** (with a GUP source tag) | government plan, city plan, GUP alone |
| Datasets | plain name + source tag: "Official cadastre (DGU)", "3D buildings (GDI)", "Map buildings (OSM)" | the acronym alone |
| Consent | **Accept** records an owner decision; summaries distinguish unsigned local records from verified signed receipts. **Vote** = non-binding support; **Support** = money, as **Pledge** or **Donate** | imply verified signing authority or legal ownership from a local acceptance; attest (reserve for lens attestations) |
| Publication and lifecycle display | **Draft / Published / Minted** describe record publication; **Execution recorded** requires matching observed execution evidence, otherwise **Execution reported; verification unavailable** qualifies the `Executed` lifecycle claim. **Expired / Withdrawn / Status unknown** qualify lifecycle; Lists rows leave Status unknown out. | imply payment, title registration or physical construction from either execution badge |
| Map state | **Applied** means this browser has applied the design to its map model. **Apply / Unapply** changes that state independently of publication and execution. | treat Applied as a step toward verified execution or construction |
| Lifecycle verbs | **Apply / Unapply** (the map), **Publish** (the server), **Mint** (the chain), **Execute** | un-apply, remove from map, upload, save to server |
| Views | **2D (map) · 3D (models) · 3D (aerial imagery)**; **Walk** and **AI render** are tools | a globe icon for aerial imagery, realistic, photoreal, abstract 3D |
| Uploaded geometry | **building model** | model (alone) |
| The in-app game | **Simulation** (turns, agents); **Activity** is the log of everything | game, run, batch |
| People | **owner, author, agent, member**; identity = **profile name** | actor (only as the umbrella in the activity log), user, citizen, username, nickname |
| Dismissing | **Cancel** abandons, **Close** keeps, **Done** commits | OK, Dismiss, Back (as dismiss), Keep editing, Leave as is |
| Destroying | **Unapply** (map), **Delete** (a record), **Discard** (a draft), **Reset** (local data) | clear, wipe, erase, remove, rescind |
| Betting | **bet** (yes or no on an agreement), **pool** (the money on it), **chance** (the pool share), **pays** (the payout multiple), **settle** | stake, wager, odds, forecast, market (in copy), hyperstition |

## Copy rules

- Sentence case everywhere, including buttons, tabs, headings and badges. Title Case is a bug.
- US spelling (analyze, center, neighbor, color), matching the majority of the existing strings.
- No trailing colons on labels; the layout separates label and value.
- One ellipsis character "…", never "...". Dashes: " – " (en dash) for ranges, no em-dash asides.
- Numbers, areas, money and dates go through one formatter keyed to the viewer's locale, the UI
  language plus region (`js/format.js`): "3,522 m²" in English, "3.522 m²" in Croatian; money as
  amount then code ("431,000 USDT", "431,000 GBP"), always in the currency of the place it belongs
  to (`js/city-money.js`), never converted; dates as `Intl.DateTimeFormat(locale, { dateStyle:
  'medium', timeStyle: 'short' })`, so "3 Oct 2026" in en-GB and "Oct 3, 2026" in en-US.
- Plurals through i18n plural keys, never "1 buildings".
- Nothing for developers in the UI: no ids, hostnames, "console", "local storage", "in-memory",
  "server ID". Ids sit behind a copy icon; developer messages are gated by debug mode.
- Every user-facing string is an i18n key. The status bar is translated like everything else.

## Visual rules

- **Tokens only.** New CSS takes every colour, font size, radius, shadow, spacing and z-index from
  `tokens.css` (`--cb-*`). A literal in new CSS fails `design-tokens.test.js`. The per-file literal
  counts in that test may only go down.
- **Buttons** are one family, `.btn`, with five roles and a surface has one primary: `btn`
  (secondary, outlined) · `btn btn-primary` (filled) · `btn btn-success` (the filled affirmative:
  Accept, Apply to map) · `btn btn-quiet` (tertiary: no fill, the faint line as border; no button is borderless) · `btn btn-danger` (outlined red). Modifiers,
  orthogonal to the role: `btn-sm` (small), `btn-block` (full-width row), `btn-icon` (square,
  icon only, with an `aria-label`). The selected state of any toggle is `aria-pressed="true"`,
  never a class, and has one look (primary-soft fill, primary border). The close control is
  `close-circle-btn`. Map chrome keeps `map-shell-button` and the view strip's `map-mode-tile`;
  the parcel and ground menus keep `parcel-menu__action`. Nothing else may paint a button
  (`backend/test/ui-vocabulary.test.js`): a component class beside `btn` may position
  (width, grid, order), never colour. No gold, teal or gradient buttons; the only highlight is
  `cb-shimmer`, on at most one control per surface.
- **Action groups** use `cb-actions`: buttons keep their shared centered appearance and natural
  width. `cb-actions--grid` pairs related actions in equal columns, stacking on narrow phones;
  `cb-actions--stack` explicitly requests full-width rows. Panels must not turn every button into
  a left-aligned menu row or override the button family's type size and selected appearance.
- **Links** are `cb-link`: primary colour, underlined, on an `<a>` or on a `<button class="cb-link">`
  when the click runs script (never `href="#"`). `cb-link--external` adds the one ↗ mark and goes
  with `target="_blank" rel="noopener"`; the mark is never typed into a string. `cb-link--quiet`
  takes the surrounding colour inside muted meta lines. A link that looks like a button is
  `<a class="btn …">`. Rows of record links use `cb-link-row`. Every satellite page carries the same
  "Back to the map" link in its header.
- **Dialogs** are built by `js/ui/dialogs.js` (`CbDialog.open`, `.confirm`, `.alert`, `.choice`,
  `.prompt`) on `cb-dialog-overlay > cb-dialog > cb-dialog__header / __body / __footer` with one
  `close-circle-btn` in the header; a message dialog has no header. Sizes `--sm / --md / --lg /
  --xl`; on a phone every dialog is a bottom sheet. Nothing calls the browser's `confirm`, `alert`
  or `prompt`. Dialogs, sheets, and floating panels use `--cb-glass-sheet` with backdrop blur in
  both themes, including phone layouts; `--cb-panel-blur` owns their shared blur. Headers and large embedded sections stay transparent so
  they do not cover the glass; inputs, buttons, and small cards keep their own surface roles.
  Sheets use `map-sheet`; right-dock panels use `right-dock-panel`; anchored menus
  use the parcel menu's chrome. No other overlay families; z-index only from the `--cb-z-*`
  ladder; the backdrop is `--cb-backdrop`.
- **Tabs** are `cb-tabs > cb-tab` with `role="tab"` and `aria-selected`; **segmented controls**
  (filters, modes, choices in a row) are `cb-segmented > cb-segmented__option` with `aria-pressed`
  (or a native radio inside the option); **switches** are `cb-switch`; **choice tiles** (an icon
  and a short label in a grid) are `cb-tiles > cb-tile`; **selectable rows** (a source, a wallet,
  a watched area) are `cb-option`; every status, count, environment and tag pill is `cb-badge`.
  "Selected" is always an attribute (`aria-pressed`, `aria-selected`, `aria-current`, `:checked`),
  never `.active`, `.selected` or `.is-active`.
- **Themes.** Every component reads `tokens.css`; `data-theme="dark"` on `<html>` switches the
  whole app (Settings → Appearance, `js/ui/theme.js`). A literal colour in a component is a theme
  bug. Inline `style=` on a control is never a look: data-driven values only (a lane colour, a
  measured width).
- **Role count.** Reuse the six badge tones (neutral, primary, success, warning, danger, info)
  plus the count variant; lifecycle hooks share those definitions. Feature styles own layout
  and semantic states, with colors taken directly from the shared roles. Do not add local
  palette aliases or a new visual component for an existing control. Parcel/proposal rows have
  one owner in `panels.css`; parcel-detail rows have one owner in `proposals.css`.
- **Form controls** inherit the base rules in `primitives.css`; no per-component input styling.
- **Breakpoint:** phones are `max-width: 767.98px`, desktop `min-width: 768px`. No other edge.
- **Stacking:** `--cb-z-*` ladder only. No 13001, no 100001, no `!important` z-index.
- **Icons:** Font Awesome only; no emoji in labels or chrome, no raster icons.
- **Concept icons:** a design, a plan and an agreement each have one glyph wherever they are named
  (click stack, lists, search, commands, buttons): `fas cb-icon-design` (compass-drafting),
  `fas cb-icon-plan` (book-atlas) and `fas cb-icon-agreement` (handshake), defined once in
  primitives.css. Those three glyphs are not used for anything else.
- **View buttons:** map, geometric-shape and aerial thumbnails sit behind the 2D/3D labels; the two
  3D buttons have distinct tooltips and accessible names. The selected border preserves the image.
- **Motion:** every animation sits under `prefers-reduced-motion: no-preference`.
- Nothing moves when a panel opens: panels overlay the map, they do not push the controls.
- A dialog opened from a sheet leaves the sheet open underneath (a press inside the dialog is not
  an outside click). After a wallet transaction the dialog becomes the receipt: what went in, what
  changed, read back from the chain, and a Done button. It never closes itself.
- Everything worth passing on has a link to exactly itself, and the link opens on that thing: a bet
  is `/bets/<agreement account>?city=…` (`js/bets/bets-link.js`), which opens the bet's own dialog
  and unfurls with the agreement's question, chance and pool. "Copy link" sits on the row, in the dialog
  and on the receipt; the copy feedback is the shared "Copied". The bet dialog also has Post on X.
- Share on a design, a plan or an agreement ends in the Share box (`js/ui/share-dialog.js`): the
  link, already copied, with Copy link, Post on X (X's prefilled compose page, posted as the person,
  "via @urbangametheory"), the device's own Share… where it has one, and "See posts that link here"
  (search icon, a link apart from the buttons), an X search for posts carrying the link. The plan dialog shows the same panel once the plan is
  published. Proposing an agreement only copies its link: mint and fund follow in the panel, and its
  Share button sits beside the CID.
- A bet is a thing of its own, the way a market is on Polymarket or Kalshi: the Bets list is for
  finding one, the bet dialog (`js/bets/bets-dialog.js`) is where it is read, placed and collected.
  The dialog carries the chance, pool, payouts, deadline, rule, the wallet's bets, the links and the
  way back to its rivals; the stake form shows the live "to win" with the stake counted in the pool.
  A pool with bets on one side only reads "Only yes bets so far", never "100% chance".
- The list hides what nothing can be done with (agreements without a pool fold under a count), orders
  contests by money, and filters All · Open · Settled · Mine. On desktop it is wider than the
  control sheets and centred on its dock button.

## Click-stack sections

The 2D and 3D click stacks use the same section cards, accordion headings, selectors and
relationship lists. Ground, selected parcels, cadastral parcels, formed parcels, built stock,
permitted buildings, designs, plans and plan-scoped agreements use this frame. Native headings
contain the expand/collapse buttons; labelled regions contain expanded content. Measurements
use definition lists or tables with row and column headers, and sliders have associated labels.

The typography scale is `--cb-text-lg` for item titles, `--cb-text-base` for body text, values
and actions, and `--cb-text-sm` for captions, source notes and measurement labels. Actions use
`btn` and its shared variants, tabs use `cb-tabs`, and status/type pills use `cb-badge`.
Relationships use the same action family, with layout supplied by `click-stack__chip`.

`tokens.css` is the theme entrypoint. `map.css` owns the shared section frame and hosted-panel
insets; provider stylesheets own internal layout without duplicating a panel frame. Static
presentation belongs in these external stylesheets, including generated design and parcel
content. Visibility uses `hidden` or semantic state classes. Map geometry and renderer pane
ordering are separate from stack presentation; they are not UI-style escape hatches.
The owner-approval meter's percentage width is the sole allowlisted inline style in hosted
content; `click-stack-semantics.test.js` checks that interface and rejects other inline styling.

This presentation pass changes no authoring operation or saved record. MCP parity was checked
against the existing parcel, design, plan and agreement editing primitives; no MCP schema or
operation change is required.

## Map highlights

Map-object selection and hover use the model view's yellow (`#ffdd00`) in 2D, model and aerial
views, in both themes. `MapHighlight` in `shared-utils.js` supplies Leaflet and Three.js colours;
`--cb-map-highlight` and its halo tokens supply CSS. A dark halo keeps outlines visible over light
surfaces. Solid versus dashed boundaries and filled versus hollow shapes distinguish the selected
design from its source parcels. Ownership, planning roles and invalid geometry retain their own
meaningful colours when they are not selected.

**Object lists** (a list of designs, plans, agreements, parcels or other map objects, in a panel,
sheet or stack card): hovering or focusing an item outlines its object; clicking the item outlines
it and keeps it outlined (the item shows pressed), moving the map only when the object is out of the
visible area; clicking it again lets go. A click never navigates. Each item has its own **open**
button (an arrow, “Open …”, `ObjectList.openButton`) that goes to the object, its section or
dialog; a list with nothing to open has none. The item's name is a `btn btn-quiet` (or `btn`) button
and shows pressed with the shared `.btn[aria-pressed="true"]` look. All of them bind
`ObjectList.bind` (js/ui/object-list.js):
- the click stack's related items (2D and model view, `ClickStackRelations.bindPreview`);
- the Lists sheet (the card is the item, Open its button; a hover shows only what this browser
  already holds);
- the design panel's source parcels, formed parcels and designs, and designs sharing its references;
- the Proposals lists of a parcel, a selection and a site, a design's "On parcels" breadcrumb, a
  site's bound parcels and Activity's design rows (`ParcelSetProposals.bindOutlines`);
- the OSM blocks ranking and the land readjustment plot tables.

Two exceptions: Activity's watched areas have no shape in their list (only the open arrow), and the
planning configurations are a choice (one is always shown), so they add only the hover outline.

A **view pill** names a setting that changes how the map reads while it is on, at the top centre
with × to turn it off (`js/ui/view-pills.js`, `.map-view-pill` in css/map-shell.css): Highlight by
use and Highlight by ownership type. Ordinary layer switches get none; what they show is on the map.
In the model view, and on a phone, the pills take the row under the top buttons. Highlight by use
(`js/building-use-highlight.js`, Buildings and zoning → Display → Highlight by use) colours the storeys
of the ticked storey uses, existing buildings and designs alike, and fades everything else; its
palette is the legend beside each tick.

## Messages

- Three families share one typography, `.cb-toast` in css/primitives.css: every floating message is
  `--cb-text-md`, wraps to at most three lines and never exceeds 480px (560px for the banner card).
  Nothing else floats a message of its own.
- A **notice** announces an outcome (`showEphemeralMessage(message, duration, type)` in
  js/ui-helpers.js): top centre under the top row and the banner card, a dark pill with `success` /
  `warning` / `error` colours, `aria-live` polite. `js/ui/notice-queue.js` keeps one on screen: a new
  notice replaces the current one after at least 1.2 s, and a repeat of the notice showing or
  waiting is dropped. A notice is written to the Activity log, never to the status line.
  On a phone with Lists open, the notice sits above the dock to leave the tabs available.
  A notice may carry one action, the way back from what it announces (**Undo** after an unapply):
  a fourth argument `{ label, run }`, drawn as a small shared button after the text. Its click
  runs the action and takes the notice down.
- The **status line** (`#floating-status`, `updateStatus`) says what the app is doing now: above the
  dock, a light pill (`cb-toast--status`), replaced and never stacked; a click copies it. Holders of
  `beginStatusActivity` are counted; while any is open the line is `is-busy` with a spinner, and
  8 s after its last line with nothing busy it turns `is-idle` and fades. Loaders draw no pill of
  their own: 3D start-up, building loading, photo tile streaming and a slow road apply write the
  status line.
- A **banner** is a persistent notice with an action. Parcel, imagery and building source failures
  (one section per kind), the other-tab lock and the explore banner mount as sections of one card
  under the top row (`js/ui/banner-stack.js`, `.cb-banner-stack` / `.cb-banner`), which sets
  `--cb-banner-stack-height` so notices sit below it. On a phone the card starts right of the mode
  strip, so it never covers the 2D and 3D tiles.
- Every message copies its text on a click: a notice, the status line, and any status or alert line
  in a panel or an editor (`role="status"` / `role="alert"`, one page listener in js/ui-helpers.js
  `messageTextAt`). The copy cursor says so and "Copied" confirms it; a control inside a message
  keeps its own click, and a click that ends a text selection does not copy.

## Phone layout

- The bottom dock contains **Lists**, **Activity**, **Bets** and **Market**. On a phone the buttons share a
  full-width translucent bar (`--cb-glass-veil`). On a wide map the buttons sit together
  at the centre of the bottom edge. Its height is `--map-shell-bar-height` in both layouts, and
  `--map-shell-bottom-clearance` keeps the tray and toast above it. The credits and scale sit
  directly on the map in opposite corners, above the bar on a phone and in the pills' row on a
  wide map. The credits use `--cb-text-halo`. The scale has black lettering and a black ruler
  with thin white edges in both themes.
- Mobile map panels, navigation sheets, lists and task forms use one top-handle interaction, as
  Material 3 and iOS sheets do: a 32 × 4 px grabber in a 44 px touch strip. The sheet follows the
  finger; released, it rests at half or full height, whichever is nearer, or the next one in a
  flick's direction, gliding there in 200 ms (no glide with reduced motion). A drag below the
  compact limit, or a flick down from half, closes through the surface's existing cancel/close
  handler (`mobile-dock-sheet.js` `restingHeight`). A tap alternates half and expanded height;
  keyboard arrows resize, Home/End choose compact/expanded, and Escape closes. Hosted cards share their
  outer sheet's handle. A second visible X is omitted; its accessible close action remains available.
  A long downward drag or a flick down from half height folds the watched-area panel to its header.
  The compact header sits above the navigation dock and keeps Expand and Close visible.
- Map-context panels start at half-height. Navigation lists, Settings and long forms start expanded.
  A sheet about something on the map (the click stack, a parcel or design panel, an editor)
  covers the navigation dock, as a place sheet does in a maps app, and the dock returns when it
  closes; the dock's own sheets (Lists, Activity, Bets, Market) stop above it, since it moves between them.
  Blocking forms may fill the phone. Headers
  and actions stay reachable while content scrolls. Visual-viewport changes re-clamp the sheet.
- Short confirmations keep direct action buttons and have no resize handle. Primary and compact
  phone buttons and form fields have at least 44 px touch areas; form text is at least 16 px.
  Shape-editing controls retain map context and close through their own cleanup when dragged down.

## Map shell structure

- The 2D map, model view and aerial view share the bottom navigation, city chip and Search.
  City browsing puts cities with agreements first. The city label includes the country.
- **Layers** and **Buildings and zoning** sit beside each other in the left toolbar. On desktop,
  both panels open directly below the toolbar, beside the left view strip (never over it, so the
  view can change while a panel is open). On phones,
  both open as bottom sheets.
- The left view strip chooses 2D map, 3D models or 3D aerial imagery, with **Compare** (2D and 3D
  model view) at the top of the strip and **Sun and shadows** (3D model view) below. Clicking the
  bottom-right 2D map scale bar opens **Measure** (distance measurement and pinpoint), keeping it
  out of both the left strip and the bottom dock.
- **Buildings and zoning** opens with the **Permitted** card at the top (source selector, **Zoning
  map** toggle, **Massing** row with the reroll dice beside its appearance selector, unified colour
  legend and status/Retry), followed by **Built** (building sources, height survey and 3D context
  radius) and **Proposed** (reroll dice beside its appearance selector and 3D non-buildable plots).
  Below the three roles sit **Highlight by use**, **Facades** and **Floor plans**.
- **Layers** groups the surrounding map and scene by subject (Base map, Parcels, Parcel blocks,
  Parks and squares, Roads, Schelling plan, Scenery and sound), with a quiet link to **Buildings and
  zoning** at its foot. The same layer headings and utility launchers are available in all views.
  A mode-specific section or sheet opens with a **Switch to [view] to use this** button that opens
  its controls in the target view. Photo parcel boundaries sit under **Parcels**.
- A visitor can search for a place or parcel, select a parcel on the 2D map, or click open ground
  and choose **Draw a parcel**. Selecting a parcel opens its tools under **Actions**.
  **Lists → Designs** shows the newest designs first. **Filters** also offers sorting by title.
- Activity is one dock panel with Events, Actors and Watched areas tabs. Events and Actors share
  search and filters; Actors shows an actor’s activity after selection. Start with live events from
  all cities. Keep advanced filters folded, disclose bounded retrieval, and preserve the visitor’s
  view and filters across closes. Scoped actor, agreement and run links temporarily replace
  conflicting filters; clearing their scope restores the ordinary view. Desktop expansion is
  optional; phones use the available screen. Simulation and Technical status belong together under
  Settings → Advanced. Simulation history remains inspectable while the engine is paused or off.
  Plan actions live in **Lists → Plans**.
- During 2D editing, the active editor temporarily replaces the bottom dock with its existing
  finish/apply and cancel controls. Reuse the editor's actions; do not add a second generic Done or
  duplicate finish/cancel commands. A 3D preview keeps the current draft so returning to 2D resumes
  the same edit.

## Right-screen panels

Right-side map surfaces form one column with the click stack: 400px wide on desktop with a 10px
right gap, sized by `--right-dock-width` and `--right-dock-gap` in panels.css. The semantic
`right-screen-panel` class (right-screen-panel.css) supplies their typography, glass, border,
radius, shadow and header and body spacing; the same surface rule paints the click-stack cards,
which keep the stack's transparent gaps and the selected object's yellow focus ring.
`right-dock-panel` is the inspector hook for phone-sheet behaviour. A panel declares no width of
its own, and hosted content fits its parent stack card.

The class covers both click stacks; the parcel, design, road and source inspectors; block details
and the urban-block browser; road analysis; agreement creation and properties; custom-site panels;
map geometry editors and the design draft editor; watched-area details; the Schelling layer panel;
and the plan critic's result card. Lists and Settings share the column's right edge and top
clearance. Bets and Activity keep their wider frame centred on the dock. Wide comparisons and
tables belong in a centred or full-screen dialog, never in a wider right column; left-anchored
utilities and centred dialogs are separate presentation types. On a phone these surfaces keep the
shared resize handle and viewport limits.

Lay out parcels uses one right-side editor panel. Its Editing tab contains the layout and drawing
controls; New parcels lists the editable result; Old parcels shows the read-only input parcels.
Switching between Editing and New parcels preserves the active tool and undo history. The shared
header collapses that panel's body, leaving Done and Cancel available in its footer.

## Element names

The names to use for the shell's elements in follow-up discussion.

| Name | What and where |
|---|---|
| **search box** | top-left omnibox (`#map-search-slot`): cities, parcels, places and commands |
| **Buildings and zoning** button and sheet | beside the search box (`#planning-views-button`, `#planning-views`); owns Permitted (source, Zoning map, Massing, legend, status/Retry), Built (sources, heights, 3D radius), Proposed (3D non-buildable plots), Highlight by use, Facades and Floor plans (X-ray) |
| **Compare** button and sheet | top of the left view strip (`#compare-button`, `#compare-sheet`). The sheet opens beside its button on desktop and at the bottom on phones. |
| **user bubble** | top-right `#username-display`: profile name or Guest |
| **Layers** button and sheet | beside **Buildings and zoning** in the left toolbar. Opens controls for the surrounding map and scene, with a quiet footer link to Buildings and zoning. |
| **Settings** button and sheet | top-right; Appearance, Data & assumptions, Help & about, and Advanced (Local (browser) data, Simulation, Diagnostics, Reset browser data) |
| **view strip** | left edge: Compare (2D and 3D model view), 2D map, 3D models, 3D aerial imagery (`map-mode-tile`), AI render, Sun and shadows (3D model view), and Walk-through |
| **scale / Measure** button and sheet | bottom-right 2D map scale bar (`#measurement-button` wrapping Leaflet's scale line, opening `#measurement-sheet` above it) |
| **bottom dock** | **Lists**, **Activity**, **Bets** and **Market** each open a dock sheet. |
| **running dot** | the pulsing dot on the Activity button while the simulation runs |
| **status line**, **notice**, **banner card** | the three message families (see Messages) |
| **click stack** | the right-screen panel (`#click-stack`) listing what lies under a click |
| **parcel menu** and **ground menu** | anchored menus at a click on a parcel or on open ground |
| **parcel panel** | the right-screen `#parcel-info-panel` |
| **site panel** and **site proposal panel** | drawing a proposal's site (`#site-panel`) and its right-screen twin (`#site-info-panel`) |
| **command palette** | Ctrl/Cmd-K, or the map search |
| **world view** (globe) | the full-screen globe coloured by parcel-data coverage |
| **explore city** and **explore banner** | `?city=explore`: the map without parcels, with its banner in the banner card |

## Status (2026-10-13, branch `ui-vocabulary`)

The vocabulary above is what the code uses, not only what it should use. `backend/test/ui-vocabulary.test.js`
(with `backend/test/helpers/ui-vocabulary.mjs`) ratchets ten lists that may only shrink: classes that paint a
button, full-screen layers, z-index literals, bare `a` colours, `href="#"`, `target="_blank"` without
`noopener`, typed ↗ marks, class-keyed selected looks, native confirm / alert / prompt calls, inline styles on
controls. After lowering one, rerun `node backend/test/helpers/ui-vocabulary.mjs --write`; after lowering
colour, z-index or `!important` literals, `node backend/test/helpers/design-audit.mjs --write`. The e2e
control contract follows a markup change through `node e2e/scripts/migrate-control-contract.mjs --write`.

What the lists still allow, on purpose: the globe's city labels and its own backdrop, the phone's expanded
search bar, Leaflet's zoom buttons (themed through Leaflet's selector), and the lane swatch's data-driven
inline colours.

## Deferred (known, not yet done)

- An editable proposal title on the card (the auto-name is "Type · parcel N" for now).
- The remaining untranslated status strings in road-detection.js (needs a file-level helper).
- Trailing colons on the road and track proposal dialog labels; "Say yes" in the lens flow (the vocabulary
  says Accept); the emoji goal icons in data.js and the emoji map decorations.
- Fixed-height boxes (`CbDialog.open({ fixedHeight: true })`) for the dialogs whose content loads or grows
  while open: done for the lens dialogs and the welcome dialog; still to do for the minted list, share,
  create proposal, bets, wallet, parcel compare, status log and the five editors.
- The campaign pages (deck, deck2, deck3, hackathon demo, pitch variants) keep their own dialect by decision.
- Application CSS has no literal palette outside `tokens.css`; campaign artwork keeps its
  independent palette by the decision above. `design-tokens.test.js` enforces this boundary.

## Migration order (done)

1. Names and this page. 2. Tokens, primitives, the three verified bugs, lints. 3. The spine flow:
parcel menu → parcel panel → editors → proposal card → proposals list; one formatter. 4. Sheet
contents. 5. Satellite pages under one header. 6. Mobile. 7. The control vocabulary everywhere
(buttons, links, dialogs, tabs, segments, switches, badges, selected state) with the ratchets that keep it.
