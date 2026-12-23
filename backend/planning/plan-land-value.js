// What the land under a plan's plots is worth today and with the plan's building rights, and how much
// of it the city owns (docs/plan-effects.md). Today's value is the assessed one (PPV). The value with
// the plan is what is left of the sales after building and the developer's margin: the residual land
// value of the zagreb.lol/neboderi model (zagreb-troskovi-gradnje/skyscraper-viability/SPEC.md).
export const ASSUMPTIONS = Object.freeze({
    sellableShare: 0.8, heightPremiumPerFloor: 0.015, softCostShare: 0.15,
    // Neboderi asks for 15 %, which leaves an average location nothing for the land. At 7 % the model
    // gives what sellers ask per buildable m² (median about 170 EUR, 114 plots for sale in 2026).
    developerMargin: 0.07,
    vatRate: 0.25,
    // Development charge (komunalni doprinos), zone III of Zagreb, on 3 m storeys. The zones are not in
    // the database, so every plan pays this rate.
    chargeEurM3: 16, storeyHeightM: 3,
    // What the city pays a contractor per m² of new public land, without VAT, from its own contracts
    // of 2023-2026 (docs/plan-effects.md). No lake was among them; it counts as a park.
    publicWorksEurM2: Object.freeze({ road: 150, square: 200, park: 30, lake: 30 }),
});
// One block's flat value swings by half from year to year, on few sales; the blocks around a plot over
// two years, against the city's median, say how dear flats are there.
const NEARBY_M = 1000, FLAT_YEARS = 2;

// EUR of land value left per m² of new floor area, in a building of `floors` storeys.
export function residualPerFloorM2({ salePriceEurM2, buildCostEurM2, floors }, a = ASSUMPTIONS) {
    const k = a.heightPremiumPerFloor, n = Math.max(1, floors || 1);
    const averageStorey = ((1 + k) ** n - 1) / (k * n);
    return a.sellableShare * salePriceEurM2 * (1 - a.developerMargin) - (1 + a.softCostShare) * buildCostEurM2 * averageStorey;
}

// Building a street, park or square, with design and supervision. Null for a kind without a price.
export function publicWorksEur({ kind, areaM2 }, a = ASSUMPTIONS) {
    const rate = a.publicWorksEurM2[kind];
    return rate ? Math.round(areaM2 * rate * (1 + a.softCostShare)) : null;
}

const cleanShare = share => (share > 0.99 ? 1 : share < 0.01 ? 0 : Math.round(share * 1000) / 1000);

// plots: [{ key, areaM2 }], rows: one per plot from `landUnder`, prices: its city-wide figures.
export function landValues({ plots, buildings, rows, prices }) {
    return new Map(plots.map((plot, index) => {
        const row = rows[index];
        const own = buildings.filter(building => building.plotKey === plot.key);
        const known = own.length > 0 && own.every(building => building.floorAreaM2 !== null) && row.flat_ratio !== null;
        const planEur = known ? own.reduce((sum, building) => sum + building.floorAreaM2 * residualPerFloorM2({
            salePriceEurM2: prices.newFlatEurM2 * row.flat_ratio, buildCostEurM2: prices.buildCostEurM2, floors: building.floors }), 0) : null;
        const todayEur = row.land_eur_m2 === null ? null : Math.round(row.land_eur_m2 * plot.areaM2);
        const floorAreaM2 = own.reduce((sum, building) => sum + (building.floorAreaM2 || 0), 0);
        return [plot.key, {
            cityShare: cleanShare(row.city_share),
            todayEur,
            // The assessed value comes from land sold under today's rules; the right to build on it does
            // not make it worth less.
            planEur: planEur === null ? null : Math.max(0, todayEur || 0, Math.round(planEur)),
            chargeEur: Math.round(floorAreaM2 * ASSUMPTIONS.storeyHeightM * ASSUMPTIONS.chargeEurM3),
        }];
    }));
}

// The city can sell only what is its own alone: co-owned land and public good count as others' land,
// as in cadastre-data's /parcels/ownership-valuation.
export async function landUnder(pool, plots) {
    const [{ rows }, { rows: [prices] }] = await Promise.all([
        pool.query(`/* plan effects: land */
            WITH plot AS (
                SELECT ordinality AS n, ST_MakeValid(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(value::text), 4326), 3765)) AS geom
                  FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY
            ), price AS (
                SELECT gml_id, year, coalesce(price_eur_m2_55_75, price_eur_m2_35_55, price_eur_m2_75_100) AS eur
                  FROM ppv.apartment_value
                 WHERE year > (SELECT max(year) FROM ppv.apartment_value) - ${FLAT_YEARS}
            ), flat AS MATERIALIZED (
                SELECT price.gml_id, price.eur / city.eur AS ratio
                  FROM price JOIN (SELECT year, percentile_cont(0.5) WITHIN GROUP (ORDER BY eur) AS eur FROM price GROUP BY year) city USING (year)
                 WHERE price.eur > 0
            )
            SELECT least(1, coalesce(city.area, 0) / nullif(ST_Area(plot.geom), 0))::float8 AS city_share,
                   land.rate::float8 AS land_eur_m2, nearby.ratio::float8 AS flat_ratio
              FROM plot
              LEFT JOIN LATERAL (
                SELECT sum(ST_Area(ST_Intersection(p.geom, plot.geom))) AS area
                  FROM public.parcel p JOIN public.parcel_owner_summary o ON o.cestica_id = p.cestica_id
                 WHERE p.current AND p.geom && plot.geom AND ST_Intersects(p.geom, plot.geom)
                   AND o.owners_count = 1 AND o.owner1_name ILIKE '%GRAD ZAGREB%' AND o.owner1_name NOT ILIKE '%JAVNO DOBRO%'
              ) city ON true
              LEFT JOIN LATERAL (
                SELECT l.value_eur_m2 AS rate
                  FROM ppv.block b JOIN ppv.land_value l ON l.gml_id = b.gml_id AND l.slot = 1 AND l.value_eur_m2 > 0
                 WHERE b.geom && plot.geom AND ST_Contains(b.geom, ST_PointOnSurface(plot.geom))
                 ORDER BY l.year DESC, l.value_eur_m2 DESC LIMIT 1
              ) land ON true
              LEFT JOIN LATERAL (
                SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY flat.ratio) AS ratio
                  FROM ppv.block b JOIN flat ON flat.gml_id = b.gml_id
                 WHERE ST_DWithin(b.geom, plot.geom, ${NEARBY_M})
              ) nearby ON true
             ORDER BY plot.n`, [JSON.stringify(plots.map(plot => plot.geometry))]),
        pool.query(`/* plan effects: prices */
            SELECT (SELECT eur_m2::float8 FROM housing.dzs_sale_price
                     WHERE city = 'Zagreb' AND seller = 'trading_companies' AND period IN ('H1', 'H2')
                     ORDER BY year DESC, period DESC LIMIT 1) / ${1 + ASSUMPTIONS.vatRate} AS "newFlatEurM2",
                   (SELECT eur_m2_bruto_mid::float8 FROM construction.hka_cost_by_type
                     WHERE building_type = 'apartment' ORDER BY data_year DESC LIMIT 1) AS "buildCostEurM2"`),
    ]);
    return { rows, prices };
}

// The private land under each street, park or square, parcel by parcel (`n`: the piece, from 1), and its
// assessed value today: what the city buys before building there. Land whose owner is not on record is left out; in the plans checked it was
// all the state's, the railways' or the city's. A parcel without a price of its own takes the nearest.
export async function privateLandUnder(pool, pieces) {
    const { rows } = await pool.query(`/* plan effects: private land */
        WITH piece AS (
            SELECT ordinality AS n, ST_MakeValid(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(value::text), 4326), 3765)) AS geom
              FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY
        ), held AS MATERIALIZED (
            SELECT piece.n, p.cestica_id AS parcel_id, ST_PointOnSurface(p.geom) AS point, ST_Area(ST_Intersection(p.geom, piece.geom)) AS area
              FROM piece
              JOIN public.parcel p ON p.current AND p.geom && piece.geom AND ST_Intersects(p.geom, piece.geom)
              JOIN public.parcel_owner_summary o ON o.cestica_id = p.cestica_id AND NOT o.is_public
        )
        SELECT held.n::int AS n, held.parcel_id, held.area::float8 AS area_m2, coalesce(held.area * land.rate, 0)::float8 AS land_eur
          FROM held
          LEFT JOIN LATERAL (
            SELECT l.value_eur_m2 AS rate
              FROM ppv.block b JOIN ppv.land_value l ON l.gml_id = b.gml_id AND l.slot = 1 AND l.value_eur_m2 > 0
             WHERE ST_DWithin(b.geom, held.point, ${NEARBY_M})
             ORDER BY ST_Distance(b.geom, held.point), l.year DESC, l.value_eur_m2 DESC LIMIT 1
          ) land ON true
         WHERE held.area >= 1
         ORDER BY held.n, held.parcel_id`, [JSON.stringify(pieces.map(piece => piece.geometry))]);
    return rows;
}

// What the owners of these private buildings are paid on top of their land (cadastre-data owns
// buildings.building_value). A building on land not on record as private has no row.
export async function privateBuildingValues(pool, ids) {
    const { rows } = await pool.query(`/* plan effects: private buildings */
        SELECT v.zgrada_id AS id, v.cestica_id AS parcel_id, v.value_eur
          FROM buildings.building_value v
          JOIN public.parcel_owner_summary o ON o.cestica_id = v.cestica_id AND NOT o.is_public
         WHERE v.zgrada_id = ANY($1::int[]) AND v.value_eur > 0`, [ids]);
    return rows;
}
