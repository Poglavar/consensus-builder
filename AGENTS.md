Unless overriden here, follow instructions from ../AGENTS.md (the workspace-wide file one level up)

Domain terminology is maintained in [vocabulary.md](docs/vocabulary.md). Read it when changing domain
records or behavior, and update it in the same change when a definition, relationship, identity,
state, unit, or source of truth changes. Keep it a glossary of current definitions and essential
relationships. Implementation notes, roadmaps, test results and change history belong in separate
documents. Keep observed behavior separate from proposed terminology; an unresolved finding stays
in the document that raised it until an explicit decision and implementation resolve it.

## Documentation

Find a feature's implementation, MCP tools and focused tests in the
[feature ownership table](docs/development.md#where-to-change-a-feature). For a parcel source,
follow the [provider registration guide](docs/source-adapters.md#register-a-parcel-provider).

All documents live in `docs/` (`docs/README.md` is the index; only `readme.md`, `AGENTS.md`,
`MEMORY.md` and `tables-used.md` stay in the root because tooling reads them there). A document
describes a current contract, a plan that is still open, or research; it carries no chronology,
rejected options or verification logs. Verification evidence for a change goes in the commit
message and the tests, not in a new dated note. When a change supersedes a document, update or
remove that document in the same change and repoint its references; do not add a parallel one.

This project is experimental. Prefer one coherent current contract over preserving existing data.
Make changes in small, verified steps; do not add legacy/new flow branches, compatibility readers,
or migrations solely to retain old experimental records. Record intentional contract breaks and
recreate affected records when needed instead of maintaining parallel implementations.

## Authored copy

Buttons that start potentially slow work must show a spinner for the lifetime of that work,
using the shared busy-control helpers; restore their state on success and failure.

Authored plans and UI copy use plain names and descriptions. Do not add study/concept,
illustrative, not-adopted or planning-permission disclaimers: the tool is already for studies
and concepts, as the user explicitly requested.

## Accessible editing

Use native buttons, disclosures and explicitly labelled form controls. Accessible names must
include the visible labels so keyboard, voice and browser agents can identify the same controls.
Provide searchable object lists and coordinate or distance controls for geometry operations that
otherwise require dragging. Preserve focus through redraws; announce outcomes, progress and errors.
Describe meaningful preview images and exclude duplicate or decorative images from assistive output.
Verify changed flows with keyboard actions, saved state and a narrow viewport; record the limits of
that verification instead of claiming assistive-technology conformance from attributes alone.

## MCP editing parity

Every change to human editing must include an MCP parity check: anything a person can edit on
the site must also be editable by an agent through MCP. Prefer shared authoring code and granular
inspect/edit operations over a new high-level tool for each request. Check existing primitives
before adding tools; update affected schemas, validation and discovery in the same change.
Record how parity was verified, or why no MCP change was needed. Follow the checklist in
[docs/development.md](docs/development.md#mcp-parity-check).

## Local preview links — required

Every Consensus Builder localhost link given to the user MUST explicitly include the verified
`backend` query parameter, even when a local API is running or the browser has a saved override.
Include `city` and the intended location (`at`, plus camera/selection when relevant). Never rely on
port 3000 defaults, a saved city, or `cb_dev_backend_base` from a previous browser session.

Before sharing, verify the listening checkout, the browser's resolved `getBackendBase()`, and real
source-data responses for the intended flow, including required write capabilities. A frontend
HTTP 200 or backend health check alone is insufficient. Use the local API for flows needing local
backend changes or uploads; a verified production API may serve read-only source data.

Copy the complete tested URL into the final response. Do not shorten it by dropping `backend`,
`city`, or other required query parameters. Check the final link itself, not just the browser URL
used during testing. See [docs/development.md](docs/development.md#verified-local-preview-links).

## Project rules

- The frontend works off a single data interface. A new data source adapts to it through an adapter in the data-source layer; the frontend never adapts to a source's idiosyncrasies.
- GeoJSON sent to the UI is WGS84 `[lng, lat]`; HTRS96 geometries stay in caches only (`convertGeoJSON`, `htrs96ToWGS84`, `wgs84ToHTRS96`).
- Cross-module signals are `CustomEvent`s (`parcelDataLoaded`, `buildingsLayerUpdated`, …), not direct coupling.
