// X-ray's storey drag: the open storey's outer wall is grabbed and dragged up or down to move the
// cut, and a lower storey's outer wall is clicked to open it (three-mode.js wires the pointer). The
// pure part (bands, the storey at a height, which wall a hit is on, outline segments) is tested in
// node; the overlay draws a storey's outline on hover and the cut-away storeys' outline while dragging.
(function (global) {
    'use strict';

    // A building's storeys as bands, lowest first: [{ level, base, top, outline }] from [{ level, base, height,
    // outline }], each reaching up to the next storey's floor (the last to its own height). `outline` is the
    // storey's own outer rings: a stepped building's upper storeys have less of them.
    function storeyBands(floors) {
        const sorted = floors.filter(floor => Number.isInteger(floor.level) && Number.isFinite(floor.base))
            .sort((a, b) => a.base - b.base);
        return sorted.map((floor, index) => ({ level: floor.level, base: floor.base, outline: floor.outline || [],
            top: index + 1 < sorted.length ? sorted[index + 1].base : floor.base + (Number.isFinite(floor.height) ? floor.height : 3) }));
    }

    // The storey at height `z`: the band holding it, the lowest below the building, the highest above it.
    function levelAt(bands, z) {
        if (!bands.length || !Number.isFinite(z)) return null;
        if (z < bands[0].base) return bands[0].level;
        const band = bands.find(item => z >= item.base && z < item.top);
        return band ? band.level : bands.at(-1).level;
    }

    // Keep the vertical drag plane at the point picked on the wall. A plane farther into the
    // building would read a lower height on the same ray when the camera looks down.
    function planeThroughHit(THREE, camera, point) {
        const facing = camera.getWorldDirection(new THREE.Vector3());
        facing.z = 0;
        // Looking straight down: use the camera's screen-up direction.
        if (facing.lengthSq() < 1e-6) {
            facing.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
            facing.z = 0;
        }
        return new THREE.Plane().setFromNormalAndCoplanarPoint(facing.normalize(), point);
    }

    function inRing(x, y, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [ax, ay] = ring[j], [bx, by] = ring[i];
            if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
        }
        return inside;
    }

    /**
     * What a hit on a building in X-ray means for its storeys. `before` is a point on the ray just short
     * of the hit (building-local [x, y, z]). A ray arriving from outside the outline of the storey it hit
     * found an outer wall: the open storey's wall is grabbed ('open'), a lower
     * storey's wall opens that storey ('below'). Anything else (the rooms, a roof seen from above) is null.
     */
    function storeyTarget({ bands, openLevel, before, hitZ }) {
        if (!bands?.length || !before || openLevel === null || openLevel === undefined) return null;
        const level = levelAt(bands, hitZ);
        if (level === null || level > openLevel) return null;
        const { outline } = bands.find(band => band.level === level);
        if (!outline.length || outline.some(ring => inRing(before[0], before[1], ring))) return null;
        return { kind: level === openLevel ? 'open' : 'below', level };
    }

    // Line-segment positions outlining `rings`: a ring at each height in `heights` and an edge up each
    // corner from `low` to `high` (none when they are equal).
    function outlineSegments(rings, heights, low, high) {
        const out = [];
        for (const ring of rings) {
            const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
            for (const z of heights) points.forEach((p, i) => {
                const q = points[(i + 1) % points.length];
                out.push(p[0], p[1], z, q[0], q[1], z);
            });
            if (high > low) points.forEach(p => out.push(p[0], p[1], low, p[0], p[1], high));
        }
        return out;
    }

    // The overlay: one outline at a time, in `root` (the scene) placed by the building group's world
    // matrix, so the group's cutaway, which hides its other children, never hides it. The
    // storey that can be grabbed or opened is drawn in the hover colour; while dragging, the storeys
    // above the open one are faint rings up to the roof, showing how far up the cut can go.
    function overlay(THREE, root) {
        let drawn = [];
        const material = new THREE.LineBasicMaterial({ color: 0x20bfff, transparent: true, opacity: .95, depthTest: false });
        const ghostMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55, depthTest: false });
        function clear() {
            drawn.forEach(lines => { lines.removeFromParent(); lines.geometry.dispose(); });
            drawn = [];
        }
        function add(group, positions, lineMaterial, name) {
            if (!positions.length) return;
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            const lines = new THREE.LineSegments(geometry, lineMaterial);
            lines.name = name;
            lines.renderOrder = 8;
            lines.raycast = () => {};
            lines.userData.cbApartmentHover = true;
            group.updateWorldMatrix(true, false);
            lines.matrixAutoUpdate = false;
            lines.matrix.copy(group.matrixWorld);
            lines.matrixWorldNeedsUpdate = true;
            root.add(lines);
            drawn.push(lines);
        }
        const bandSegments = band => outlineSegments(band.outline, [band.base, band.top], band.base, band.top);
        return {
            band(group, band) {
                clear();
                if (group && band) add(group, bandSegments(band), material, 'StoreyHover');
            },
            ghost(group, bands, openLevel) {
                clear();
                const open = bands.find(item => item.level === openLevel);
                if (!group || !open) return;
                const above = bands.filter(item => item.level > openLevel);
                add(group, bandSegments(open), material, 'StoreyDragOpen');
                add(group, above.flatMap((item, index) => outlineSegments(item.outline, index === above.length - 1 ? [item.base, item.top] : [item.base], item.base, item.top)),
                    ghostMaterial, 'StoreyDragAbove');
            },
            clear,
            dispose() { clear(); material.dispose(); ghostMaterial.dispose(); }
        };
    }

    const api = { storeyBands, levelAt, planeThroughHit, storeyTarget, outlineSegments, overlay };
    global.__threeStoreyDrag = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
