'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

/* Sessions (Advanced mode): which computers are connected to the box over file
   sharing right now: user, computer, address, since, data received. Read-only, except that the
   admin can end one connection (with a confirmation). Nothing from inside a backup is shown. */
var callLive = rpc.declare({ object: 'a1470', method: 'live' });
var callClose = rpc.declare({ object: 'a1470', method: 'session_close', params: [ 'pid' ] });

function bytes(b) { return b == null ? '–' : '%1024.1mB'.format(b); }
function speed(b) { return b == null ? '–' : _('%s/s').format('%1024.1mB'.format(b)); }
function since(t, now) {
	if (!t) return '–';
	var s = Math.max(0, now - t), rel;
	if (s < 90) rel = _('just now');
	else if (s < 5400) rel = _('%d min').format(Math.round(s / 60));
	else if (s < 172800) rel = _('%d h').format(Math.round(s / 3600));
	else rel = _('%d days').format(Math.floor(s / 86400));
	return '%s (%s)'.format(new Date(t * 1000).toLocaleTimeString(), rel);
}

function disconnect(s) {
	var who = s.user || _('a computer');
	var btn = E('button', { 'class': 'btn cbi-button-negative' }, _('Disconnect'));
	btn.addEventListener('click', function() {
		btn.disabled = true; btn.textContent = _('Disconnecting…');
		callClose(s.pid).then(function(r) {
			ui.hideModal();
			ui.addNotification(null, E('p', (r && r.message) || _('The change failed')), r && r.ok ? 'info' : 'danger');
		}).catch(function(e) {
			ui.hideModal();
			ui.addNotification(null, E('p', _('The box did not answer, nothing was changed: %s').format(e.message || e)), 'danger');
		});
	});
	ui.showModal(_('Disconnect %s').format(who), [
		E('p', {}, _('This ends the connection of %s (%s). A backup that is running now stops; the computer continues it at its next backup and may connect again by itself within minutes.').format(who, s.address || _('unknown address'))),
		E('p', {}, _('To keep a computer out, disable its user on the Backups page instead.')),
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', btn ])
	]);
}

return view.extend({
	load: function() { return callLive().catch(function() { return null; }); },

	body: function(l) {
		if (!l) return E('p', { 'class': 'oc-empty' }, _('The box did not answer. The list tries again in 10 seconds.'));
		var rows = (l.sessions || []).map(function(s) {
			var pc = s.bundle || s.pc || s.machine || '–';
			var os = s.os == 'windows' ? 'Windows' : s.os == 'mac' ? 'Mac' : '';
			var what = s.bundle ? _('Mac backup open') : s.pc ? _('Windows backup') : (s.shares || []).join(', ') || '–';
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, s.user || '–'),
				E('td', { 'class': 'td' }, [ pc, os ? ' ' : '', os ? E('span', { 'class': 'oc-os' }, os) : '' ]),
				E('td', { 'class': 'td' }, s.address || '–'),
				E('td', { 'class': 'td' }, what),
				E('td', { 'class': 'td' }, since(s.since, l.time)),
				E('td', { 'class': 'td' }, l.measured ? bytes(s.rx) : '–'),
				E('td', { 'class': 'td' }, l.measured ? speed(s.speed) : '–'),
				E('td', { 'class': 'td oc-row-actions' }, E('button', { 'class': 'btn cbi-button-negative', 'click': function() { disconnect(s); } }, _('Disconnect…')))
			]);
		});
		var head = [ _('User'), _('Computer'), _('Address'), _('Open'), _('Connected since'), _('Data received'), _('Speed'), '' ];
		var t = E('table', { 'class': 'table' }, [ E('tr', { 'class': 'tr table-titles' }, head.map(function(h) { return E('th', { 'class': 'th' }, h); })) ]);
		if (!rows.length) t.appendChild(E('tr', { 'class': 'tr placeholder' }, [ E('td', { 'class': 'td', 'colspan': head.length }, E('em', {}, _('No computer is connected right now.'))) ]));
		rows.forEach(function(r) { t.appendChild(r); });
		return E('div', {}, [
			E('div', { 'class': 'oc-tablewrap' }, t),
			l.measured ? '' : E('p', { 'class': 'cbi-value-description' }, _('Data received and speed are not measured on this box (connection byte counters are off).')),
			E('p', { 'class': 'cbi-value-description' }, _('Updated %s. The list refreshes every 10 seconds.').format(new Date(l.time * 1000).toLocaleTimeString()))
		]);
	},

	render: function(l) {
		var self = this, box = E('div', {}, this.body(l));
		poll.add(function() {
			return callLive().then(function(n) { dom.content(box, self.body(n)); }).catch(function() {});
		}, 10);
		return E('div', {}, [
			E('h2', {}, _('Sessions')),
			E('div', { 'class': 'cbi-section' }, [
				E('p', { 'class': 'cbi-section-descr' }, _('Computers connected to the box over file sharing right now: Macs, Windows PCs and the printer. One line per connection.')),
				box ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
