'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

/* OpenCapsule "Backups" page (OpenCapsule): backups, disk, health, users, passwords. */

var callStatus = rpc.declare({ object: 'a1470', method: 'status' });
var callScan = rpc.declare({ object: 'a1470', method: 'scan' });
var callUserAdd = rpc.declare({ object: 'a1470', method: 'user_add', params: [ 'name', 'password' ] });
var callUserPasswd = rpc.declare({ object: 'a1470', method: 'user_passwd', params: [ 'name', 'password' ] });
var callUserDel = rpc.declare({ object: 'a1470', method: 'user_del', params: [ 'name', 'delete_data' ] });
var callSetUserLimit = rpc.declare({ object: 'a1470', method: 'set_user_limit', params: [ 'name', 'gb' ] });
var callUserUsage = rpc.declare({ object: 'a1470', method: 'user_usage' });
var callSetLimit = rpc.declare({ object: 'a1470', method: 'set_limit', params: [ 'gb' ] });
var callSshPolicy = rpc.declare({ object: 'a1470', method: 'ssh_policy', params: [ 'keys_only' ] });
var callSshRefresh = rpc.declare({ object: 'a1470', method: 'ssh_refresh' });
var callSetSigning = rpc.declare({ object: 'a1470', method: 'set_signing', params: [ 'mode' ] });
var callSetPassword = rpc.declare({ object: 'luci', method: 'setPassword', params: [ 'username', 'password' ], expect: { result: false } });

var SERVICES = {
	'samba4': _('File sharing (Samba)'),
	'avahi-daemon': _('Bonjour (Mac discovery)'),
	'wsdd2': _('Windows discovery'),
	'a1470-fand': _('Fan and health monitor'),
	'dropbear': _('SSH'),
	'uhttpd': _('Web admin'),
	'cron': _('Scheduled tasks'),
	'oc-diskidle': _('Disk sleep'),
	'internet-time': _('Internet time')
};

function kb(v) {
	return (v == null) ? '–' : '%1024.2mB'.format(v * 1024);
}

function when(t) {
	if (!t) return _('never');
	var d = new Date(t * 1000), age = Math.floor(Date.now() / 1000) - t, rel;
	if (age < 0) rel = '';
	else if (age < 3600) rel = _('%d min ago').format(Math.floor(age / 60));
	else if (age < 86400) rel = _('%d h ago').format(Math.floor(age / 3600));
	else rel = _('%d days ago').format(Math.floor(age / 86400));
	return '%s (%s)'.format(d.toLocaleString(), rel);
}

function badge(ok, yes, no, warn) {
	return E('span', { 'class': 'oc-badge', 'data-kind': ok ? 'ok' : (warn ? 'warn' : 'bad') }, ok ? yes : no);
}

/* disk health for people (Phase 2): good / watch / replace soon, the reasons, and what to do */
function healthCell(sm) {
	var lvl = sm.health || (sm.passed ? 'good' : 'replace');
	var b = E('span', { 'class': 'oc-badge', 'data-kind': lvl == 'good' ? 'ok' : (lvl == 'watch' ? 'warn' : 'bad') },
		lvl == 'good' ? _('Good') : (lvl == 'watch' ? _('Watch') : _('Replace soon')));
	var out = [ b ];
	if ((sm.reasons || []).length) out.push(E('ul', {}, sm.reasons.map(function(r) { return E('li', {}, r); })));
	if (lvl == 'watch') out.push(E('p', {}, _('Nothing to do now. The box keeps checking; if this gets worse it says "Replace soon".')));
	if (lvl == 'replace') out.push(E('ol', { 'class': 'oc-rescue' }, [
		E('li', {}, _('Keep the box running; do not restart it again and again.')),
		E('li', {}, _('If a computer still has its files, it holds the newest copy: nothing is lost yet.')),
		E('li', {}, _('Buy a new 3.5-inch SATA disk (CMR, for example WD Red Plus) at least as large as this one.')),
		E('li', {}, _('Shut down (Restart and shut down), unplug, swap the disk, start again.')),
		E('li', {}, _('Set the new disk up on the Disks page; each computer then makes a new full backup.')) ]));
	return E('div', {}, out);
}

/* snapshot timeline per computer (Phase 2): backups kept per day over the last 30 days */
function timelines(list, now) {
	var withDates = list.filter(function(b) { return (b.dates || []).length; });
	if (!withDates.length) return '';
	now = now || Date.now() / 1000;
	var day0 = Math.floor(now / 86400) - 29;
	return E('div', { 'class': 'oc-timelines' }, withDates.map(function(b) {
		var n = []; for (var i = 0; i < 30; i++) n.push(0);
		b.dates.forEach(function(t) { var k = Math.floor(t / 86400) - day0; if (k >= 0 && k < 30) n[k]++; });
		var top = Math.max.apply(null, n.concat([ 1 ]));
		return E('div', { 'class': 'oc-tl' }, [
			E('p', {}, [ E('strong', {}, b.computer), ' ', _('%d backups kept, from %s to %s').format(b.dates.length,
				new Date(b.dates[0] * 1000).toLocaleDateString(), new Date(b.dates[b.dates.length - 1] * 1000).toLocaleDateString()) ]),
			E('div', { 'class': 'oc-timeline', 'role': 'img', 'aria-label': _('Backups per day over the last 30 days: %s').format(n.join(', ')) },
				n.map(function(c, i) { return E('span', { 'data-n': c, 'style': 'height:' + Math.max(3, Math.round(42 * c / top)) + 'px',
					'title': _('%s: %d backups').format(new Date((day0 + i) * 86400000).toLocaleDateString(), c) }); })),
			E('div', { 'class': 'oc-timeline-k' }, [ E('span', {}, _('30 days ago')), E('span', {}, _('today')) ]) ]);
	}));
}

function section(title, body) {
	return E('div', { 'class': 'cbi-section' }, [ E('h3', {}, title) ].concat(body));
}

function table(head, rows, empty) {
	var t = E('table', { 'class': 'table' }, [
		E('tr', { 'class': 'tr table-titles' }, head.map(function(h) { return E('th', { 'class': 'th' }, h); }))
	]);
	if (!rows.length)
		t.appendChild(E('tr', { 'class': 'tr placeholder' }, [ E('td', { 'class': 'td', 'colspan': head.length }, E('em', {}, empty)) ]));
	rows.forEach(function(r) {
		t.appendChild(E('tr', { 'class': 'tr' }, r.map(function(c) { return E('td', { 'class': 'td' }, c); })));
	});
	// wide tables (several backups, long names) scroll inside their card on a phone, not the page
	return E('div', { 'class': 'oc-tablewrap' }, t);
}

function notify(res, okText) {
	if (res && res.ok)
		ui.addNotification(null, E('p', okText || res.message || _('Done')), 'info');
	else
		ui.addNotification(null, E('p', (res && res.message) || _('The change failed')), 'danger');
}

function pwFields(prefix) {
	var a = E('input', { 'type': 'password', 'class': 'cbi-input-password', 'autocomplete': 'new-password', 'placeholder': _('New password'), 'id': prefix + '-a' });
	var b = E('input', { 'type': 'password', 'class': 'cbi-input-password', 'autocomplete': 'new-password', 'placeholder': _('Repeat password'), 'id': prefix + '-b' });
	return { a: a, b: b, value: function() {
		if (a.value.length < 8) { ui.addNotification(null, E('p', _('The password needs at least 8 characters.')), 'danger'); return null; }
		if (a.value !== b.value) { ui.addNotification(null, E('p', _('The two passwords are not the same.')), 'danger'); return null; }
		return a.value;
	}, clear: function() { a.value = ''; b.value = ''; } };
}

/* Edit a backup user: new password (optional) and space limit (as for all users, or an own limit). */
function editUser(u, ownGb, allGb) {
	var pw = pwFields('edit-' + u);
	var asAll = E('input', { 'type': 'radio', 'name': 'oc-lim', 'id': 'oc-lim-all' });
	var asOwn = E('input', { 'type': 'radio', 'name': 'oc-lim', 'id': 'oc-lim-own' });
	var gb = E('input', { 'type': 'number', 'min': 0, 'class': 'cbi-input-text', 'style': 'width:8em', 'id': 'oc-lim-gb', 'value': ownGb != null ? ownGb : (allGb || 500) });
	(ownGb != null ? asOwn : asAll).checked = true;
	function upd() { gb.disabled = !asOwn.checked; }
	asAll.addEventListener('change', upd); asOwn.addEventListener('change', upd); gb.addEventListener('focus', function() { asOwn.checked = true; upd(); });
	var save = E('button', { 'class': 'btn cbi-button-apply' }, _('Save changes'));
	save.addEventListener('click', function() {
		var newPw = null;
		if (pw.a.value || pw.b.value) { newPw = pw.value(); if (newPw == null) return; }
		var g = asOwn.checked ? parseInt(gb.value, 10) : -1;
		if (asOwn.checked && (isNaN(g) || g < 0)) { ui.addNotification(null, E('p', _('Enter the limit in whole GB (0 = no limit).')), 'danger'); return; }
		save.disabled = true; save.textContent = _('Saving…');
		var steps = [ callSetUserLimit(u, g) ];
		if (newPw != null) steps.push(callUserPasswd(u, newPw));
		Promise.all(steps).then(function(rs) {
			ui.hideModal();
			var bad = rs.filter(function(r) { return !r || !r.ok; });
			if (bad.length) notify(bad[0]);
			else ui.addNotification(null, E('p', newPw != null ? _('Saved for %s: space limit and new password.').format(u) : _('Saved for %s.').format(u)), 'info');
			window.setTimeout(function() { location.reload(); }, 1200);
		}).catch(function(e) {
			ui.hideModal();
			ui.addNotification(null, E('p', _('The box did not answer, nothing was changed: %s').format(e.message || e)), 'danger');
		});
	});
	ui.showModal(_('Edit backup user %s').format(u), [
		E('h4', {}, _('Space limit')),
		E('p', {}, [ asAll, ' ', E('label', { 'for': 'oc-lim-all' }, allGb > 0 ? _('Same as for all users (%d GB)').format(allGb) : _('Same as for all users (no limit)')) ]),
		E('p', {}, [ asOwn, ' ', E('label', { 'for': 'oc-lim-own' }, _('Own limit for this user:')), ' ', gb, ' ', _('GB (0 = no limit)') ]),
		E('h4', {}, _('Password')),
		E('p', { 'class': 'cbi-value-description' }, _('Leave empty to keep the current password. After a change, sign in again on the computers that use this user.')),
		E('p', {}, [ pw.a, ' ', pw.b ]),
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', save ])
	]);
	upd();
}

/* Delete a backup user. Default: keep the backups (adding a user with the same name later gives them back).
   Deleting the backups too cannot be undone, so the button only works after the user name is typed. */
function deleteUser(u) {
	var keep = E('input', { 'type': 'radio', 'name': 'oc-del', 'id': 'oc-del-keep', 'checked': '' });
	var drop = E('input', { 'type': 'radio', 'name': 'oc-del', 'id': 'oc-del-drop' });
	var btn = E('button', { 'class': 'btn cbi-button-negative' }, _('Delete user'));
	var inp = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'id': 'oc-del-name', 'autocomplete': 'off', 'spellcheck': 'false' });
	var conf = E('div', { 'class': 'oc-confirm', 'style': 'display:none' }, [
		E('label', { 'for': 'oc-del-name' }, [ _('To confirm, type the user name: '), E('strong', {}, u) ]), inp ]);
	function update() {
		conf.style.display = drop.checked ? '' : 'none';
		btn.disabled = drop.checked && inp.value.trim() !== u;
		btn.textContent = drop.checked ? _('Delete user and backups') : _('Delete user');
	}
	keep.addEventListener('change', update); drop.addEventListener('change', update); inp.addEventListener('input', update);
	inp.addEventListener('keydown', function(ev) { if (ev.key == 'Enter') { ev.preventDefault(); if (!btn.disabled) btn.click(); } });
	btn.addEventListener('click', function() {
		if (btn.disabled) return;
		btn.disabled = true; btn.textContent = _('Deleting…');
		callUserDel(u, drop.checked).then(function(r) {
			ui.hideModal();
			notify(r);
			if (r && r.ok) window.setTimeout(function() { location.reload(); }, 1200);
		}).catch(function(e) {
			ui.hideModal();
			ui.addNotification(null, E('p', _('The box did not answer, nothing was changed: %s').format(e.message || e)), 'danger');
		});
	});
	ui.showModal(_('Delete backup user %s').format(u), [
		E('p', {}, _('%s can no longer sign in. A Mac or PC that uses this user stops backing up to the box.').format(u)),
		E('div', { 'class': 'oc-choice' }, [
			E('p', {}, [ keep, ' ', E('label', { 'for': 'oc-del-keep' }, [ E('strong', {}, _('Keep the backups')), ' ',
				_('(recommended). They stay on the disk; add a user with the same name later to use them again.') ]) ]),
			E('p', {}, [ drop, ' ', E('label', { 'for': 'oc-del-drop' }, [ E('strong', {}, _('Also delete the backups')), ' ',
				_('to free the space. This cannot be undone.') ]) ]) ]),
		conf,
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', btn ])
	]);
	update();
}

return view.extend({
	load: function() {
		return callStatus();
	},

	renderStatus: function(st) {
		var h = st.health || {}, sm = st.smart || {}, d = st.disk || {}, rep = st.report || {};
		var fault = h.fault ? h.fault : null;

		var summary = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('OpenCapsule')),
			E('p', {}, [ fault ? badge(false, '', _('Attention: %s').format(fault))
			                   : badge(st.admin_password_set, _('All good'), _('Admin password missing'), true) ]),
			st.admin_password_set ? '' : E('p', { 'class': 'alert-message warning' }, _('No admin password is set. Set one below now.')),
			st.last_shutdown ? E('p', { 'class': 'alert-message warning' }, _('The last safe shutdown happened because: %s (%s)').format(st.last_shutdown.shutdown, when(st.last_shutdown.time))) : ''
		]);

		/* one card per computer (roadmap Phase 3 item 11): own neutral icons, never a maker's logo; "Mac",
		   "Windows" and the model name the computer reports only describe the user's own computer */
		var cards = (rep.backups || []).map(function(b) {
			var state = b.state === 'complete' ? badge(true, _('Healthy'), '') :
				badge(false, '', b.state === 'failed verification' ? _('Failed verification') :
					b.state === 'no finished backup yet' ? _('No finished backup yet') : _('Empty'));
			var mac = b.os !== 'windows', laptop = /Book/.test(b.model_name || '');
			var ns = 'http://www.w3.org/2000/svg', ic = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
			ic.setAttribute('class', 'oc-icon'); ic.setAttribute('aria-hidden', 'true'); use.setAttribute('href', '#oc-i-' + (laptop ? 'laptop' : 'desktop')); ic.appendChild(use);
			var addr = b.ip ? (b.connected ? _('%s, connected now').format(b.ip) : _('%s, last seen %s').format(b.ip, when(b.ip_time))) : _('not seen since the box started');
			return E('article', { 'class': 'oc-pc', 'data-os': mac ? 'mac' : 'windows' }, [
				E('div', { 'class': 'oc-pc-head' }, [ E('span', { 'class': 'oc-pc-icon' }, ic), E('div', {}, [
					E('h4', {}, b.computer),
					E('p', {}, [ E('span', { 'class': 'oc-os' }, mac ? 'Mac' : 'Windows'), ' ', b.model_name || (mac ? '' : _('PC')) ]) ]), state ]),
				E('dl', { 'class': 'oc-facts' }, [
					E('dt', {}, _('Backup')), E('dd', {}, mac ? _('Mac backup (Time Machine)') : (b.kind == 'Windows File History' ? _('Windows File History') : _('Windows image backup'))),
					E('dt', {}, _('Last backup')), E('dd', {}, when(b.last_backup || b.changed)),
					E('dt', {}, _('Size')), E('dd', {}, kb(b.size_kb)),
					E('dt', {}, _('Backup user')), E('dd', {}, b.user),
					E('dt', {}, _('Address')), E('dd', {}, addr) ]) ]);
		});
		var bSec = section(_('Backups'), [
			cards.length ? E('div', { 'class': 'oc-pcs' }, cards)
				: E('p', { 'class': 'oc-empty' }, d.mounted ? _('No backups yet. Add a backup user below, then choose this box in Time Machine settings on your Mac, or as the backup place on a Windows PC.') : _('The backup disk is not mounted.')),
			timelines(rep.backups || [], st.time),
			E('p', { 'class': 'cbi-value-description' }, rep.asleep && rep.scanned && rep.scanned < rep.time - 60 ?
				_('The disk is asleep, so this list is from %s; it is not woken up just to check. "Check now" wakes it.').format(when(rep.scanned)) :
				_('Checked %s. The list refreshes every 15 minutes while the disk is awake.').format(when(rep.scanned || rep.time))),
			E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, function() {
				return callScan().then(function() { ui.addNotification(null, E('p', _('Checking the disk. The list updates in a minute.')), 'info'); });
			}) }, _('Check now'))
		]);

		var used = d.mounted ? Math.round(100 * d.used_kb / Math.max(d.total_kb, 1)) : 0;
		var attrs = sm.attrs || {};
		var diskSec = section(_('Disk'), [ table([ _('Item'), _('Value') ], [
			[ _('Backup disk'), d.mounted ? badge(true, _('Mounted'), '') : badge(false, '', _('Not mounted')) ],
			[ _('Space'), d.mounted ? E('div', {}, [
				E('div', { 'style': 'background:#ddd;height:10px;width:240px;border-radius:3px' }, E('div', { 'style': 'background:' + (used > 90 ? '#c62828' : '#1565c0') + ';height:10px;border-radius:3px;width:' + used + '%' })),
				_('%s used of %s, %s free').format(kb(d.used_kb), kb(d.total_kb), kb(d.free_kb)) ]) : '–' ],
			[ _('Health'), sm.present === false ? _('No disk') : (sm.passed == null ? _('Not checked yet (the disk may be asleep)') : healthCell(sm)) ],
			[ _('Disk model'), sm.model || '–' ],
			[ _('Disk temperature'), (h.disk != null ? h.disk : sm.temperature) != null ? '%d °C'.format(h.disk != null ? h.disk : sm.temperature) : _('– (disk asleep)') ],
			[ _('Hours in use'), sm.power_on_hours != null ? String(sm.power_on_hours) : '–' ],
			[ _('Reallocated / pending sectors'), '%s / %s'.format(attrs.Reallocated_Sector_Ct != null ? attrs.Reallocated_Sector_Ct : '–', attrs.Current_Pending_Sector != null ? attrs.Current_Pending_Sector : '–') ]
		], '') ]);

		var hwSec = section(_('Fan and temperatures'), [ table([ _('Item'), _('Value') ], [
			[ _('Board temperatures'), (h.board || []).length ? h.board.map(function(t) { return t + ' °C'; }).join(', ') : _('no reading') ],
			[ _('Fan'), h.fan_rpm != null ? _('%d rpm (level %d of 255)').format(h.fan_rpm, h.pwm) : '–' ],
			[ _('Processor cores'), String(st.cpus) ],
			[ _('Running for'), '%t'.format(st.uptime) ]
		], '') ]);

		var svcRows = Object.keys(SERVICES).map(function(s) {
			var v = st.services[s];
			// 'off' = switched off on purpose (default or the owner's setting): neutral, not an error
			if (v === 'off') return [ SERVICES[s], E('span', { 'class': 'oc-badge', 'data-kind': 'off' }, _('Off (your choice)')) ];
			return [ SERVICES[s], badge(v === 'running' || v === 'on', v === 'on' ? _('On') : _('Running'), _('Stopped')) ];
		});
		var svcSec = section(_('Services'), [ table([ _('Service'), _('State') ], svcRows, '') ]);

		return [ summary, bSec, diskSec, hwSec, svcSec ];
	},

	renderUsers: function(st) {
		var self = this;
		var used = {};
		var lim = st.user_limits || {};
		var rows = st.users.map(function(u) {
			used[u] = E('span', {}, _('calculating…'));
			var own = (u in lim);
			var limText = own ? (lim[u] > 0 ? _('%d GB (own limit)').format(lim[u]) : _('no limit (own setting)'))
			                  : (st.limit_gb > 0 ? _('%d GB (as for all users)').format(st.limit_gb) : _('no limit'));
			return [ E('strong', {}, u), used[u], limText, E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-edit', 'click': function() { editUser(u, own ? lim[u] : null, st.limit_gb || 0); } }, _('Edit…')), ' ',
				E('button', { 'class': 'btn cbi-button-negative', 'click': function() { deleteUser(u); } }, _('Delete user…')) ]) ];
		});
		/* space per user is counted on the disk (can take a few seconds): filled in when ready */
		if (st.users.length)
			callUserUsage().then(function(r) {
				st.users.forEach(function(u) {
					var k = r && r.used_kb ? r.used_kb[u] : null;
					dom.content(used[u], k == null ? _('–') : kb(k));
					used[u].className = '';
				});
			}).catch(function() { st.users.forEach(function(u) { dom.content(used[u], _('–')); }); });
		var name = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': _('name, e.g. office-mac'), 'autocomplete': 'off' });
		var npw = pwFields('new-user');
		var limit = E('input', { 'type': 'number', 'min': 0, 'class': 'cbi-input-text', 'style': 'width:8em', 'value': st.limit_gb || 0 });

		return section(_('Backup users'), [
			E('p', { 'class': 'cbi-section-descr' }, _('Each Mac or Windows PC signs in with a backup user. Use one user per computer: each user gets a private folder, and one computer cannot reach another computer\'s backups. On a Mac, choose "Backups on OpenCapsule" in Time Machine settings; on Windows, use the OpenCapsule Backup app.')),
			table([ _('User'), _('Space used'), _('Space limit'), '' ], rows, _('No users yet. Add one below.')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Add user')),
				E('div', { 'class': 'cbi-value-field' }, [ name, ' ', npw.a, ' ', npw.b, ' ',
					E('button', { 'class': 'btn cbi-button-add', 'click': ui.createHandlerFn(self, function() {
						var v = npw.value(); if (v == null) return;
						return callUserAdd(name.value.trim(), v).then(function(r) { npw.clear(); notify(r); if (r && r.ok) location.reload(); });
					}) }, _('Add user')) ]) ]),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Space limit for all users (GB)')),
				E('div', { 'class': 'cbi-value-field' }, [ limit, ' ',
					E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(self, function() {
						return callSetLimit(parseInt(limit.value, 10) || 0).then(function(r) { notify(r, _('Size limit saved.')); });
					}) }, _('Save limit')),
					E('div', { 'class': 'cbi-value-description' }, _('Applies to every user without an own limit (set one with Edit). 0 = no limit. A Mac deletes its oldest backups when it reaches its limit; the Windows app has its own limit in its settings.')) ]) ])
		]);
	},

	renderSecurity: function(st) {
		var self = this;
		var pw = pwFields('admin');
		var ssh = st.ssh || {};
		return section(_('Admin and security'), [
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Admin password (user root)')),
				E('div', { 'class': 'cbi-value-field' }, [ pw.a, ' ', pw.b, ' ',
					E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(self, function() {
						var v = pw.value(); if (v == null) return;
						return callSetPassword('root', v).then(function(ok) {
							pw.clear();
							if (!ok) { notify(null, ''); return; }
							return callSshRefresh().then(function() { ui.addNotification(null, E('p', _('Admin password changed. Use it next time you sign in here.')), 'info'); });
						});
					}) }, _('Change')) ]) ]),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('SSH')),
				E('div', { 'class': 'cbi-value-field' }, [
					E('p', {}, _('%d key(s) installed. Password login: %s.').format(ssh.keys || 0, ssh.password_login ? _('allowed') : _('off (keys only)'))),
					E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(self, function() {
						return callSshPolicy(!ssh.keys_only).then(function(r) { notify(r, _('SSH setting saved.')); if (r && r.ok) location.reload(); });
					}) }, ssh.keys_only ? _('Allow SSH password login') : _('Allow SSH with keys only')),
					E('div', { 'class': 'cbi-value-description' }, [ _('Add keys under '), E('a', { 'href': L.url('admin/system/admin/sshkeys') }, _('System → Administration → SSH-Keys')), '.' ]) ]) ]),
			this.renderSigning(st)
		]);
	},

	renderSigning: function(st) {
		var self = this;
		var labels = { off: _('Off (faster)'), auto: _('Auto (signed when the Mac asks)'), on: _('On (safer, slower)') };
		var cur = labels[st.signing] ? st.signing : 'off';
		var sel = E('select', { 'class': 'cbi-input-select' }, [ 'off', 'auto', 'on' ].map(function(m) {
			return E('option', { 'value': m, 'selected': m == cur ? '' : null }, labels[m]); }));
		return E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('SMB signing')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('p', {}, _('Signing: %s').format(labels[cur])),
				E('div', { 'class': 'oc-adv-only' }, [ sel, ' ',
					E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(self, function() {
						return callSetSigning(sel.value).then(function(r) { notify(r, _('Signing saved. It applies when a Mac next connects.')); if (r && r.ok) location.reload(); });
					}) }, _('Save')) ]),
				E('div', { 'class': 'cbi-value-description' }, _('Signing protects backups against tampering on the network. Off is fastest on this box; your network cable or home network should be trusted.')) ]) ]);
	},

	render: function(st) {
		var self = this;
		var statusBox = E('div', {}, this.renderStatus(st));
		poll.add(function() {
			return callStatus().then(function(s) { dom.content(statusBox, self.renderStatus(s)); });
		}, 30);
		return E('div', {}, [
			E('h2', {}, _('Backups')),
			statusBox,
			this.renderUsers(st),
			this.renderSecurity(st)
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
