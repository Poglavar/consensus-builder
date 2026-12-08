// CityGML building reader for the backend: streams CityGML text through saxes into the shared
// collector of frontend/js/city-model-reader.js, so the browser (DOMParser) and the server read
// buildings by one rule. buildingRecord turns a building into the 3D view's mesh record.
// No Node imports, so the browser's adapter worker bundles it too (city-model-url-source.js).
import { SaxesParser } from 'saxes';
import CityModelReader from '../../frontend/js/city-model-reader.js';

const local = name => name.slice(name.indexOf(':') + 1);

// Gives every string in a parsed building its own copy. The parser's strings (ids, names, attribute
// values) are slices of the whole CityGML text, and V8 keeps that text alive for as long as any slice
// of it lives: cached Berlin sheets pinned 30-110 MB of XML each, 336 MB for four sheets, until pm2
// killed the API at its memory cap (2026-12-08). Mutates the fresh building in place.
export function ownStrings(value) {
    if (typeof value === 'string') return value.length > 0 ? JSON.parse(JSON.stringify(value)) : value;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) if (typeof value[i] === 'string' || (value[i] && typeof value[i] === 'object')) value[i] = ownStrings(value[i]);
        return value;
    }
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        for (const key of Object.keys(value)) value[key] = ownStrings(value[key]);
    }
    return value;
}

// CityGML text → the shared building shape, in the file's own coordinates.
export function parseCityGml(text) {
    const parser = new SaxesParser({ xmlns: false });
    const collector = CityModelReader.createCityGmlCollector();
    parser.on('opentag', tag => collector.open(local(tag.name), name => tag.attributes[name] ?? null));
    parser.on('text', value => collector.text(value));
    parser.on('cdata', value => collector.text(value));
    parser.on('closetag', tag => collector.close(local(tag.name)));
    parser.write(text).close();
    return collector.buildings().map(ownStrings);
}

// A CityGML stream (chunks of text, e.g. a file too large for one string) → each building to onBuilding
// as it closes. write(chunk) as text arrives, end() at the end.
export function createCityGmlStream(onBuilding) {
    const parser = new SaxesParser({ xmlns: false });
    const collector = CityModelReader.createCityGmlCollector({ onBuilding: building => onBuilding(ownStrings(building)) });
    parser.on('opentag', tag => collector.open(local(tag.name), name => tag.attributes[name] ?? null));
    parser.on('text', value => collector.text(value));
    parser.on('cdata', value => collector.text(value));
    parser.on('closetag', tag => collector.close(local(tag.name)));
    return { write: chunk => { parser.write(chunk); }, end: () => { parser.close(); } };
}

export const { buildingRecord } = CityModelReader;
