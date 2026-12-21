# ANDF e-Foncier parcel source

Pobè requalification, 2026-11-01: the official ANDF cadastral page describes
property parcels, and its 2024-12-02 e-Foncier notice explicitly lists Pobè.
Use the public `https://geoserver.andf.bj/geoserver/efb/wfs` endpoint and
`efb:efb_parcel`, with `propertyName=boundary,nup`. Keep exact native NUP
strings and prefix them with `BJ-ANDF-`; generated GeoServer FIDs are transport
identifiers. Do not request other attributes for runtime reads.

The shared WFS adapter is registered in both `sources.js` and
`browser-source-runtime.js`. Its default WFS 2.0 uses CRS:84 longitude/latitude.
WFS 1.0 with explicit EPSG:4326 also returned unchanged polygons, but changing
the candidate version alone fails the existing catalog coordinate-contract gate.
Requalify the production contract when preserving an existing integration.
Always sort by `nup`; unsorted offset paging previously failed. The descriptor's
`paginationIdentity: native-id` checks NUP uniqueness rather than generated FIDs.
An explicit `maxResponseBytes` enables streamed response-size enforcement.

The queue locator is latitude/longitude; candidate and WFS bounds are
longitude/latitude. `efb_parcel_prod` is a different, northern layer and must not
be substituted for the observed Pobè view. Empty results with swapped axes or
the wrong layer do not establish absence of parcels.

Three central NUPs (100417654, 100417655, 100417663) passed independent exact
reads without geometry changes. The real app fetched seven polygons for the
probe bounds, repeated the exact read, rendered and selected 100417654, with
no uncaught page errors. The provider geometry was not repaired or clipped.
Focused backend/browser tests cover both WFS versions, sorted pagination,
unchanged geometry, safe fields and conflicting native identities.

These adjacent samples establish bounded availability only. Advertised native
EPSG:32631 versus requested WGS84, independent survey alignment, temporal
semantics, wider geometry quality and completeness remain second-pass work.
ANDF documents public consultation/duplication with exceptions and conditions;
no explicit open reuse licence or citywide coverage has been established.
Replace Cotonou-only descriptor wording through the candidate/coordinator
publication path; do not change shared city settings in a parallel worker.
