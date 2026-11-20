Unless overridden here, follow instructions from ../AGENTS.md (the workspace-wide file one level up)

Project rules (moved from `.github/copilot-instructions.md`, which Claude Code and Codex do not read; that file stays as a code map):

- The frontend works off a single data interface. A new data source adapts to it through an adapter in the data-source layer; the frontend never adapts to a source's idiosyncrasies.
- GeoJSON sent to the UI is WGS84 `[lng, lat]`; HTRS96 geometries stay in caches only (`convertGeoJSON`, `htrs96ToWGS84`, `wgs84ToHTRS96`).
- Cross-module signals are `CustomEvent`s (`parcelDataLoaded`, `buildingsLayerUpdated`, …), not direct coupling.
