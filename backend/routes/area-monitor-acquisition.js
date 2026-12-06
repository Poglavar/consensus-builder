// What the rest of an area monitor would cost a public body to buy, estimated from the City of Zagreb's plan of
// approximate values (PPV). SQL text and arithmetic only: the route (area-monitors.js) runs the query and passes
// the rows and each parcel's ownership to estimateAcquisition.
//
// The rule, per monitor parcel:
// - The city, the state and other public bodies are not bought from: only the parcel's private share is priced
//   (privateOwnershipShare in parcels/oss-database-source.js). A parcel with no owner record is priced as private.
// - A cadastre building the monitor's outline crosses, even slightly, is bought whole, with its land.
// - A building the shared building summary values (buildings.building_summary.value_eur: residential floor area,
//   net, times the PPV apartment price of its zone) is priced at that value. A flat is sold with its share of the
//   land under it, so the parcel's land is not added on top.
// - Every other parcel is priced as land: the PPV land price of its value block times the part of it the monitor
//   needs (the part inside the outline, plus the footprints of the buildings it crosses there). Buildings the
//   summary does not value (sheds, garages, business buildings) are counted at that land value, so the total is a
//   lower bound where such buildings stand.
// - PPV publishes no flat price for a block with too few sales. A residential building in such a block is priced at
//   the flat price of the nearest block that has one, and the estimate counts and names those buildings.
import { POSTGIS_SRID } from '../utils/helpers.js';

// A block's flat price per m² as the shared building summary reads it (cadastre-data apartmentPriceSql): the
// 55–75 m² band, else the nearest band by size with a price; a band stored as 0 has no price.
const FLAT_PRICE = ['55_75', '35_55', '75_100', '20_35', '100_plus', 'upto_20']
    .map(band => `NULLIF(a.price_eur_m2_${band}, 0)`).join(', ');

export const ACQUISITION_SQL = `
    WITH monitor_geom AS (
        SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), ${POSTGIS_SRID}) AS geom
    ),
    parts AS (
        SELECT p.maticni_broj_ko AS ko, p.broj_cestice AS broj, p.geom,
               ST_Area(ST_Intersection(p.geom, mg.geom)) AS in_m2
          FROM unnest($2::bigint[], $3::text[]) AS k(ko, broj)
          JOIN parcel p ON p.current AND p.maticni_broj_ko = k.ko AND p.broj_cestice = k.broj
          CROSS JOIN monitor_geom mg
    ),
    crossed AS (
        -- Each building the outline crosses, on the monitor parcel it overlaps most.
        SELECT DISTINCT ON (b.zgrada_id) b.zgrada_id, b.geom, pa.ko, pa.broj
          FROM monitor_geom mg
          JOIN dgu_building b ON b.current AND b.geom && mg.geom
           AND ST_Intersects(b.geom, mg.geom) AND NOT ST_Touches(b.geom, mg.geom)
          JOIN parts pa ON pa.geom && b.geom AND ST_Intersects(pa.geom, b.geom)
         ORDER BY b.zgrada_id, ST_Area(ST_Intersection(pa.geom, b.geom)) DESC
    )
    SELECT pa.ko, pa.broj, pa.in_m2,
           ST_Area(ST_Intersection(pa.geom, ST_Union(mg.geom, coalesce(
               (SELECT ST_Union(c.geom) FROM crossed c WHERE c.ko = pa.ko AND c.broj = pa.broj),
               ST_SetSRID('POLYGON EMPTY'::geometry, ${POSTGIS_SRID}))))) AS need_m2,
           land.value_eur_m2 AS land_eur_m2, land.year AS land_year,
           (SELECT coalesce(json_agg(json_build_object(
                        'zgradaId', c.zgrada_id,
                        'valueEur', coalesce(s.value_eur, s.residential_net_m2 * near.price),
                        'priceYear', coalesce(s.apartment_price_year, near.year),
                        'borrowedFrom', near.block_name)
                        ORDER BY c.zgrada_id), '[]'::json)
              FROM crossed c
              LEFT JOIN buildings.building_summary s ON s.zgrada_id = c.zgrada_id
              -- A residential building in a block PPV gives no flat price: the nearest block's latest flat price.
              LEFT JOIN LATERAL (
                  SELECT priced.price, priced.year, k.block_name
                    FROM ppv.block k
                    JOIN LATERAL (
                        SELECT COALESCE(${FLAT_PRICE}) AS price, a.year
                          FROM ppv.apartment_value a
                         WHERE a.gml_id = k.gml_id AND COALESCE(${FLAT_PRICE}) IS NOT NULL
                         ORDER BY a.year DESC
                         LIMIT 1
                    ) priced ON TRUE
                   WHERE s.value_eur IS NULL AND s.apartment_price_eur_m2 IS NULL AND s.residential_net_m2 > 0
                     AND s.gdi_use_class = 'Stambena i mješovita'
                   ORDER BY k.geom <-> ST_PointOnSurface(c.geom)
                   LIMIT 1
              ) near ON TRUE
             WHERE c.ko = pa.ko AND c.broj = pa.broj) AS buildings
      FROM parts pa
      CROSS JOIN monitor_geom mg
      LEFT JOIN LATERAL (
          SELECT v.value_eur_m2, v.year
            FROM ppv.block k
            JOIN ppv.land_value v ON v.gml_id = k.gml_id AND v.slot = 1 AND v.value_eur_m2 IS NOT NULL
           WHERE k.geom && ST_PointOnSurface(pa.geom) AND ST_Contains(k.geom, ST_PointOnSurface(pa.geom))
           ORDER BY v.year DESC
           LIMIT 1
      ) land ON TRUE
     ORDER BY pa.ko, pa.broj
`;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const toNumber = value => (value === null || value === undefined || value === '' ? null : Number(value));

function yearRange(years) {
    const found = years.filter(finite);
    return found.length ? [Math.min(...found), Math.max(...found)] : null;
}

// rows: ACQUISITION_SQL's rows. owners: Map of '<ko>-<broj>' → { cityOwned, privateShare } (privateShare null when
// the parcel has no owner record). Area is m² inside the outline; money is EUR.
export function estimateAcquisition(rows, owners) {
    let totalM2 = 0;
    let cityOwnedM2 = 0;
    let landEur = 0;
    let buildingsEur = 0;
    let parcelsToBuy = 0;
    let buildingsValued = 0;
    let buildingsBorrowedPrice = 0;
    let buildingsAtLandValue = 0;
    let parcelsWithoutPrice = 0;
    let parcelsOwnershipUnknown = 0;
    const landYears = [];
    const apartmentYears = [];

    for (const row of rows || []) {
        const owner = owners.get(`${row.ko}-${row.broj}`) || null;
        const inM2 = toNumber(row.in_m2) || 0;
        const needM2 = toNumber(row.need_m2) || 0;
        totalM2 += inM2;
        if (owner?.cityOwned) cityOwnedM2 += inM2;

        const share = finite(owner?.privateShare) ? owner.privateShare : null;
        if (needM2 <= 0 || share === 0) continue;
        parcelsToBuy += 1;
        if (share === null) parcelsOwnershipUnknown += 1;
        const buy = share === null ? 1 : share;

        const buildings = Array.isArray(row.buildings) ? row.buildings : [];
        const valued = buildings.filter(building => finite(toNumber(building.valueEur)));
        if (valued.length) {
            buildingsValued += valued.length;
            buildingsBorrowedPrice += valued.filter(building => building.borrowedFrom).length;
            buildingsEur += buy * valued.reduce((sum, building) => sum + toNumber(building.valueEur), 0);
            valued.forEach(building => apartmentYears.push(toNumber(building.priceYear)));
            continue;
        }
        const landPrice = toNumber(row.land_eur_m2);
        if (!finite(landPrice)) {
            parcelsWithoutPrice += 1;
            continue;
        }
        buildingsAtLandValue += buildings.length;
        landEur += buy * landPrice * needM2;
        landYears.push(toNumber(row.land_year));
    }

    const priced = parcelsToBuy - parcelsWithoutPrice;
    return {
        area: { totalM2: Math.round(totalM2), cityOwnedM2: Math.round(cityOwnedM2) },
        cost: {
            currency: 'EUR',
            totalEur: parcelsToBuy > 0 && priced === 0 ? null : Math.round(landEur + buildingsEur),
            landEur: Math.round(landEur),
            buildingsEur: Math.round(buildingsEur),
            parcelsToBuy,
            buildingsValued,
            buildingsBorrowedPrice,
            buildingsAtLandValue,
            parcelsWithoutPrice,
            parcelsOwnershipUnknown,
            landPriceYears: yearRange(landYears),
            apartmentPriceYears: yearRange(apartmentYears)
        }
    };
}
