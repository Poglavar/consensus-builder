"""Clean footprints from a drawn plan sheet.

A raster trace of a scan gives jagged outlines, so nothing here is traced. A person reads each building's
corners off the sheet, roughly; the plan has one drawing grid (an angle); and every wall is moved, as a
straight line on that grid, to the drawn line nearest its reading. Walls meet at exact right angles, and
buildings drawn as one type share one size.

Pixel coordinates are the sheet image's own, x right and y down. Grid coordinates (u, v) are pixels turned
by the plan's angle, so every wall on the grid is a constant u or a constant v."""

import math

import cv2
import numpy as np

SEARCH_M = 2.0       # how far a wall may move from its reading
SIDE_M = 1.2         # 'fill': how much of each side of a wall is compared
TRIM = 0.1           # share of a wall left out at each end, where other walls join it
SPAN_M = 2.0         # 'line': how far around the darkest point the line's centre is averaged


class Sheet:
    def __init__(self, image, bbox, mpp):
        self.rgb = np.asarray(image)
        self.bbox, self.mpp = bbox, mpp
        # Ink is what no colour channel shows as bright: black lines, not the pink and red fills.
        self.ink = 255 - cv2.GaussianBlur(self.rgb.max(axis=2), (3, 3), 0).astype(np.float32)

    def to_crs(self, point):
        return self.bbox[0] + point[0] * self.mpp, self.bbox[3] - point[1] * self.mpp


def turn(point, degrees):
    a = math.radians(degrees)
    return (point[0] * math.cos(a) - point[1] * math.sin(a), point[0] * math.sin(a) + point[1] * math.cos(a))


def to_grid(point, angle):
    return turn(point, -angle)


def from_grid(point, angle):
    return turn(point, angle)


def wall_profile(sheet, vertical, at, start, end, angle, reach):
    """Mean ink along a wall, at each offset (half pixels) across it."""
    offsets = np.arange(-reach, reach + 0.01, 0.5)
    length = end - start
    along = np.linspace(start + TRIM * length, end - TRIM * length, max(24, int(abs(length) / 2)))
    a = math.radians(angle)
    across, along = np.meshgrid(at + offsets, along)
    u, v = (across, along) if vertical else (along, across)
    x, y = u * math.cos(a) - v * math.sin(a), u * math.sin(a) + v * math.cos(a)
    values = cv2.remap(sheet.ink, x.astype(np.float32), y.astype(np.float32), cv2.INTER_LINEAR, borderValue=0)
    return offsets, values.mean(axis=0)


def fit_wall(sheet, vertical, at, start, end, angle, mode, inside=0):
    """(position, strength) of the drawn wall nearest a reading.
    mode 'line': the centre of the inked line. mode 'fill': where a toned mass (on side `inside`) ends."""
    search = SEARCH_M / sheet.mpp
    side = SIDE_M / sheet.mpp if mode == "fill" else SPAN_M / sheet.mpp
    offsets, profile = wall_profile(sheet, vertical, at, start, end, angle, search + side)
    centre = np.abs(offsets) <= search
    if mode == "fill":
        n = int(side * 2)
        total = np.concatenate([[0], np.cumsum(profile)])
        contrast = np.full(len(offsets), -1e9)
        for i in np.flatnonzero(centre):
            before = (total[i] - total[max(0, i - n)]) / n
            after = (total[min(len(profile), i + 1 + n)] - total[i + 1]) / n
            contrast[i] = (after - before) * inside
        best = int(np.argmax(contrast - np.abs(offsets) * 0.5))
        return at + offsets[best], float(contrast[best])
    best = int(np.argmax(np.where(centre, profile - np.abs(offsets) * 0.8, -1e9)))
    # The line's centre: the ink above the paper either side of it, down to half the peak.
    paper = float(np.percentile(profile, 15))
    level = paper + (profile[best] - paper) / 2
    low = high = best
    while low > 0 and profile[low - 1] >= level:
        low -= 1
    while high < len(profile) - 1 and profile[high + 1] >= level:
        high += 1
    weight = profile[low:high + 1] - paper + 1e-6
    return at + float((weight * offsets[low:high + 1]).sum() / weight.sum()), float(profile[best] - paper)


def walls_of(ring):
    """A reading's walls in grid coordinates: (vertical, position, start, end, inside side)."""
    walls = []
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2
    for a, b in zip(ring, ring[1:] + ring[:1]):
        vertical = abs(b[1] - a[1]) > abs(b[0] - a[0])
        axis = 0 if vertical else 1
        start, end = a[1 - axis], b[1 - axis]
        inside = (-1 if end > start else 1) * (1 if area > 0 else -1) * (1 if vertical else -1)
        walls.append((vertical, (a[axis] + b[axis]) / 2, min(start, end), max(start, end), inside))
    for one, two in zip(walls, walls[1:] + walls[:1]):
        if one[0] == two[0]:
            raise SystemExit("a reading's walls must alternate between the grid's two directions")
    return walls


def fit_ring(sheet, points, angle, mode):
    """A read ring moved onto the drawing: [(u, v)], and each wall's strength."""
    walls = walls_of([to_grid(point, angle) for point in points])
    fitted = [fit_wall(sheet, *wall[:4], angle, mode, wall[4]) for wall in walls]
    corners = []
    for index, wall in enumerate(walls):
        before, here = fitted[index - 1][0], fitted[index][0]
        corners.append((before, here) if not wall[0] else (here, before))
    return corners, [strength for _, strength in fitted]


def grid_angle(sheet, rings, guess, mode, span=1.2, step=0.05):
    """The drawing grid's angle: the one at which the read walls lie sharpest on the drawing."""
    best = None
    for angle in np.arange(guess - span, guess + span + 1e-9, step):
        score = sum(sum(strength * (wall[3] - wall[2]) for strength, wall in
                        zip(fit_ring(sheet, ring, angle, mode)[1], walls_of([to_grid(p, angle) for p in ring])))
                    for ring in rings)
        if best is None or score > best[0]:
            best = (score, float(angle))
    return round(best[1], 2)
