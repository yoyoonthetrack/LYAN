const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');

const RES = path.join(__dirname, '..', 'android/app/src/main/res');
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

// Only 8-bit RGBA, non-interlaced PNGs (the format of the launcher icons).
function readPng(file) {
    const buf = fs.readFileSync(file);
    let pos = 8;
    let width = 0;
    let height = 0;
    const idat = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const body = buf.subarray(pos + 8, pos + 8 + len);
        if (type === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            assert.deepEqual([body[8], body[9], body[12]], [8, 6, 0], `${file}: RGBA 8 bits non entrelacé attendu`);
        } else if (type === 'IDAT') idat.push(body);
        pos += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * 4;
    const data = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        for (let x = 0; x < stride; x += 1) {
            const v = raw[y * (stride + 1) + 1 + x];
            const a = x >= 4 ? data[y * stride + x - 4] : 0;
            const b = y > 0 ? data[(y - 1) * stride + x] : 0;
            const c = x >= 4 && y > 0 ? data[(y - 1) * stride + x - 4] : 0;
            let p = 0;
            if (filter === 1) p = a;
            else if (filter === 2) p = b;
            else if (filter === 3) p = (a + b) >> 1;
            else if (filter === 4) {
                const e = a + b - c;
                const pa = Math.abs(e - a);
                const pb = Math.abs(e - b);
                const pc = Math.abs(e - c);
                p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            data[y * stride + x] = (v + p) & 0xff;
        }
    }
    return { width, height, data };
}

function maxRadius(file) {
    const png = readPng(file);
    const c = png.width / 2;
    let r = 0;
    for (let y = 0; y < png.height; y += 1) {
        for (let x = 0; x < png.width; x += 1) {
            if (png.data[(y * png.width + x) * 4 + 3] > 24) r = Math.max(r, Math.hypot(x + 0.5 - c, y + 0.5 - c));
        }
    }
    return { size: png.width, r };
}

test('adaptive icon: the whole LYANN logo stays inside the 66 dp safe circle', () => {
    const xml = fs.readFileSync(path.join(RES, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    assert.match(xml, /<foreground android:drawable="@mipmap\/ic_launcher_foreground"\/>/);
    for (const [density, k] of Object.entries(DENSITIES)) {
        const { size, r } = maxRadius(path.join(RES, `mipmap-${density}/ic_launcher_foreground.png`));
        assert.equal(size, Math.round(108 * k), density);
        const dp = (r / size) * 108;
        assert.ok(dp <= 33, `${density}: logo reaches ${dp.toFixed(1)} dp from the centre`);
        assert.ok(dp >= 26, `${density}: logo too small (${dp.toFixed(1)} dp)`);
    }
});

test('legacy round icon is actually round', () => {
    for (const density of Object.keys(DENSITIES)) {
        const png = readPng(path.join(RES, `mipmap-${density}/ic_launcher_round.png`));
        assert.equal(png.data[3], 0, `${density}: transparent corner`);
    }
});
