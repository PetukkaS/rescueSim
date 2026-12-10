"""
Digitize the thesis heatmaps (Figures 3.2 and 3.3) into sample values in minutes.

Input: the figure images embedded in the local thesis PDF (kept out of git). Output: numbers only.
Usage: python -I scripts/benchmark/digitize_thesis_figures.py THESIS.pdf scripts/benchmark/thesis-figures.json

Method: the heatmap is drawn with 50 % opacity. Over open water the layer beneath is plain, so a pixel
colour identifies a position on the figure's own colour bar. The bar is linear between limits fixed by
two labelled ticks, read once by hand below.
"""
import json, re, struct, sys, zlib

# PDF object number, panel, bases used, and two labelled colour-bar ticks as (minutes, pixel row).
FIGURES = [
    (103, '3.2a', ['t2'], (42, 99), (28, 707)),
    (104, '3.2b', ['t1', 't2', 't3'], (40, 207), (20, 687)),
    (105, '3.2c', ['t1', 't2', 't3', 't4'], (37.5, 163), (20, 704)),
    (106, '3.2d', ['t1', 't2', 't3', 't4', 't5', 't6'], (48, 151), (32, 707)),
]
# Plot frame in pixels and the geographic extent it shows (grid points of Appendix A).
LEFT, RIGHT, TOP, BOTTOM = 125.5, 833.5, 115.5, 693.5
BAR_X, BAR_TOP, BAR_BOTTOM = 880, 97, 712


def image(data, number):
    start = re.search(rb'(?<!\d)%d 0 obj\b' % number, data).start()
    s = data.find(b'stream', start) + 6
    s += 2 if data[s:s + 2] == b'\r\n' else 1
    head = data[start:s]
    width, height = (int(re.search(key + rb'\s+(\d+)', head).group(1)) for key in (rb'/Width', rb'/Height'))
    raw = zlib.decompressobj().decompress(data[s:])
    stride = width * 3
    if len(raw) == height * stride:
        return [raw[y * stride:(y + 1) * stride] for y in range(height)]
    assert len(raw) == height * (stride + 1), 'unexpected image encoding'
    rows, previous = [], bytearray(stride)
    for y in range(height):
        kind = raw[y * (stride + 1)]
        row = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for i in range(stride):
            a = row[i - 3] if i >= 3 else 0
            b = previous[i]
            c = previous[i - 3] if i >= 3 else 0
            if kind == 1: row[i] = (row[i] + a) & 255
            elif kind == 2: row[i] = (row[i] + b) & 255
            elif kind == 3: row[i] = (row[i] + (a + b) // 2) & 255
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                row[i] = (row[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(row)
        previous = row
    return rows


def main(pdf, out):
    data = open(pdf, 'rb').read()
    # Sample points over open ocean, in plot fractions (x from west, y from south).
    samples = [(x / 100, y / 100) for x in (1, 3, 5, 7, 9, 11, 13, 15) for y in range(3, 100, 4)]
    figures = []
    for number, panel, bases, high, low in FIGURES:
        rows = image(data, number)
        pixel = lambda x, y: tuple(rows[y][x * 3:x * 3 + 3])
        per_pixel = (high[0] - low[0]) / (low[1] - high[1])
        value = lambda y: low[0] + (low[1] - y) * per_pixel
        bar = [(pixel(BAR_X, y), value(y)) for y in range(BAR_TOP, BAR_BOTTOM + 1)]
        points = []
        for fx, fy in samples:
            x = round(LEFT + fx * (RIGHT - LEFT))
            y = round(BOTTOM - fy * (BOTTOM - TOP))
            colour = pixel(x, y)
            distance, minutes = min((sum((a - b) ** 2 for a, b in zip(colour, c)), v) for c, v in bar)
            if distance <= 48:  # Reject pixels that are not a pure heatmap-over-water colour.
                points.append([fx, fy, round(minutes, 2)])
        figures.append({'figure': panel, 'bases': bases, 'min': round(value(BAR_BOTTOM), 2),
                        'max': round(value(BAR_TOP), 2), 'points': points})
        print(panel, len(points), 'samples; colour bar', figures[-1]['min'], 'to', figures[-1]['max'])
    json.dump({'source': 'Suurnäkki (2025), Figure 3.2, digitized from the embedded images', 'figures': figures},
              open(out, 'w', encoding='utf-8'), separators=(',', ':'))


main(*sys.argv[1:])
