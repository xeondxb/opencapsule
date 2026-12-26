'use strict';
'require view';
'require rpc';
'require poll';
'require oc-chart as chart';
'require dom';
'require menu-opencapsule as menu';

/* Overview (Normal mode). The headline is only "Your backups are safe." when every computer
   backed up recently and the disk and temperatures are fine; the
   wording comes from menu.boxState(), the same function that drives the rail and phone bar.
   Only real figures from the box; nothing is shown that the box did not measure. */
var callOverview = rpc.declare({ object: 'oc', method: 'overview' });
var callSetTime = rpc.declare({ object: 'oc', method: 'set_time', params: [ 'epoch' ] });
var callTotp = rpc.declare({ object: 'oc-totp', method: 'status' });
var callLive = rpc.declare({ object: 'a1470', method: 'live' });

/* Suggestion while two-factor sign-in is off: dismissable, remembered in this
   browser. Outside the 30-second refresh so it does not come back after "Not now". */
function totpHint() {
	try { if (localStorage.getItem('oc-2fa-hint') == 'off') return E('div'); } catch (e) {}
	var box = E('div');
	callTotp().then(function(t) {
		if (!t || t.enabled) return;
		dom.content(box, E('section', { 'class': 'oc-card oc-hint' }, [
			E('div', {}, [ E('strong', {}, _('Protect your box with two-factor sign-in')),
				E('p', {}, _('Signing in then also needs a code from an authenticator app on your phone, so a stolen password alone is not enough.')) ]),
			E('div', { 'class': 'oc-actions' }, [
				E('a', { 'class': 'btn cbi-button-apply', 'href': L.url('admin/box/signin') }, _('Set up two-factor sign-in')),
				E('button', { 'class': 'btn', 'click': function() { try { localStorage.setItem('oc-2fa-hint', 'off'); } catch (e) {} dom.content(box, ''); } }, _('Not now')) ]) ]));
	}).catch(function() {});
	return box;
}

function size(kb) { return '%1024.1mB'.format(kb * 1024); }

function ago(t, now) {
	var s = Math.max(0, now - t);
	if (s < 90) return _('just now');
	if (s < 5400) return _('%d min ago').format(Math.round(s / 60));
	if (s < 129600) return _('%d hours ago').format(Math.round(s / 3600));
	return _('%d days ago').format(Math.floor(s / 86400));
}

/* "Right now" card: backups running at this moment, Mac and Windows, connected
   computers and the last finished backup per computer. Polled every 5 seconds while the page is open;
   a backup leaves the list when it ends. Macs do not tell the box how long is left: the Mac shows that. */
var PHASE = { checking: _('Checking the backups'), connecting: _('Connecting'), layout: _('Reading the disk layout'),
	snapshot: _('Preparing a snapshot'), scanning: _('Looking for changes'), sending: _('Saving to the box'), tidying: _('Tidying old backups') };
function speed(b) { return b == null ? null : _('%s/s').format('%1024.1mB'.format(b)); }
function timeLeft(s) {
	if (s == null || s < 0) return null;
	if (s < 120) return _('less than 2 min left');
	if (s < 5400) return _('about %d min left').format(Math.round(s / 60));
	return _('about %d h %d min left').format(Math.floor(s / 3600), Math.round((s % 3600) / 60));
}
function nowCard(l) {
	if (!l) return E('section', { 'class': 'oc-card oc-now' }, [ E('h3', {}, _('Right now')), E('p', { 'class': 'oc-empty' }, _('Looking…')) ]);
	var rows = (l.active || []).map(function(a) {
		var win = a.os == 'windows', facts = [];
		if (win && a.percent != null) facts.push(_('%d %% done').format(Math.floor(a.percent)));
		if (a.bytes != null) facts.push(win && a.bytes_total ? _('%s of %s').format(size(a.bytes / 1024), size(a.bytes_total / 1024)) : _('%s received').format(size(a.bytes / 1024)));
		if (speed(a.speed)) facts.push(speed(a.speed));
		if (win && timeLeft(a.seconds_left)) facts.push(timeLeft(a.seconds_left));
		if (!win) facts.push(_('time left is shown on the Mac'));
		return E('li', { 'class': 'oc-computer', 'data-state': 'active' }, [
			menu.icon(/book/i.test(a.computer) ? 'laptop' : 'desktop'),
			E('div', { 'class': 'name' }, [ a.computer, E('small', {}, [
				(win ? _('Windows') : _('Mac')) + ' · ' + _('user %s').format(a.user || '–'),
				a.started ? ' · ' + _('started %s').format(ago(a.started, l.time)) : '' ]) ]),
			E('div', { 'class': 'when' }, [ E('b', {}, win && a.phase && PHASE[a.phase] ? PHASE[a.phase] : _('Backing up')), facts.join(', ') ]),
			win && a.percent != null ? E('div', { 'class': 'oc-meter', 'role': 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
				'aria-valuenow': Math.floor(a.percent), 'aria-label': _('Backup progress of %s').format(a.computer) },
				E('span', { 'style': 'width:%d%%'.format(Math.max(1, Math.min(100, Math.floor(a.percent)))) })) : '' ]);
	});
	var c = l.counts || {}, last = (l.last || []).slice(0, 8);
	return E('section', { 'class': 'oc-card oc-now' }, [
		E('h3', {}, _('Right now')),
		rows.length ? E('ul', { 'class': 'oc-computers', 'aria-live': 'polite' }, rows)
			: E('p', { 'class': 'oc-empty' }, l.asleep ? _('Nothing is backing up right now. The disk is resting.') : _('Nothing is backing up right now.')),
		E('p', { 'class': 'cbi-section-descr' }, [
			c.computers ? (c.computers == 1 ? _('1 computer connected.') : _('%d computers connected.').format(c.computers)) : _('No computer connected.'),
			' ', E('a', { 'class': 'oc-adv-inline', 'href': L.url('admin/box/sessions') }, _('Show sessions')) ]),
		last.length ? E('div', { 'class': 'oc-now-last' }, [ E('h4', {}, _('Last finished backup')),
			E('ul', {}, last.map(function(b) {
				return E('li', {}, [ E('strong', {}, b.computer), ' (' + (b.os == 'windows' ? _('Windows') : _('Mac')) + '): ', ago(b.time, l.time) ]); })) ]) : '' ]);
}

/* constant markup (no page data inside); LuCI's E can't create SVG elements */
var TOWER = '<svg class="oc-tower" viewBox="0 0 150 190" aria-hidden="true"><defs><linearGradient id="oc-al" x1="0" x2="1">' +
	'<stop offset="0" stop-color="#F7F9FA"/><stop offset=".5" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E3E8EB"/></linearGradient></defs>' +
	'<rect x="12" y="8" width="126" height="172" rx="26" fill="url(#oc-al)" stroke="#C9D1D6" stroke-width="1.5"/>' +
	'<rect x="12" y="8" width="126" height="16" rx="8" fill="#E6EBEE"/>' +
	'<circle class="halo" cx="75" cy="150" r="9"/><circle class="lamp" cx="75" cy="150" r="3.6"/></svg>';
function tower() { var d = document.createElement('div'); d.innerHTML = TOWER; return d.firstChild; }

function tile(ic, k, v, n, state, extra) {
	return E('div', { 'class': 'oc-tile', 'data-kind': ic, 'data-state': state || null }, [
		E('span', { 'class': 'ic' }, menu.icon(ic)), E('span', { 'class': 'k' }, k), E('span', { 'class': 'v' }, v), E('span', { 'class': 'n' }, n) ].concat(extra || []));
}

return view.extend({
	load: function() { return callOverview(); },

	body: function(o) {
		var s = menu.boxState(o), h = o.health || {}, d = o.disk || {}, sm = o.smart || {}, n = o.net || {};
		var rep = o.backups || {}, list = rep.backups || [], att = {};
		(rep.attention || []).forEach(function(a) { att[a.computer] = a; });

		var actions = s.action ? [ E('a', { 'class': 'btn primary', 'href': s.action.href }, s.action.text) ] :
			[ E('a', { 'class': 'btn primary', 'href': L.url('admin/backups') }, list.length ? _('Open backups') : _('Add a computer')) ];
		if (list.length && !s.action) actions.push(E('a', { 'class': 'btn', 'href': L.url('admin/help') }, _('Add a computer')));
		var hero = E('section', { 'class': 'oc-hero', 'data-state': s.state }, [ tower(), E('div', {}, [
			E('p', { 'class': 'oc-headline' }, s.headline),
			E('p', { 'class': 'oc-sub' }, s.detail),
			E('div', { 'class': 'oc-actions' }, actions) ]) ]);

		/* computers: last backup each (the 24-hour strip comes with Phase 2 backup tracking) */
		var rows = list.map(function(b) {
			var a = att[b.computer], when;
			if (b.last_backup) when = [ E('b', {}, ago(b.last_backup, o.time)), size(b.size_kb) ];
			else if (b.snapshots > 0 || !b.changed) when = [ E('b', {}, b.state), size(b.size_kb) ];
			else if (menu.firstBackupBusy(b)) when = [ E('b', {}, _('First backup running')), _('%s so far').format(size(b.size_kb)) ];
			else when = [ E('b', {}, _('First backup not finished')), _('%s so far, last activity %s').format(size(b.size_kb), ago(b.changed, o.time)) ];
			var laptop = /book/i.test(b.model || b.computer);
			return E('li', { 'class': 'oc-computer', 'data-state': a ? 'attention' : null }, [
				menu.icon(laptop ? 'laptop' : 'desktop'),
				E('div', { 'class': 'name' }, [ b.computer, E('small', {}, a ? a.text : _('Backup user %s').format(b.user)) ]),
				E('div', { 'class': 'when' }, when) ]);
		});
		var computers = E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('Computers')),
			rep.time ? E('p', { 'class': 'cbi-section-descr' }, _('Last checked %s. The box looks again every 15 minutes.').format(ago(rep.time, o.time))) : '',
			rows.length ? E('ul', { 'class': 'oc-computers' }, rows)
				: E('p', { 'class': 'oc-empty' }, d.mounted ? _('No backups on this box yet. Add a backup user on the Backups page, then pick this box in Time Machine.')
					: _('The list appears when the backup disk is available.')) ]);

		/* tiles: disk, temperatures, address, clock */
		var diskTile = d.mounted
			? tile('disk', _('Backup disk'), _('%s free').format(size(d.free_kb)),
				_('of %s').format(size(d.total_kb)) + (sm.present ? (sm.passed === false ? _(', health check failed') : _(', disk healthy')) : ''),
				sm.passed === false ? 'fault' : null,
				[ E('div', { 'class': 'bar' }, E('i', { 'style': 'width:%d%%'.format(d.total_kb ? Math.round(100 * (d.total_kb - d.free_kb) / d.total_kb) : 0) })) ])
			: tile('disk', _('Backup disk'), _('Not available'), _('Backups can\'t run'), 'fault');
		var maxb = Math.max.apply(null, (h.board || []).length ? h.board : [ NaN ]);
		var hot = h.fault && /hot|temperature|fan/i.test(h.fault);
		var tempTile = tile('temp', _('Temperature'), isNaN(maxb) ? '–' : _('%d °C').format(maxb),
			(h.disk != null ? _('Disk %d °C').format(h.disk) : _('Disk resting')) + (h.fan_rpm != null ? _(', fan %d rpm').format(h.fan_rpm) : ''),
			hot ? 'fault' : null);
		var fbIp = (n.fallback || '').split('/')[0];
		var addrs = (n.addrs || []).map(function(a) { return a.split('/')[0]; }).filter(function(a) { return a != fbIp; });
		var onFallback = (n.addrs || []).some(function(a) { return a.split('/')[0] == fbIp; });
		var addrTile = tile('net', _('Find the box at'), [ o.hostname, E('wbr'), '.local' ],
			addrs.length ? addrs.join(', ') + (n.proto == 'dhcp' ? _(', given by your router') : _(', fixed address'))
				: (onFallback ? _('%s (no router answered)').format(fbIp) : _('No address yet')));
		var skew = Math.round(Date.now() / 1000) - o.time;
		var clockTile = (Math.abs(skew) > 5 && o.browser_time)
			? tile('clock', _('Clock'), _('%d seconds off').format(skew), [ _('Compared with this computer. '),
				E('button', { 'class': 'btn', 'click': function() {
					return callSetTime(Math.round(Date.now() / 1000)).then(function() { location.reload(); });
				} }, _('Use this computer\'s time')) ], 'attention')
			: tile('clock', _('Clock'), _('Correct'), _('Matches this computer'));

		var changed = (o.changed || []).length ? E('div', { 'class': 'oc-changed' }, [
			E('p', {}, _('These advanced settings differ from the defaults:')),
			E('ul', {}, o.changed.map(function(c) { return E('li', {}, E('a', { 'href': c.url ? L.url(c.url) : L.url('admin/box', c.page) }, c.what)); })) ]) : '';

		return E('div', { 'id': 'oc-overview' }, [
			E('h2', {}, _('Overview')), hero, this.nowBox || '', changed, computers,
			E('div', { 'class': 'oc-tiles' }, [ diskTile, tempTile, addrTile, clockTile ]) ]);
	},

	render: function(o) {
		var self = this;
		this.nowBox = E('div', {}, nowCard(null));
		var live = function() {
			return callLive().then(function(l) { dom.content(self.nowBox, nowCard(l)); })
				.catch(function() { dom.content(self.nowBox, ''); });
		};
		live();
		poll.add(live, 5);
		poll.add(function() {
			return callOverview().then(function(n) { dom.content(document.getElementById('oc-overview').parentNode, self.body(n)); });
		}, 30);
		/* graphs outside the 30-second refresh, so an open table or the chosen period stays */
		return E('div', {}, [ totpHint(), E('div', {}, this.body(o)), E('h3', {}, _('History')), chart.history('overview') ]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
