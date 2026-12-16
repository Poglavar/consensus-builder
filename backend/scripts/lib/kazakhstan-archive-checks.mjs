// Checks shared by the Kazakhstan archive scripts (archive-kazakhstan-sources.mjs, snapshot-kazakhstan-pkk.mjs):
// whether a page really brings new features (a server that ignores the paging parameters answers every
// page with the same rows), and whether a merged copy's count matches the count the source reported,
// within a small explicit tolerance that is written into the copy with the numbers.

// The source's count can drift by a parcel or two while a district is paged over hours (parcels added or
// retired meanwhile); a difference this small is saved and recorded, a larger one fails the item.
export const DEFAULT_COUNT_TOLERANCE = 5;

// → null when the page is good, else why it is not. `seen` holds the ids of the earlier pages; `expected`,
// when the page covers a known set of ids (an object-id range), holds those ids. An empty page is not a
// problem here (a district that shrank while it was paged ends early); the count check judges the gap.
export function pageProblem(ids, seen, expected = null) {
    if (expected && ids.some(id => !expected.has(id))) return "features outside the page's object-id range";
    if (ids.length && ids.every(id => seen.has(id))) return 'no new feature ids (the server repeated an earlier page)';
    return null;
}

// The count check written into every saved copy.
export function countCheck(saved, reported, tolerance) {
    const difference = saved - reported;
    return { reported, saved, difference, tolerance, accepted: Math.abs(difference) <= tolerance };
}

export const parseCountTolerance = value => {
    const tolerance = Number(value);
    if (!Number.isSafeInteger(tolerance) || tolerance < 0) throw new Error(`--count-tolerance must be a whole number ≥ 0, not ${value}`);
    return tolerance;
};
