"""Check annotated multi-instance template geometry in untransformed SVG units."""

import argparse
from math import isfinite
from pathlib import Path
import xml.etree.ElementTree as ET
from typing import NamedTuple


class Box(NamedTuple):
    x: float
    y: float
    w: float
    h: float

    def relative(self, frame):
        return Box(self.x - frame.x, self.y - frame.y, self.w, self.h)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(path: Path):
    root = ET.parse(path).getroot()
    require(not any("transform" in node.attrib for node in root.iter()),
            "Transforms are unsupported. Use flat template coordinates.")
    stacks, rows, tiers = {}, {}, {}
    pool = None
    for node in root.iter("{http://www.w3.org/2000/svg}rect"):
        attrs = node.attrib
        if not any(key.startswith("data-") for key in attrs):
            continue
        box = Box(*(float(attrs[key]) for key in ("x", "y", "width", "height")))
        require(all(map(isfinite, box)) and min(box.w, box.h) > 0, f"Invalid box {box}")
        if "data-stack" in attrs:
            group, key = stacks, attrs["data-stack"]
        elif "data-pool" in attrs:
            require(pool is None, "Template supports one pool")
            pool = box, attrs["data-pool"].split()
            continue
        elif "data-tier" in attrs:
            group, key = tiers, attrs["data-tier"]
        else:
            group, key = rows.setdefault(attrs["data-stack-id"], {}), attrs["data-row"]
        require(key and key not in group, f"Missing or duplicate id: {key}")
        group[key] = box

    require(len(stacks) >= 2 and stacks.keys() == rows.keys(), "Check stack/row IDs")
    order = sorted(stacks, key=lambda name: stacks[name].x)
    first = stacks[order[0]]
    previous = None
    for name in order:
        frame = stacks[name]
        require(frame[1:] == first[1:], f"{name}: stack geometry differs")
        if previous:
            require(frame.x > previous.x + previous.w, f"{name}: missing lane")
        previous = frame
        require(rows[name].keys() == rows[order[0]].keys(), f"{name}: inconsistent rows")
        bottom = frame.y
        for key, box in sorted(rows[name].items(), key=lambda item: item[1].y):
            require(frame.x < box.x and box.x + box.w < frame.x + frame.w
                    and bottom < box.y and box.y + box.h < frame.y + frame.h,
                    f"{name}/{key}: overflow or overlap")
            require(box.relative(frame) == rows[order[0]][key].relative(first),
                    f"{name}/{key}: row misaligned")
            bottom = box.y + box.h

    require(pool and tiers, "Expected a shared pool and at least one tier")
    frame, owners = pool
    require(owners and all(name in stacks for name in owners), "Unknown pool owner")
    left, right = stacks[owners[0]], stacks[owners[-1]]
    require(owners == order[order.index(owners[0]):order.index(owners[-1]) + 1],
            "Template expects contiguous owners in reading order")
    require(frame.y > left.y + left.h and frame.x == left.x
            and frame.x + frame.w == right.x + right.w, "Pool span does not match owners")
    start = min(box.x for box in rows[owners[0]].values())
    end = max(box.x + box.w for box in rows[owners[-1]].values())
    bottom = frame.y
    for key, box in sorted(tiers.items(), key=lambda item: item[1].y):
        require(box.x == start and box.x + box.w == end
                and bottom < box.y and box.y + box.h < frame.y + frame.h,
                f"{key}: tier misaligned or overlapping")
        bottom = box.y + box.h


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("svg", type=Path)
    args = parser.parse_args()
    try:
        check(args.svg)
    except (ET.ParseError, OSError, ValueError, KeyError) as error:
        parser.error(str(error))
    print("Grid and pool bounds OK. Inspect labels, paths and semantics separately.")
