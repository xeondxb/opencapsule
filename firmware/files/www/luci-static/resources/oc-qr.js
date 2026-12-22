'use strict';
'require baseclass';

/* Small offline QR code encoder (byte mode, error correction level M) for the two-factor setup page.
   Follows ISO/IEC 18004 the way Project Nayuki's MIT-licensed reference does; written for OpenCapsule.
   matrix(text) -> array of rows of booleans (dark = true); svg(text, px) -> <svg> element. */

var ECC_M = [ -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28 ];
var BLOCKS_M = [ -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49 ];

function bit(x, i) { return ((x >>> i) & 1) != 0; }
function rawModules(v) {
	var r = (16 * v + 128) * v + 64;
	if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; }
	return r;
}
function dataCodewords(v) { return Math.floor(rawModules(v) / 8) - ECC_M[v] * BLOCKS_M[v]; }
function gmul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; }
function rsDivisor(deg) {
	var r = []; for (var i = 0; i < deg - 1; i++) r.push(0); r.push(1);
	var root = 1;
	for (var i = 0; i < deg; i++) {
		for (var j = 0; j < r.length; j++) { r[j] = gmul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
		root = gmul(root, 2);
	}
	return r;
}
function rsRemainder(data, div) {
	var r = div.map(function() { return 0; });
	data.forEach(function(b) {
		var f = b ^ r.shift(); r.push(0);
		div.forEach(function(c, i) { r[i] ^= gmul(c, f); });
	});
	return r;
}
function utf8(s) {
	var out = [], e = unescape(encodeURIComponent(s));
	for (var i = 0; i < e.length; i++) out.push(e.charCodeAt(i));
	return out;
}

function matrix(text) {
	var bytes = utf8(text), v, cap;
	for (v = 1; v <= 40; v++) { cap = dataCodewords(v) * 8; if (4 + (v <= 9 ? 8 : 16) + bytes.length * 8 <= cap) break; }
	if (v > 40) throw new Error('text too long for a QR code');
	/* bit stream: mode, length, data, terminator, padding */
	var bb = [];
	function put(val, len) { for (var i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1); }
	put(4, 4); put(bytes.length, v <= 9 ? 8 : 16); bytes.forEach(function(b) { put(b, 8); });
	put(0, Math.min(4, cap - bb.length)); put(0, (8 - bb.length % 8) % 8);
	for (var p = 0xEC; bb.length < cap; p ^= 0xEC ^ 0x11) put(p, 8);
	var data = []; for (var i = 0; i < bb.length; i += 8) { var x = 0; for (var j = 0; j < 8; j++) x = (x << 1) | bb[i + j]; data.push(x); }
	/* blocks + error correction, interleaved */
	var nb = BLOCKS_M[v], ecl = ECC_M[v], raw = Math.floor(rawModules(v) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
	var div = rsDivisor(ecl), blocks = [], k = 0;
	for (var i = 0; i < nb; i++) {
		var d = data.slice(k, k + shortLen - ecl + (i < nShort ? 0 : 1)); k += d.length;
		var e = rsRemainder(d, div);
		if (i < nShort) d.push(0);
		blocks.push(d.concat(e));
	}
	var cw = [];
	for (var i = 0; i < blocks[0].length; i++) blocks.forEach(function(b, j) { if (i != shortLen - ecl || j >= nShort) cw.push(b[i]); });

	var size = v * 4 + 17, m = [], fn = [];
	for (var y = 0; y < size; y++) { m.push([]); fn.push([]); for (var x = 0; x < size; x++) { m[y].push(false); fn[y].push(false); } }
	function set(x, y, dark) { m[y][x] = dark; fn[y][x] = true; }
	for (var i = 0; i < size; i++) { set(6, i, i % 2 == 0); set(i, 6, i % 2 == 0); }
	[ [ 3, 3 ], [ size - 4, 3 ], [ 3, size - 4 ] ].forEach(function(c) {
		for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
			var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = c[0] + dx, yy = c[1] + dy;
			if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, d != 2 && d != 4);
		}
	});
	if (v > 1) {
		var na = Math.floor(v / 7) + 2, step = v == 32 ? 26 : Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, pos = [ 6 ];
		for (var q = size - 7; pos.length < na; q -= step) pos.splice(1, 0, q);
		for (var i = 0; i < na; i++) for (var j = 0; j < na; j++) {
			if ((i == 0 && j == 0) || (i == 0 && j == na - 1) || (i == na - 1 && j == 0)) continue;
			for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
		}
	}
	function format(mask) {
		var d = (0 << 3) | mask, r = d;   /* level M = 0 */
		for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
		var b = ((d << 10) | r) ^ 0x5412;
		for (var i = 0; i <= 5; i++) set(8, i, bit(b, i));
		set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
		for (var i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
		for (var i = 0; i < 8; i++) set(size - 1 - i, 8, bit(b, i));
		for (var i = 8; i < 15; i++) set(8, size - 15 + i, bit(b, i));
		set(8, size - 8, true);
	}
	format(0);
	if (v >= 7) {
		var r = v; for (var i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
		var b = (v << 12) | r;
		for (var i = 0; i < 18; i++) { var a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, bit(b, i)); set(c, a, bit(b, i)); }
	}
	/* data in the zigzag order */
	var n = 0;
	for (var right = size - 1; right >= 1; right -= 2) {
		if (right == 6) right = 5;
		for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
			var x = right - j, up = ((right + 1) & 2) == 0, y = up ? size - 1 - vert : vert;
			if (!fn[y][x] && n < cw.length * 8) { m[y][x] = bit(cw[n >>> 3], 7 - (n & 7)); n++; }
		}
	}
	function mask(k) {
		for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
			if (fn[y][x]) continue;
			var inv = [ (x + y) % 2 == 0, y % 2 == 0, x % 3 == 0, (x + y) % 3 == 0, (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0,
				x * y % 2 + x * y % 3 == 0, (x * y % 2 + x * y % 3) % 2 == 0, ((x + y) % 2 + x * y % 3) % 2 == 0 ][k];
			if (inv) m[y][x] = !m[y][x];
		}
	}
	function penalty() {   /* runs, 2x2 blocks and balance (the finder-like rule is left out: any mask is valid) */
		var s = 0, dark = 0;
		for (var y = 0; y < size; y++) for (var t = 0; t < 2; t++) {
			var run = 1;
			for (var x = 1; x < size; x++) {
				var a = t ? m[x][y] : m[y][x], b = t ? m[x - 1][y] : m[y][x - 1];
				if (a == b) { run++; if (run == 5) s += 3; else if (run > 5) s++; } else run = 1;
			}
		}
		for (var y = 0; y < size - 1; y++) for (var x = 0; x < size - 1; x++)
			if (m[y][x] == m[y][x + 1] && m[y][x] == m[y + 1][x] && m[y][x] == m[y + 1][x + 1]) s += 3;
		for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (m[y][x]) dark++;
		return s + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
	}
	var best = 0, bestScore = Infinity;
	for (var k = 0; k < 8; k++) { mask(k); format(k); var sc = penalty(); if (sc < bestScore) { best = k; bestScore = sc; } mask(k); }
	mask(best); format(best);
	return m;
}

return baseclass.extend({
	matrix: matrix,
	/* black on white with the 4-module quiet zone, in every theme (phones read dark-on-light best) */
	svg: function(text, px) {
		var m = matrix(text), n = m.length + 8, d = '';
		for (var y = 0; y < m.length; y++) for (var x = 0; x < m.length; x++) if (m[y][x]) d += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z';
		var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), bg = document.createElementNS(ns, 'rect'), p = document.createElementNS(ns, 'path');
		s.setAttribute('viewBox', '0 0 ' + n + ' ' + n); s.setAttribute('width', px || 220); s.setAttribute('height', px || 220);
		s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('class', 'oc-qr'); s.setAttribute('role', 'img');
		s.setAttribute('aria-label', 'QR code');
		bg.setAttribute('width', n); bg.setAttribute('height', n); bg.setAttribute('fill', '#fff');
		p.setAttribute('d', d); p.setAttribute('fill', '#000');
		s.appendChild(bg); s.appendChild(p);
		return s;
	}
});
