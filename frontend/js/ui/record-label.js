// Compact display of existing record identifiers. These labels never become storage keys.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.RecordLabel = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const text = value => value == null ? '' : String(value);
    // Start and end of a long identifier (bafkreigzhvz…6y32o4): the start reads as the CID it is,
    // the end tells records apart. The end grows while another identifier in the same collection
    // would show the same.
    const HEAD = 12, TAIL = 6;
    function shortId(id, peers = []) {
        const value = text(id);
        if (value.length <= HEAD + TAIL + 2) return value;
        const head = value.slice(0, HEAD);
        const others = peers.map(text).filter(other => other !== value && other.startsWith(head));
        let length = TAIL;
        while (HEAD + length < value.length && others.some(other => other.endsWith(value.slice(-length)))) length += 4;
        return HEAD + length >= value.length ? value : `${head}…${value.slice(-length)}`;
    }
    function label(title, id, peers = []) {
        const name = text(title), key = text(id);
        if (!key) return name;
        return !name || name === key ? shortId(key, peers) : `${name} · ${shortId(key, peers)}`;
    }
    function badge(doc, id, peers = []) {
        const node = doc.createElement('code');
        node.className = 'record-id';
        node.textContent = shortId(id, peers);
        node.title = text(id);
        return node;
    }
    return Object.freeze({ shortId, label, badge });
});
