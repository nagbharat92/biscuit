# Biscuit

## Product

Biscuit, a pixel art tool for our games. Grow one useful feature at a time.
The current scope is local project management, Foundry-backed image generation
and editing, and a bounded four-view character-sheet workflow through the loopback
backend. Animation is not built.
Home lists saved projects and has "New project" and "Import backup" actions.
The project overview's sticky header contains Back, the project name/metadata and
Project settings. Open artwork through its rows; do not add a Continue button.
The new-project screen says "Pick a style". Select 1-bit by default.
Exactly one card remains selected. "Start making" atomically creates a saved project
and its first artwork after a naming dialog is confirmed, then opens the workbench.
Routes: Home `#`, new project `#new`, overview `#project/<id>`,
settings `#project/<id>/settings`, canvas `#project/<id>/artwork/<id>`.
Legacy `#make/<depth>` links open the new-project screen without creating data.
Chat is on the left and the canvas on the right. On narrow screens the canvas
stacks above chat. Do not add a top logo/style header inside the workbench.
Chat and canvas start at the top of the viewport. Project style is persisted data.
The chat sidebar has a visible "Chat" header with the shared back icon button,
which returns to its project overview after pending changes save. Show project
context, a persisted artwork name with Rename, and save status in the sidebar. Keep the canvas
section name visually hidden. Do not add "Open image" or a separate canvas-import flow unless
explicitly requested again. The canvas is reserved for generated character output.

## Workbench scope

- Generate first saves the draft, then opens a disclosure/confirmation showing the
  exact prompt, selected style, project notes, references, selected current image,
  previous selected prompt and read-only project instructions.
  State the Azure deployment recipient, pay-per-use billing and global processing.
  Do not send any user text/image to Azure until this explicit confirmation.
- The existing deployment is `biscuit-image`, model `gpt-image-2` version
  `2026-04-21`, in `bharats-playground-resource` / `bharats-playground`,
  Global Standard at one request per minute with DefaultV2 guardrails.
- A request with no images uses generation. References or a selected previous
  version use image editing. The selected output version is the edit base.
  Send its previous prompt as context and instruct the model to preserve character
  identity, proportions, outfit, viewpoint and style except for requested changes.
  Use n=1, quality=low, size=1024x1024 and PNG. No automatic billable retries.
- Pending generation shows honest status and guards duplicate actions, editor
  changes, navigation and dismissal. Failure retains the prompt and prior versions.
- Messages, unfinished prompts, artwork names and references autosave locally and
  survive navigation/reload. References are IndexedDB Blobs, never server uploads.
  Do not store private images in the public assets directory.
- Reference PNGs are limited to 8 MB and 1024 x 1024 pixels, checked before decoding.
  Up to four references are retained. Surface validation errors.
- The canvas displays the selected generated version, Previous/Next and Download
  PNG. No canvas-import or drawing controls. Up to 20 generated versions per artwork,
  each a PNG Blob no larger than 16 MB. Refuse another generation at the limit;
  never silently discard an earlier output.
- New outputs pass through `palette.js` before display/save/export: 1-bit uses pure
  black/white only, 2-bit at most 4 opaque RGB colors, 4-bit at most 16, 8-bit at most
  256. Native Canvas applies deterministic non-dithered quantization and binary alpha.
  Transparent pixels are normalized; no fake background removal or grid reconstruction.
  In Image / edit mode, PNG dimensions are retained. Files remain RGBA, not strict indexed exports.
  Existing saved outputs are never silently converted. Mark old versions as pre-enforcement.
  Record color count, processing flag and exact instructions snapshot on each new version.
  Do not claim exact native sprite grid or guaranteed transparent background.
  GPT Image 2 does not support the older `background=transparent` parameter used by
  GPT Image 1. A disclosure near the output states these limitations.
- Chat records the selected style and reference count for each description.
- Keep references visible near the composer, not duplicated as images inside chat.
- An artwork supports 1,000 messages. Reject additional sends before modifying state,
  keep the draft, and explain that another artwork is needed.

## Project storage

- `storage.js` owns native IndexedDB database `biscuit-projects`, schema version 1.
  No server, account, cloud sync or dependencies. Stores: `projects` (metadata,
  settings, last artwork, timestamps/revision), `artworks` (projectId index, name,
  draft, messages, PNG reference Blobs and optional generations). Existing records
  without generations normalize to an empty array; no destructive schema migration.
  Projects carry a generated read-only instructions document. Older projects derive
  the latest document on read and persist it with their next normal write.
  Object URLs are temporary view handles, never the persisted image content.
- Resolve mutations only on transaction completion. Project creation, import and
  cascading deletion are atomic. Never wipe/reinitialize the database on failure.
  Close on version changes so later schema upgrades can proceed.
- Revision checks prevent stale tabs from silently overwriting metadata/artwork.
  Artwork saves verify both parent and artwork exist; they cannot resurrect deletions.
  Artwork touches do not increment project metadata revision.
- `autosave.js` serializes writes and coalesces typing for 500ms; structural edits
  save immediately. Flush before in-app navigation and when the document hides.
  Warn on page exit while changes/uploads are pending. Never promise crash-proof saves.
- The compact "Saved" indicator means a transaction completed on this device,
  not a backup or cloud sync. Autosave emits saved/saving/dirty/error states, not UI strings.
  Save failures remain visible, preserve pending edits and block in-app navigation.
  Offer retry; replacing conflicting unsaved changes needs explicit confirmation.
- Settings autosave bit depth and notes. Renames commit through the shared naming dialog.
  Style changes affect
  new descriptions; existing messages retain their original depth metadata.
- Delete requires a named, explicit irreversible-deletion confirmation. Delete all
  child artwork, messages, drafts and reference Blobs, but no unrelated project.
- Storage belongs to the current browser profile and origin (scheme/host/port).
  Localhost and GitHub Pages do not share projects. Clearing site data deletes them;
  private sessions generally delete data on exit. Browsers may evict best-effort data.
  "Protect local storage" requests persistence; denial is not a save failure and
  protection never prevents explicit site-data deletion.
- `backup.js` downloads `.biscuit` JSON backups with a versioned format and embedded
  PNG bytes. Import validates records and PNGs, creates fresh IDs atomically, and
  never overwrites existing projects. The current backup-file limit is 64 MB.
  Backups contain private chats/references; don't publish them.
- Generated version PNGs and their prompt/depth/model/timestamp metadata are
  included in backups and imports. Existing version-1 backups without generations
  remain valid. The 64 MB file limit still applies, with an explicit size error.
- Version instruction/palette snapshots are preserved, not regenerated as historical
  data. Imported project instructions are rebuilt from the active rulebook and style,
  never trusted as executable policy. New constrained PNG metadata is checked against
  the decoded image on import; reject mismatches rather than changing the stored art.

## Four-view character sheets

- Explicit workbench modes keep legacy Image / edit unchanged. Sheet: front requests
  one 1024 square image, reduces fixed 16px blocks into 64 square, then applies
  the chosen project's palette budget. No automatic depth changes, cropping, background
  removal, silhouette recentering or dithering.
- New sheet generations retain the original validated provider PNG as optional
  `sourceBlob` (16 MB maximum, dimensions checked against sheet metadata). Keep exact
  bytes in IndexedDB and `.biscuit` backups; include source bytes in the existing
  64 MB backup budget. Older outputs without sources stay unchanged and explicitly
  say original source unavailable; never synthesize a source from logical output.
- `character-sheet.js` defaults to deterministic alpha-weighted area reduction:
  sum RGB times alpha over each exact integer block, divide by summed alpha, then
  apply the palette. Invisible RGB cannot tint output. Half-block alpha coverage
  rounds to opaque; fully transparent blocks remain zero. White is artwork, not
  inferred background. Area reduction can still lose thin details.
- The explicit Ink / outline preserving alternative first maps source samples to
  target palette colors, then retains the darkest qualifying ink (luminance below
  128/255) covering at least 1/8 of the whole block AND its opaque alpha weight.
  This rejects a lone speck; it can thicken lines and retain sufficient noise.
  It is a bounded heuristic, not AI reconstruction or a guarantee of correction.
  Historical center sampling remains available as a comparison.
- Compare source / 64px opens the shared modal with original actual dimensions
  (scaled preview), current candidate and alternative 64px conversions at integer
  scale, with optional 64px grid. Download source is separate from logical PNG.
  Previewing/choosing never writes. Save as new candidate is explicit and entirely
  local, preserving previous pixels/approval and adding an unapproved version to
  the existing 20-version limit. Flush autosave, check depth and both revisions,
  and persist only after transaction completion. Busy work guards Escape/navigation;
  failures retain source/current candidate and show no success-shaped fallback.
- Approve front explicitly after visual review. Its generation ID remains the anchor
  independently of the selected history version. Any project-settings revision change
  invalidates that approval for new sheets, even if depth changes back. Saved art and
  historical approvals are not rewritten. A newly reviewed front may be approved again.
- Sheet: views requires a current approved front and a separate Azure confirmation.
  One call asks for a fixed 1024 square 2x2 layout: front, left / right, back.
  Reduce each fixed 512 cell in 8px blocks using the approved front's method
  (area default when the older front has none), map new views to the exact approved
  RGB palette, and copy the approved front pixels unchanged. Export exactly 256x64
  RGBA PNG; each cell is 64x64 ordered front, left, right, back. No animation.
- Anchor convention: cell-local top-left origin, intended center/foot baseline (32,60).
  This is model guidance, not automatic alignment or a measured visual guarantee.
- Real alpha, nonempty frames, edge contact and palette are checked. Opaque white or
  checkerboard outputs fail; never pretend to remove backgrounds. Failed alpha/edge
  candidates remain downloadable. Wrong-size or empty-normalization provider results
  remain raw failed drafts in history. They cannot be approved.
- Preview labels/grid are DOM overlays, absent from PNGs. Show frame resolution and
  1x/2x/4x nearest integer zoom (1x is actual size). Manual consistency approval checks
  identity, pose, outfit, scale, baseline, clipping, background and pixel quality.
  Packing alone guarantees none of those. No live quality/alpha capability is established.
- `rubrics/front-v2.md` and `rubrics/turns-v2.md` are the active actual Markdown rubrics;
  v1 files and historical snapshots remain unchanged. New briefs request bold filled
  silhouettes, broad connected regions, simplified clothing and minimal face details,
  no sketch/hair-strand texture, and deliberate black/white flat design at 1-bit.
  `rubric.js` loads them at runtime and composes current depth/budget. Model rubric
  opens a read-only shared document dialog with semantic headings and bullet lists.
  Only limited Markdown is rendered, via textContent; no HTML or link execution.
  The confirmation shows the same rubric content. Backend reconstructs and requires
  exact filename/version/stage/depth/content equality before credentials or inference.
- Provider size remains 1024x1024 and quality remains low. No native 64px generation,
  measured artistic quality, provider alpha support or universal conversion fix has
  been established by fixture tests. Compare a worthwhile front before buying views.
  Do not add or invoke PixelLab/Retro providers without separate explicit permission.
- `character-sheet.js` owns normalization, technical checks, optional version-1 sheet
  metadata, reference validation and metadata JSON export. PNG + JSON downloads are
  separate; JSON documents layout, palette, source sampling, anchor and review state,
  not generic engine interoperability. New metadata and front approvals survive
  autosave/reload and `.biscuit` backup/import; imports validate actual pixels, geometry,
  checks, palettes, references and decoded front equality. Legacy records remain valid.
- Optional `sheet.conversion` records method/version and provider/local origin.
  Source-bearing saves/imports re-decode dimensions and reproduce the conversion,
  rejecting mismatched source/pixels, forged methods, palette or copied-front drift.
  Exports describe old v1 metadata as historical center sampling and label local
  conversions as no new model invocation. Never retroactively reprocess history.
- Before sending a confirmed request, recheck project and artwork revisions and front
  identity. Approval writes atomically check both revisions. Changes during a model call
  do not discard the returned historical candidate; stale front approval cannot authorize
  a new request.
- Tests: `node --test tests/sheet.test.js` and
  `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p 'test_*.py'`.
  `tests/browser-sheet.js` exports `runBrowserTests()` for a disposable browser context
  on the same localhost origin. It creates only synthetic fixture art, validates real
  Canvas/IndexedDB/backup behavior, and intercepts generateImage locally. Browser UI
  checks must also intercept `/api/status` and `/api/generate`; never use live inference.
- `tests/comparison-ui.js` exports `runComparisonUiTests(browser)` for a Playwright
  Browser. It creates/closes its own isolated context, aborts all API routes and
  checks actual workbench preview/no-write behavior, local save/retry/quota failure,
  historical source absence, 20-version limit, both stale revisions, depth changes,
  focus/Escape guards and desktop/mobile dark integer-scale rendering.
- `images.js` validates PNG signatures/dimensions before decode, shared by reference
  attachment and backup import.

## Project instructions

- `project-rules.json` is the versioned system-owned source for project-type rules,
  current character-art profile, bit-depth constraints and identity-preserving edits.
  `project-instructions.js` and the backend produce the same logical document named
  `project-instructions.txt` for each project. It is stored with the project, not
  written to a public folder as private project data.
- Instructions are visible under Project settings > Project instructions and in
  request confirmation, as text only. No editor or updateProject instructions field.
  User-editable notes are an additional brief, never a replacement for system rules.
- New projects build instructions automatically. Changing the selected style updates
  the document, not historical images or historical instruction snapshots.
  New system rules belong in the shared rulebook with a version bump.
  Do not infer a new permanent character preference from an ambiguous edit.
- Backend reconstructs canonical rules for the submitted bit depth. Missing/stale/
  changed documents cause an explicit409 before a model request, so older clients
  must reload instead of sending ungoverned requests.
- Refresh persisted project metadata before generation: don't let an old editor tab
  silently keep using settings that changed elsewhere. Never silently change project
  bit depth based on a user complaint or the colors of an existing output.

Storage research: MDN's IndexedDB API, IDBTransaction, Storage quotas and eviction
criteria, and StorageManager.persist() references:
https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction
https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist

## Interface

- All UI is 1-bit: black and white only, regardless of the selected character bit depth.
- Support light and dark appearances using only black and white. Always follow the
  browser's `prefers-color-scheme` setting automatically, including live changes.
- Do not add a theme button, saved theme override or JavaScript theme controller.
- Keep colored artwork unchanged between themes. Never filter image content.
  Style previews have transparent backgrounds. The 1-bit card preview alone swaps
  black and white to contrast with its card on selection and browser theme changes.
- The pixel style applies to geometry, not just color. All corners, borders, icons,
  controls and interaction states must use crisp, grid-aligned pixel shapes.
- "Rounded corners" means stepped pixel corners, never smooth CSS `border-radius`.
- Use a single 4px corner step in the shared frame, not the previous three-step
  12px corners. Keep cards, fields and buttons square-looking rather than pill-like.
- Before every UI change, review these rules and inspect rest, hover, selected and
  keyboard-focus states at desktop and mobile sizes. Apply them to every new screen.
- Do not add gray, colored accents, gradients, translucent effects or shadows.
- Artwork previews may use their selected palettes; this does not change the monochrome UI.
- Use the locally bundled Silkscreen pixel font everywhere. Keep its OFL license.
- Minimize copy. Prefer visual examples and short labels to explanatory paragraphs.
- Projects and artwork use the same shared full-width, compact stacked rows and
  content width. Never use small item cards or a multi-column gallery for them.
  New project / New artwork is always the first row, including an empty project
  list. New artwork opens a naming dialog, never an inline creation form.
  Do not leave create controls floating outside the list.
- Home is minimal: Biscuit wordmark, Projects heading with Import, and stacked rows.
  No tagline, large empty-state box, storage paragraph or "Saved locally" disclosure.
  Storage help belongs in project settings, not the home list.
- Center-align the welcome page, including the large title, description and cards.
  The workbench uses left-aligned chat text and a centered artwork preview.
- Show bit-depth choices as side-by-side visual cards, wrapping on small screens.
- Keep screens simple, readable and friendly. Use clear language and native controls.
- Character palette settings affect artwork, never the interface theme.
- Keep keyboard navigation, visible focus and responsive layouts working.
- Page and panel headers stay sticky in their own scroll containers, including
  their navigation actions. Stack secondary toolbars below primary headers and
  primary headers below save-error notices using measured offsets and opaque backgrounds.
  Keep focused controls scrollable below sticky content.
- Page titles belong inside their primary header beside Back and related actions,
  not in a separate title row below it. Project settings follows the same pattern
  as the project overview, with save status retained in its header.
- All page/panel headers use one shared height token: 96px on desktop, 128px at
  viewport widths up to 600px. Mobile reserves an action row rather than letting
  content-dependent wrapping change header height. Long titles truncate visually.
- Inspect actual browser rendering and interactions before handing off UI changes.

## Unified UI rules

- Ordinary page content AND header contents use `.page-container`: maximum 880px,
  with 24px gutters. Projects, new-project style selection, overview, settings, error
  and audit pages must not define competing widths. `.page-content` owns 32px block
  spacing; do not add duplicate section margins.
- The full-bleed chat/canvas editor and catalog sidebar are deliberate tool-layout
  exceptions, not alternate form widths. Catalog preview content still uses the rail
  within its available pane. Chat panels use the same spacing/control tokens.
- Buttons, link buttons, icon buttons, single-line text frames and style choices
  are exactly 48px high. Large buttons are an explicit 56px variant, compact
  reference removal is 32px, and list rows have a 72px minimum. Labels/errors sit
  outside the control frame and do not alter its measured height.
- Mandatory names belong in `createNameDialog`: create project, create artwork,
  rename project, rename artwork. Never autosave an inline mandatory name. Display
  the persisted name in `createSettingRow`, and change it only after successful save.
- Naming dialogs use native modal semantics with `novalidate`, custom whitespace/
  length checks, shared pixel field errors, `aria-invalid` and error descriptions.
  Never call `reportValidity` or use browser tooltip bubbles for app form errors.
  Storage/operational errors appear in the dialog without marking a valid name invalid.
- Naming submit is serialized, has a stable-width Saving state, and cannot be
  dismissed during commit. Escape/Cancel work while idle and restore trigger focus.
  Destructive confirmation initially focuses Cancel. Route changes close idle dialogs.
- Fixed bit-depth choices use `createStyleOptions`, a pixel-styled native radio group,
  not an OS dropdown. Native arrow-key interaction and change events remain intact.
- Sections, headers, name/value rows, notices, statuses, fields, controls, disclosures,
  creation/confirmation dialogs and item rows come from shared factories. Page CSS
  composes them; it must not fork component appearance.
- Keep technical/storage explanations in adjacent disclosures. Keep error/recovery
  messages explicit, and never hide an actual save failure for visual tidiness.
- Browser file pickers and the leave-page safety prompt are user-agent UI and cannot
  be pixel styled by the app. Retain the safety prompt rather than weakening recovery.

## Artwork terminology

Color-depth choices are 1-bit (2 palette entries), 2-bit (4), 4-bit (16) and
8-bit (256). These are palette budgets, not complete art styles or PNG encoding
requirements. Future strict indexed exports must explicitly account for transparency.
The four current illustrations show the same original apple silhouette on the same
pixel grid: monochrome, four-tone, flat limited-color shading and richer tonal shading.
The 4-bit and 8-bit cards must be visibly distinct at card size, not just differ in
color counts. These are illustrative treatments, not AI generations, a quality
ranking or a claim that bit depth alone dictates shading style.
Keep the 8-bit apple simple and matte, with a small stepped palette rather than
glossy highlights or hundreds of near-identical shades. Its 256-color limit is
a budget, not a target to fill.

## Design system

The top-right home-screen "Design system" button opens `components.html` in the same tab,
with the shared sticky header and Back arrow returning to Biscuit. Saved projects,
chats and references remain in IndexedDB. Its sidebar selects
interactive previews for Buttons, Icon buttons, Style cards, Radio buttons, Text fields,
Rows, Dialogs, Disclosures, Headers, Sections, Settings rows, Notices, Save status,
References, Messages, Empty states, Status, Typography and Foundations.
`design-system-audit.html` records cleanup findings, decisions, sources, measured
geometry, validation scope and limitations. Keep that report consistent with shipped UI.

- `design-system/tokens.css`: the font, browser-driven colors, spacing, type and strokes.
- `design-system/components.css`: reusable component appearance and interaction states.
- `design-system/components.js`: native-DOM factories shared by the app and catalog.
- `design-system/sticky-headers.js`: measured sticky-header offsets and scroll clearance,
  shared by the app and catalog.
- `design-system/previews.js`: the original apple renderer, shared by real cards
  and library examples. Do not alter artwork just to extract components.
- `style.css`, `workbench.css` and `library.css` contain page layouts, not alternative
  implementations of shared components.
- Reuse these definitions for every UI change. Fix a component at its shared
  source and add new families to the catalog; do not copy styles into a specimen.
- The app and library use browser ES modules without a build step or framework.
- Library examples are local interactive specimens, not model output or new
  product capabilities. Do not restore removed canvas-import controls.

UI research:
https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Constraint_validation
https://www.w3.org/WAI/tutorials/forms/notifications/
https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
The 880px rail, 48px controls and naming-dialog preference are Biscuit decisions,
not requirements imposed by these references.

## Assets

Organize image assets by purpose, then component and variant:

```text
assets/
  images/
    cards/
      bit-depth/
        1-bit/
        2-bit/
        4-bit/
        8-bit/
```

- Put each card's intended image in its matching folder as `preview.png`.
- Prefer lossless PNG at native pixel resolution. Do not upscale the source.
- Use lowercase, hyphenated names for additional images and folders.
- Keep `.gitkeep` files so empty folders are retained in Git.
- Only add artwork authorized for public distribution. Files in this repository
  can be served publicly by GitHub Pages; do not put private references here.
- Existing card previews still come from `design-system/previews.js`. Adding image files alone does
  not replace them; wire the approved images into the page in a separate change.
- The existing bundled font and its license remain in `fonts/`.

## Development

The app and component library use plain HTML, CSS and JavaScript with no dependencies.
Run `npm run dev`, then open http://127.0.0.1:4317.
The development server requires Python 3 and is bound to loopback only.
`dev-server.py` disables caching for documents, styles and imported modules so
reloads cannot mix stale UI with current components. Keep the same origin/port.
Section-heading rows reserve the shared control height even without actions,
so Projects and Artwork begin their lists at the same vertical offset.

## Foundry backend

- `dev-server.py` serves the static UI plus `/api/status` and `/api/generate`.
  `foundry_backend.py` owns fixed Azure request construction, limits and safe errors.
  Use the local `npm run dev` server for generation; GitHub Pages is static and
  cannot run the backend.
- Credentials stay outside the repository and static root in
  `~/.config/biscuit/foundry.json` with user-only permissions (0600):
  `endpoint`, `deployment`, `apiKey`. Endpoint is the existing
  `https://bharats-playground-resource.services.ai.azure.com/openai/v1` and deployment
  is `biscuit-image`. Never print keys, put them into client JS, include them in
  screenshots or add config-writing endpoints. Keep the file out of backups.
- Azure key authentication was accepted by a read-only model-list request.
  No claim of image quality or live inference success is implied by that check.
- Only loopback Host/same-origin JSON POSTs are accepted. No CORS or arbitrary
  upstream URLs. Reject invalid PNGs, excessive payloads and unsafe static paths.
- Keep one request in flight and a local 60-second cooldown matching the deployment.
  This is not a spending cap. Never auto retry billable or ambiguous requests.
- UI generation tests use intercepted local API responses in isolated contexts.
  A live image request is paid and discloses its submitted text/images; preview
  the exact content and wait for explicit approval before running one.

Keep secrets in environment variables and out of browser code, logs and exports.
Do not add frameworks or extra screens without a concrete need.

## Publishing

Repository: https://github.com/nagbharat92/biscuit
Site: https://nagbharat92.github.io/biscuit/
GitHub Pages serves the root of `main` directly. No build step is required.
Keep asset URLs relative so they work under the `/biscuit/` path.
