<!-- Source and adapter findings for later AMDC sector integrations. -->
AMDC/SIMET sector 11 uses the existing `wfs` factory in both `sources.js` and
`browser-source-runtime.js`. The fixed endpoint is
`https://mapas.simet.amdc.hn/geoserver/ows`, with WFS 2.0.0 feature type
`geonode:lindero_de_predio_11_2025`. The AMDC municipal atlas describes its
cadastral base map as official parcel division; SIMET metadata 929 identifies
AMDC ownership and publication on 2025-05-05.

Use `requestProperties: true`, `geometryField: "geometry"` and
`outFields: ["clave_cat"]`. GeoServer also returns its mandatory `ogc_fid`,
which the adapter discards. Never use that transport field or response order
as application identity. Exact native keys `11-0045-011` through `013` returned
unchanged full MultiPolygons on independent live reads on 2026-11-07.
The candidate prefix `HN-AMDC-S11-2025-` namespaces the sector and layer version.
Other sectors and historical layer versions need their own identity review.

A neighboring live viewport includes `clave_cat: "S/N"`, an unnumbered
placeholder. This is not a usable cadastral key. The numbered-parcel profile
declares `attributeExclusions: { clave_cat: ["S/N"] }`; standard WFS support
applies this restriction to bounds and exact-ID requests, and checks it again
on every returned feature. No unnumbered polygon receives an invented native
ID. Preserve this explicit coverage limitation; accepting an ignored filter
or silently dropping a returned invalid record would break completeness.

Request `CRS:84` for both response and bbox to make longitude/latitude explicit.
GeoServer accepts sorted `clave_cat IN (...)` reads and safe field projection.
The standard factory implements bounded count/startIndex paging. The focused
test `hn-amdc-simet-sector11.node.test.js` exercises both factories, safe field
requests, exact reads, multipart/hole preservation, repeated-page rejection
and the fixed-source browser relay. Live paging completeness beyond the app's
bounded viewport is a second-pass follow-up.

Use `browserTransport: "relay"` with the existing provider relay. Do not add an
endpoint-specific proxy, disable TLS checks or fetch additional attributes.
Keep limits in the descriptor; the current candidate caps each response at
1 MiB, each page at 200 parcels and each bbox at 1 square kilometre.

The admitted coverage is only sector 11 near central Tegucigalpa. The queue
locator remains unchanged. Metadata mixes a geographic catalogue CRS with
projected WMS/native references; independent datum/operation and alignment
evidence remains unverified. Three valid samples do not establish citywide
completeness, historical/current semantics or survey accuracy. The publisher
specifies no licence, so external reuse permission remains unresolved.

Honduras currency and country language metadata were verified against Unicode
CLDR: HNL and official Spanish, yielding the `es-HN` formatting locale. The
city attempt contains compact response hashes and extracted metadata.

The first integration release check exposed an unrelated existing catalog
reference to a missing `certificates/thawte-tls-rsa-ca-g1.pem`. The public
intermediate was restored from the DigiCert issuer repository and verified
against the system trust store. This is a startup dependency repair; SIMET
does not require that CA override.
