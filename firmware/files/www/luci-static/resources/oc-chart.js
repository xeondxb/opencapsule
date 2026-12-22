'use strict';
'require baseclass';
'require dom';
'require rpc';

var callStats = rpc.declare({ object: 'oc', method: 'stats', params: [ 'hours' ] });

/* OpenCapsule dashboard graphs (Phase 3 item 4): small inline-SVG line charts, no library, offline.
   One y-axis per chart (two measures of different scale get two charts). At most two series, colors in
   fixed order (validated: blue, orange; dark-theme steps from the same ramps, see oc.css --oc-s1/2),
   each series named at its line end and in a legend, so identity never rests on color alone.
   Hover/tap: crosshair + tooltip. "Show as table" gives the same numbers as text.
   series: [ { name, values: [ [epoch, number|null], ... ], fmt: function(v) } ] */

var W = 640, H = 180, PL = 46, PR = 74, PT = 12, PB = 24;

function svg(tag, attrs, kids) {
	var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
	for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
	(kids || []).forEach(function(c) { e.appendChild(typeof c == 'string' ? document.createTextNode(c) : c); });
	return e;
}
function hm(t) { var d = new Date(t * 1000); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
function day(t) { return new Date(t * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }); }
function nice(lo, hi) {
	if (lo == hi) { lo -= 1; hi += 1; }
	var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / 3))), m = span / step;
	step *= m > 15 ? 5 : m > 6 ? 2 : 1;
	return [ Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step ];
}

return baseclass.extend({
	/* title: text; opts.min: lowest y (e.g. 0); opts.step: smallest axis step (e.g. 1 for whole degrees) */
	line: function(title, series, opts) {
		opts = opts || {};
		var pts = [], ts = [];
		series.forEach(function(s) { s.values.forEach(function(p) { if (p[1] != null) { pts.push(p[1]); ts.push(p[0]); } }); });
		var fig = E('figure', { 'class': 'oc-chart' }, [ E('figcaption', {}, title) ]);
		if (pts.length < 2) {
			fig.appendChild(E('p', { 'class': 'oc-empty' }, _('Not enough data yet: the box records a point every 5 minutes.')));
			return fig;
		}
		var t0 = Math.min.apply(null, ts), t1 = Math.max.apply(null, ts);
		var lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts);
		if (opts.min != null) lo = Math.min(lo, opts.min);
		var n = nice(lo, hi), y0 = n[0], y1 = n[1], ystep = n[2];
		if (opts.step && ystep < opts.step) {   /* whole numbers: no repeated axis labels */
			ystep = opts.step; y0 = Math.floor(lo / ystep) * ystep; y1 = Math.ceil(hi / ystep) * ystep;
			if (y1 - y0 < 2 * ystep) y1 = y0 + 2 * ystep;
		}
		var X = function(t) { return PL + (t - t0) / Math.max(1, t1 - t0) * (W - PL - PR); };
		var Y = function(v) { return PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB); };
		var fmt0 = series[0].fmt || String;

		var g = svg('svg', { 'viewBox': '0 0 ' + W + ' ' + H, 'class': 'oc-chart-svg', 'role': 'img',
			'aria-label': title + ': ' + series.map(function(s) {
				var v = s.values.filter(function(p) { return p[1] != null; });
				return s.name + ' ' + (s.fmt || String)(v[v.length - 1][1]);
			}).join(', ') });
		/* recessive grid + y labels */
		for (var v = y0; v <= y1 + ystep / 2; v += ystep) {
			g.appendChild(svg('line', { 'x1': PL, 'x2': W - PR, 'y1': Y(v), 'y2': Y(v), 'class': 'grid' }));
			g.appendChild(svg('text', { 'x': PL - 6, 'y': Y(v) + 4, 'text-anchor': 'end', 'class': 'ax' }, [ fmt0(v) ]));
		}
		/* x labels: start, middle, end */
		var long = (t1 - t0) > 36 * 3600;
		[ t0, (t0 + t1) / 2, t1 ].forEach(function(t, i) {
			g.appendChild(svg('text', { 'x': X(t), 'y': H - 6, 'text-anchor': [ 'start', 'middle', 'end' ][i], 'class': 'ax' }, [ long ? day(t) : hm(t) ]));
		});
		/* lines (gaps where a value is missing) + end labels */
		var ends = [];
		series.forEach(function(s, i) {
			var d = '', pen = false;
			s.values.forEach(function(p) {
				if (p[1] == null) { pen = false; return; }
				d += (pen ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1); pen = true;
			});
			g.appendChild(svg('path', { 'd': d, 'class': 's' + (i + 1) }));
			var last = s.values.filter(function(p) { return p[1] != null; }).pop();
			ends.push({ y: Y(last[1]), text: s.name, cls: 's' + (i + 1) });
		});
		if (ends.length == 2 && Math.abs(ends[0].y - ends[1].y) < 14) {   /* keep end labels apart */
			var up = ends[0].y <= ends[1].y ? 0 : 1; ends[up].y -= 7; ends[1 - up].y += 7;
		}
		ends.forEach(function(e) { g.appendChild(svg('text', { 'x': W - PR + 6, 'y': e.y + 4, 'class': 'lbl' }, [ e.text ])); });

		/* hover layer: crosshair + tooltip, the whole plot is the hit target */
		var cross = svg('line', { 'y1': PT, 'y2': H - PB, 'class': 'cross', 'visibility': 'hidden' });
		var dots = series.map(function(s, i) { return svg('circle', { 'r': 4, 'class': 'dot s' + (i + 1), 'visibility': 'hidden' }); });
		g.appendChild(cross); dots.forEach(function(c) { g.appendChild(c); });
		var tip = E('div', { 'class': 'oc-chart-tip', 'hidden': '' });
		var hit = svg('rect', { 'x': PL, 'y': PT, 'width': W - PL - PR, 'height': H - PT - PB, 'fill': 'transparent' });
		function show(ev) {
			var r = g.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * W;
			var t = t0 + (x - PL) / (W - PL - PR) * (t1 - t0), best = null;
			series[0].values.forEach(function(p) { if (best == null || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p; });
			if (!best) return;
			cross.setAttribute('x1', X(best[0])); cross.setAttribute('x2', X(best[0])); cross.setAttribute('visibility', 'visible');
			var lines = [ E('b', {}, (long ? day(best[0]) + ' ' : '') + hm(best[0])) ];
			series.forEach(function(s, i) {
				var p = s.values.filter(function(q) { return q[0] == best[0]; })[0];
				if (p && p[1] != null) {
					dots[i].setAttribute('cx', X(p[0])); dots[i].setAttribute('cy', Y(p[1])); dots[i].setAttribute('visibility', 'visible');
					lines.push(E('span', {}, [ E('i', { 'class': 'k s' + (i + 1) }), s.name + ' ' + (s.fmt || String)(p[1]) ]));
				} else dots[i].setAttribute('visibility', 'hidden');
			});
			dom.content(tip, lines); tip.hidden = false;
			tip.style.left = Math.min(Math.max(0, ev.clientX - r.left + 12), r.width - 150) + 'px';
		}
		function hide() { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach(function(c) { c.setAttribute('visibility', 'hidden'); }); }
		hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show); hit.addEventListener('pointerleave', hide);
		g.appendChild(hit);

		var legend = series.length > 1 ? E('div', { 'class': 'oc-chart-legend' }, series.map(function(s, i) {
			return E('span', {}, [ E('i', { 'class': 'k s' + (i + 1) }), s.name ]); })) : '';
		/* table view: the same numbers as text (one row per hour at most, newest first) */
		var rows = [], lastH = null;
		series[0].values.slice().reverse().forEach(function(p) {
			var h = Math.floor(p[0] / 3600); if (h === lastH) return; lastH = h;
			rows.push(E('tr', {}, [ E('td', {}, (long ? day(p[0]) + ' ' : '') + hm(p[0])) ].concat(series.map(function(s) {
				var q = s.values.filter(function(r) { return r[0] == p[0]; })[0];
				return E('td', {}, q && q[1] != null ? (s.fmt || String)(q[1]) : '–'); }))));
		});
		var table = E('details', { 'class': 'oc-chart-table' }, [ E('summary', {}, _('Show as table')),
			E('table', {}, [ E('tr', {}, [ E('th', {}, _('Time')) ].concat(series.map(function(s) { return E('th', {}, s.name); }))) ].concat(rows)) ]);

		if (legend) fig.appendChild(legend);   /* one series: no legend (end label names it) */
		fig.appendChild(E('div', { 'class': 'oc-chart-plot' }, [ g, tip ]));
		fig.appendChild(table);
		return fig;
	},

	/* history panel: kind 'hardware' (temperatures, fan) or 'overview' (disk use, network); loads itself */
	history: function(kind) {
		var self = this, box = E('div', { 'class': 'oc-charts' }, E('p', { 'class': 'oc-empty' }, _('Loading graphs…')));
		var btns = [ [ 24, _('Last 24 hours') ], [ 168, _('Last 7 days') ] ].map(function(b) {
			return E('button', { 'class': 'btn', 'type': 'button', 'aria-pressed': b[0] == 24 ? 'true' : 'false', 'click': function(ev) {
				btns.forEach(function(x) { x.setAttribute('aria-pressed', x === ev.currentTarget ? 'true' : 'false'); });
				draw(b[0]);
			} }, b[1]);
		});
		function c(v) { return Math.round(v) + ' °C'; }
		function draw(hours) {
			return callStats(hours).then(function(r) {
				var rows = (r && r.rows) || [], charts;
				if (kind == 'hardware') charts = [
					self.line(_('Temperatures'), [ { name: _('Board'), values: self.col(rows, 1), fmt: c },
						{ name: _('Disk'), values: self.col(rows, 2), fmt: c } ], { step: 1 }),
					self.line(_('Fan speed'), [ { name: _('Fan'), values: self.col(rows, 3), fmt: function(v) { return Math.round(v) + ' rpm'; } } ], { min: 0, step: 100 }) ];
				else charts = [
					self.line(_('Backup disk used'), [ { name: _('Used'), values: self.col(rows, 6, function(k) { return k / 1048576; }),
						fmt: function(v) { return v >= 100 ? Math.round(v) + ' GB' : v.toFixed(1) + ' GB'; } } ], { min: 0 }),
					self.line(_('Network traffic'), [ { name: _('In'), values: self.rate(rows, 8), fmt: mbs }, { name: _('Out'), values: self.rate(rows, 9), fmt: mbs } ], { min: 0 }) ];
				dom.content(box, charts);
			}).catch(function(e) { console.error('oc-chart: ' + (e && e.stack || e)); dom.content(box, E('p', { 'class': 'oc-empty' }, _('The graphs could not be loaded.'))); });
		}
		function mbs(v) { return (v / 1e6 >= 10 ? Math.round(v / 1e6) : (v / 1e6).toFixed(1)) + ' MB/s'; }
		draw(24);
		return E('div', {}, [ E('div', { 'class': 'oc-period', 'role': 'group', 'aria-label': _('Period') }, btns), box ]);
	},

	/* byte counters -> rate per second; a counter that went backwards (restart) gives a gap */
	rate: function(rows, col) {
		var out = [];
		for (var i = 1; i < rows.length; i++) {
			var a = rows[i - 1], b = rows[i], dt = b[0] - a[0];
			out.push([ b[0], (a[col] != null && b[col] != null && b[col] >= a[col] && dt > 0) ? (b[col] - a[col]) / dt : null ]);
		}
		return out;
	},

	col: function(rows, col, f) { return rows.map(function(r) { return [ r[0], r[col] == null ? null : (f ? f(r[col]) : r[col]) ]; }); }
});
