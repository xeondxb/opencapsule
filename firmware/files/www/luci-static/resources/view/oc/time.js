'use strict';
'require view';
'require rpc';
'require uci';
'require ui';

/* Time (Advanced): sources in the owner's order: router, browser, internet (off by default). */
var callStatus = rpc.declare({ object: 'oc', method: 'time_status' });
var callSet = rpc.declare({ object: 'oc', method: 'time_set', params: [ 'router', 'browser', 'internet' ] });
var callSync = rpc.declare({ object: 'oc', method: 'sync_now' });
var callZone = rpc.declare({ object: 'oc', method: 'timezone_set', params: [ 'zone' ] });
var callSetTime = rpc.declare({ object: 'oc', method: 'set_time', params: [ 'epoch' ] });
var callRestore = rpc.declare({ object: 'oc', method: 'restore', params: [ 'page' ] });

function lastText(l) {
	if (!l) return _('Not synced since the box started (the clock chip kept the time).');
	if (!l.ok) return _('Last try %s: no time server answered%s.').format(new Date(l.time * 1000).toLocaleString(), l.tried ? _(' (tried %s)').format(l.tried) : '');
	return _('Set %s from %s%s.').format(new Date(l.time * 1000).toLocaleString(),
		{ router: _('the router'), browser: _('the browser'), internet: _('an internet time server') }[l.source] || l.source, l.server ? ' (' + l.server + ')' : '');
}

return view.extend({
	load: function() { return Promise.all([ callStatus(), uci.load('opencapsule') ]); },

	render: function(data) {
		var st = data[0], skew = Math.round(Date.now() / 1000) - st.time;
		function box(id, on, title, text) {
			return E('label', { 'style': 'display:block;margin:.6rem 0' }, [ E('input', { 'type': 'checkbox', 'id': id, 'checked': on ? '' : null }), ' ',
				E('strong', {}, title), E('div', { 'class': 'cbi-value-description', 'style': 'margin-left:1.6rem;max-width:72ch' }, text) ]);
		}
		var g = function(k, d) { var v = uci.get('opencapsule', 'time', k); return v == null ? d : v == '1'; };
		return E('div', {}, [
			E('h2', {}, _('Time')),
			E('p', {}, _('Backups and sign-in need the right time. The clock chip on the board keeps time while the box is unplugged; these sources correct it, in this order, and every correction is written back to the chip.')),
			E('dl', { 'class': 'oc-facts' }, [
				E('dt', {}, _('Time zone')), E('dd', {}, st.zone || 'UTC'),
				E('dt', {}, _('Box time')), E('dd', {}, new Date(st.time * 1000).toLocaleString() + (Math.abs(skew) > 5 ? _(' (%d s off this computer)').format(skew) : _(' (matches this computer)'))),
				E('dt', {}, _('Clock chip')), E('dd', {}, st.rtc || '–'),
				E('dt', {}, _('Last sync')), E('dd', {}, lastText(st.last)),
				E('dt', {}, _('Router time servers')), E('dd', {}, (st.router_ntp || st.router_gw) ? (st.router_ntp + ' ' + st.router_gw).split(/\s+/).filter(function(a, i, l) { return a && l.indexOf(a) == i; }).join(', ') : _('none known (no router address yet)')) ]),
			E('h3', {}, _('Time zone')),
			(function() {
				var here = ''; try { here = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
				var zones = st.zones || [], sel = E('select', { 'id': 'oc-zone', 'class': 'cbi-input-select' },
					[ 'UTC' ].concat(zones).map(function(z) { return E('option', { 'value': z, 'selected': z == (st.zone || 'UTC') ? '' : null }, z.replace(/_/g, ' ')); }));
				var apply = function(z) { return callZone(z).then(function(r) {
					ui.addNotification(null, E('p', r.ok ? _('Time zone set to %s. New scans and the logs use it from now on.').format(z) : r.message), r.ok ? 'info' : 'danger');
					if (r.ok) window.setTimeout(function() { location.reload(); }, 1200); }); };
				return E('div', {}, [
					E('p', {}, _('The box files scans in date folders and writes the logs in this time zone. First setup takes it from your browser.')),
					E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-zone' }, _('Time zone')), E('div', { 'class': 'cbi-value-field' }, sel) ]),
					E('div', { 'class': 'oc-actions' }, [
						E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() { return apply(sel.value); }) }, _('Save time zone')),
						(here && here != st.zone && zones.indexOf(here) >= 0) ? E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() { return apply(here); }) },
							_('Use this browser\'s time zone (%s)').format(here.replace(/_/g, ' '))) : '' ]) ]);
			})(),
			E('h3', {}, _('Sources')),
			box('oc-t-router', g('router', true), _('1. The home router'), _('Asks the time servers your router announces, then the router itself. Stays on your network.')),
			box('oc-t-browser', g('browser', true), _('2. Your browser at sign-in'), _('When this computer\'s time differs by more than 5 seconds, the Overview page offers to correct the box.')),
			box('oc-t-internet', g('internet', false), _('3. Internet time servers'), _('Off by default. When on, the box contacts public time servers (pool.ntp.org) once an hour. This is the only reason the box would reach the internet.')),
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
					return callSet(document.getElementById('oc-t-router').checked, document.getElementById('oc-t-browser').checked, document.getElementById('oc-t-internet').checked)
						.then(function() { ui.addNotification(null, E('p', _('Time sources saved.')), 'info'); });
				}) }, _('Save time sources')),
				E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
					return callSync().then(function(r) { ui.addNotification(null, E('p', lastText(r.last)), r.ok ? 'info' : 'warning'); });
				}) }, _('Sync now')),
				E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
					return callSetTime(Math.round(Date.now() / 1000)).then(function() { location.reload(); });
				}) }, _('Use this computer\'s time')),
				E('button', { 'class': 'btn cbi-button-reset', 'click': ui.createHandlerFn(this, function() {
					return callRestore('time').then(function() { location.reload(); });
				}) }, _('Restore defaults for this page')) ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
