'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

/* OpenCapsule "Backups" page (OpenCapsule): backups, disk, health, users, passwords. */

var callStatus = rpc.declare({ object: 'a1470', method: 'status' });
var callScan = rpc.declare({ object: 'a1470', method: 'scan' });
var callUserAdd = rpc.declare({ object: 'a1470', method: 'user_add', params: [ 'name', 'password', 'kind', 'mode' ] });
var callUserEdit = rpc.declare({ object: 'a1470', method: 'user_edit', params: [ 'name', 'new_name', 'password', 'note', 'mode', 'unlock', 'gb' ] });
var callUserEnable = rpc.declare({ object: 'a1470', method: 'user_enable', params: [ 'name', 'enabled' ] });
var callLive = rpc.declare({ object: 'a1470', method: 'live' });
var callUserDel = rpc.declare({ object: 'a1470', method: 'user_del', params: [ 'name', 'delete_data' ] });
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

/* disk health for people: good / watch / replace soon, the reasons, and what to do */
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

/* snapshot timeline per computer: backups kept per day over the last 30 days */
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

/* live state of a backup: Windows app status (phase, progress, time left) or a Mac's
   connection (data received, speed; the Mac itself shows the time left) */
var PHASE = { checking: _('Checking the backups'), connecting: _('Connecting'), layout: _('Reading the disk layout'),
	snapshot: _('Preparing a snapshot'), scanning: _('Looking for changes'), sending: _('Saving to the box'), tidying: _('Tidying old backups') };
function speed(b) { return b == null ? null : _('%s/s').format('%1024.1mB'.format(b)); }
function timeLeft(s) {
	if (s == null || s < 0) return null;
	if (s < 120) return _('less than 2 min left');
	if (s < 5400) return _('about %d min left').format(Math.round(s / 60));
	return _('about %d h %d min left').format(Math.floor(s / 3600), Math.round((s % 3600) / 60));
}
function liveBlock(a) {
	var win = a.os == 'windows', parts = [];
	if (win && a.percent != null) parts.push(_('%d %% done').format(Math.floor(a.percent)));
	if (a.bytes != null) parts.push(win && a.bytes_total ? _('%s of %s').format(kb(a.bytes / 1024), kb(a.bytes_total / 1024)) : _('%s received').format(kb(a.bytes / 1024)));
	if (speed(a.speed)) parts.push(speed(a.speed));
	if (win && timeLeft(a.seconds_left)) parts.push(timeLeft(a.seconds_left));
	if (!win) parts.push(_('time left is shown on the Mac'));
	if (a.started) parts.push(_('started %s').format(when(a.started)));
	return E('div', { 'class': 'oc-pc-live', 'aria-live': 'polite' }, [
		E('strong', {}, win && a.phase && PHASE[a.phase] ? PHASE[a.phase] : _('Backing up now')), ': ', parts.join(', '),
		win && a.percent != null ? E('div', { 'class': 'oc-meter', 'role': 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
			'aria-valuenow': Math.floor(a.percent), 'aria-label': _('Backup progress of %s').format(a.computer) },
			E('span', { 'style': 'width:%d%%'.format(Math.max(1, Math.min(100, Math.floor(a.percent)))) })) : '' ]);
}

function failNote(e) {
	ui.hideModal();
	ui.addNotification(null, E('p', _('The box did not answer, nothing was changed: %s').format(e.message || e)), 'danger');
}

/* Edit a user: name, notes, one or several computers (backup users), space limit (backup
   users), password. A new name needs a new password, because the computers sign in again with it. */
function editUser(acc, ownGb, allGb) {
	var u = acc.name, backup = acc.type != 'scans';
	var pw = pwFields('edit-' + u);
	var nameIn = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'id': 'oc-ed-name', 'value': u, 'autocomplete': 'off', 'spellcheck': 'false', 'maxlength': 31 });
	var noteIn = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'id': 'oc-ed-note', 'value': acc.note || '', 'maxlength': 200, 'style': 'width:100%' });
	var several = E('input', { 'type': 'radio', 'name': 'oc-mode', 'id': 'oc-mode-several' });
	var one = E('input', { 'type': 'radio', 'name': 'oc-mode', 'id': 'oc-mode-one' });
	(acc.mode == 'one' ? one : several).checked = true;
	var release = E('input', { 'type': 'checkbox', 'id': 'oc-ed-release' });
	var asAll = E('input', { 'type': 'radio', 'name': 'oc-lim', 'id': 'oc-lim-all' });
	var asOwn = E('input', { 'type': 'radio', 'name': 'oc-lim', 'id': 'oc-lim-own' });
	var gb = E('input', { 'type': 'number', 'min': 0, 'class': 'cbi-input-text', 'style': 'width:8em', 'id': 'oc-lim-gb', 'value': ownGb != null ? ownGb : (allGb || 500) });
	(ownGb != null ? asOwn : asAll).checked = true;
	function upd() { gb.disabled = !asOwn.checked; }
	asAll.addEventListener('change', upd); asOwn.addEventListener('change', upd); gb.addEventListener('focus', function() { asOwn.checked = true; upd(); });
	var lockText = acc.lock ? _('Kept for %s since %s.').format(acc.lock.name ? '%s (%s)'.format(acc.lock.name, acc.lock.ip) : acc.lock.ip, when(acc.lock.time))
		: _('No computer kept yet: the next computer that backs up with this user is kept.');
	var save = E('button', { 'class': 'btn cbi-button-apply' }, _('Save changes'));
	save.addEventListener('click', function() {
		var newName = nameIn.value.trim(), newPw = null;
		if (!/^[a-z][a-z0-9_-]{0,30}$/.test(newName)) { ui.addNotification(null, E('p', _('Name: lower-case letters, digits, - and _ (at most 31), starting with a letter.')), 'danger'); return; }
		if (pw.a.value || pw.b.value) { newPw = pw.value(); if (newPw == null) return; }
		if (newName != u && newPw == null) { ui.addNotification(null, E('p', _('Enter a new password too: after a new name, the computers sign in again with the new name and password.')), 'danger'); return; }
		var mode = one.checked ? 'one' : 'several';
		var g = backup ? (asOwn.checked ? parseInt(gb.value, 10) : -1) : null;
		if (backup && asOwn.checked && (isNaN(g) || g < 0)) { ui.addNotification(null, E('p', _('Enter the limit in whole GB (0 = no limit).')), 'danger'); return; }
		var oldG = ownGb != null ? ownGb : -1;
		save.disabled = true; save.textContent = _('Saving…');
		callUserEdit(u, newName != u ? newName : undefined, newPw != null ? newPw : undefined,
			noteIn.value.trim() != (acc.note || '') ? noteIn.value.trim() : undefined,
			backup && mode != acc.mode ? mode : undefined, backup && acc.lock && release.checked && mode == 'one' ? true : undefined,
			backup && g !== oldG ? g : undefined).then(function(r) {
			ui.hideModal();
			notify(r);
			window.setTimeout(function() { location.reload(); }, 1500);
		}).catch(failNote);
	});
	var body = [
		E('div', { 'class': 'oc-dialog-field' }, [ E('label', { 'for': 'oc-ed-name' }, _('Name')), nameIn,
			E('div', { 'class': 'cbi-value-description' }, _('A new name needs a new password below. Then sign in again on each computer that uses this user.')) ]),
		E('div', { 'class': 'oc-dialog-field' }, [ E('label', { 'for': 'oc-ed-note' }, _('Notes')), noteIn,
			E('div', { 'class': 'cbi-value-description' }, _('Only for you, for example who uses it. At most 200 characters.')) ]) ];
	if (backup) body.push(
		E('h4', {}, _('Computers')),
		E('p', {}, [ several, ' ', E('label', { 'for': 'oc-mode-several' }, [ E('strong', {}, _('Several computers')), ' ',
			_('(Macs and Windows PCs can all use this user; each computer still gets its own backup)') ]) ]),
		E('p', {}, [ one, ' ', E('label', { 'for': 'oc-mode-one' }, [ E('strong', {}, _('One computer')), ' ',
			_('(kept for the first computer that backs up; other computers are refused)') ]) ]),
		acc.mode == 'one' ? E('p', { 'class': 'cbi-value-description' }, lockText) : '',
		acc.mode == 'one' && acc.lock ? E('p', {}, [ release, ' ', E('label', { 'for': 'oc-ed-release' },
			_('Release this computer (for a new computer: the next one that backs up is kept)')) ]) : '',
		E('h4', {}, _('Space limit')),
		E('p', {}, [ asAll, ' ', E('label', { 'for': 'oc-lim-all' }, allGb > 0 ? _('Same as for all users (%d GB)').format(allGb) : _('Same as for all users (no limit)')) ]),
		E('p', {}, [ asOwn, ' ', E('label', { 'for': 'oc-lim-own' }, _('Own limit for this user:')), ' ', gb, ' ', _('GB (0 = no limit)') ]));
	body.push(
		E('h4', {}, _('Password')),
		E('p', { 'class': 'cbi-value-description' }, _('Leave empty to keep the current password. After a change, sign in again on the computers that use this user.')),
		E('p', {}, [ pw.a, ' ', pw.b ]),
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', save ]));
	ui.showModal(backup ? _('Edit backup user %s').format(u) : _('Edit Scans user %s').format(u), body);
	upd();
}

/* Disable or enable a user, with a confirmation. A disabled user cannot sign in; its
   backups stay. A backup that is running finishes; the next sign-in is refused. */
function toggleUser(acc) {
	var u = acc.name, off = !acc.disabled;
	var btn = E('button', { 'class': off ? 'btn cbi-button-negative' : 'btn cbi-button-apply' }, off ? _('Disable user') : _('Enable user'));
	btn.addEventListener('click', function() {
		btn.disabled = true; btn.textContent = off ? _('Disabling…') : _('Enabling…');
		callUserEnable(u, !off).then(function(r) {
			ui.hideModal(); notify(r);
			if (r && r.ok) window.setTimeout(function() { location.reload(); }, 1200);
		}).catch(failNote);
	});
	ui.showModal(off ? _('Disable user %s').format(u) : _('Enable user %s').format(u), [
		E('p', {}, off
			? (acc.type == 'scans' ? _('%s can no longer sign in to open the Scans folder. You can enable the user again at any time.').format(u)
				: _('%s can no longer sign in. Its backups stay on the box. A backup that is running now finishes; the next one is refused until you enable the user again.').format(u))
			: _('Computers can sign in with %s again.').format(u)),
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', btn ])
	]);
}

/* Delete a user. Default: keep the backups (adding a user with the same name later gives them back).
   Deleting the backups too cannot be undone, so the button only works after the user name is typed. */
function deleteUser(acc) {
	var u = acc.name;
	if (acc.type == 'scans') {
		var b1 = E('button', { 'class': 'btn cbi-button-negative' }, _('Delete user'));
		b1.addEventListener('click', function() {
			b1.disabled = true; b1.textContent = _('Deleting…');
			callUserDel(u, false).then(function(r) { ui.hideModal(); notify(r); if (r && r.ok) window.setTimeout(function() { location.reload(); }, 1200); }).catch(failNote);
		});
		ui.showModal(_('Delete Scans user %s').format(u), [
			E('p', {}, _('%s can no longer sign in to open the Scans folder. The scans stay.').format(u)),
			E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', b1 ]) ]);
		return;
	}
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
		}).catch(failNote);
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

	renderStatus: function(st, live) {
		var h = st.health || {}, sm = st.smart || {}, d = st.disk || {}, rep = st.report || {};
		var fault = h.fault ? h.fault : null;

		var summary = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('OpenCapsule')),
			E('p', {}, [ fault ? badge(false, '', _('Attention: %s').format(fault))
			                   : badge(st.admin_password_set, _('All good'), _('Admin password missing'), true) ]),
			st.admin_password_set ? '' : E('p', { 'class': 'alert-message warning' }, _('No admin password is set. Set one below now.')),
			st.last_shutdown ? E('p', { 'class': 'alert-message warning' }, _('The last safe shutdown happened because: %s (%s)').format(st.last_shutdown.shutdown, when(st.last_shutdown.time))) : ''
		]);

		/* one card per computer: own neutral icons, never a maker's logo; "Mac",
		   "Windows" and the model name the computer reports only describe the user's own computer */
		/* live state: a backup running now shows its progress on its card; a
		   computer whose first backup has just started (not yet in the 15-minute report) gets a card at once */
		var act = {}, seen = {}, list = (rep.backups || []).slice();
		((live && live.active) || []).forEach(function(a) { act[a.user + '/' + a.computer] = a; });
		list.forEach(function(b) { seen[b.user + '/' + b.computer] = true; });
		((live && live.active) || []).forEach(function(a) {
			if (seen[a.user + '/' + a.computer]) return;
			seen[a.user + '/' + a.computer] = true;
			list.push({ user: a.user, computer: a.computer, os: a.os, kind: a.os == 'windows' ? 'OpenCapsule Backup for Windows' : 'Mac backup',
				state: 'first backup in progress', snapshots: 0, size_kb: null, ip: a.address, connected: !!a.address, placeholder: true });
		});
		var cards = list.map(function(b) {
			var a = act[b.user + '/' + b.computer], first = !(b.snapshots > 0) && !b.last_backup;
			var state = (a || b.state === 'first backup in progress') && first ? E('span', { 'class': 'oc-badge', 'data-kind': 'off' }, _('First backup in progress')) :
				a ? E('span', { 'class': 'oc-badge', 'data-kind': 'ok' }, _('Backing up now')) :
				b.state === 'complete' ? badge(true, _('Healthy'), '') :
				badge(false, '', b.state === 'failed verification' ? _('Failed verification') :
					b.state === 'no finished backup yet' ? _('No finished backup yet') : _('Empty'));
			var mac = b.os !== 'windows', laptop = /Book/.test(b.model_name || '');
			var ns = 'http://www.w3.org/2000/svg', ic = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
			ic.setAttribute('class', 'oc-icon'); ic.setAttribute('aria-hidden', 'true'); use.setAttribute('href', '#oc-i-' + (laptop ? 'laptop' : 'desktop')); ic.appendChild(use);
			var addr = b.ip ? (b.connected ? _('%s, connected now').format(b.ip) : _('%s, last seen %s').format(b.ip, when(b.ip_time))) : _('not seen since the box started');
			var kind = mac ? _('Mac backup (Time Machine)') : b.kind == 'OpenCapsule Backup for Windows' ? _('OpenCapsule Backup for Windows') :
				b.kind == 'Windows File History' ? _('Windows File History') : _('Windows image backup');
			return E('article', { 'class': 'oc-pc', 'data-os': mac ? 'mac' : 'windows' }, [
				E('div', { 'class': 'oc-pc-head' }, [ E('span', { 'class': 'oc-pc-icon' }, ic), E('div', {}, [
					E('h4', {}, b.computer),
					E('p', {}, [ E('span', { 'class': 'oc-os' }, mac ? 'Mac' : 'Windows'), ' ', b.model_name || (mac ? '' : _('PC')) ]) ]), state ]),
				E('dl', { 'class': 'oc-facts' }, [
					E('dt', {}, _('Backup')), E('dd', {}, kind),
					E('dt', {}, _('Last backup')), E('dd', {}, first ? _('none finished yet') : when(b.last_backup || b.changed)),
					E('dt', {}, _('Size')), E('dd', {}, b.size_kb == null ? _('counted at the next check') : kb(b.size_kb)),
					E('dt', {}, _('Backup user')), E('dd', {}, b.user),
					E('dt', {}, _('Address')), E('dd', {}, addr) ]),
				a ? liveBlock(a) : '' ]);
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

	/* Backup users: type, computers (one or several), the computers that use each user,
	   space, state; Edit, Disable / Enable and Delete, each with a confirmation. */
	renderUsers: function(st) {
		var self = this;
		var used = {};
		var lim = st.user_limits || {};
		var accs = st.accounts || (st.users || []).map(function(n) { return { name: n, type: 'backup', mode: 'several', password: true, computers: [] }; });
		var backupUsers = accs.filter(function(a) { return a.type != 'scans'; }).map(function(a) { return a.name; });
		var rows = accs.map(function(acc) {
			var u = acc.name, backup = acc.type != 'scans', own = (u in lim);
			var limText = !backup ? '–' : own ? (lim[u] > 0 ? _('%d GB (own limit)').format(lim[u]) : _('no limit (own setting)'))
			                  : (st.limit_gb > 0 ? _('%d GB (as for all users)').format(st.limit_gb) : _('no limit'));
			used[u] = E('span', {}, backup ? _('calculating…') : '–');
			var access;
			if (!backup) access = [ E('strong', {}, _('Scans only')), E('span', { 'class': 'oc-user-note' }, _('Opens the Scans folder; no backup space')) ];
			else {
				access = [ E('strong', {}, acc.mode == 'one' ? _('One computer') : _('Several computers')) ];
				if (acc.mode == 'one') access.push(E('span', { 'class': 'oc-user-note' }, acc.lock
					? _('Kept for %s').format(acc.lock.name ? '%s (%s)'.format(acc.lock.name, acc.lock.ip) : acc.lock.ip)
					: _('The first computer that backs up is kept')));
				var pcs = (acc.computers || []).map(function(c) {
					var seen = c.connected ? _('connected now') : c.last_seen ? _('last seen %s').format(when(c.last_seen)) : c.last_backup ? _('last backup %s').format(when(c.last_backup)) : _('not seen yet');
					return E('li', {}, '%s (%s), %s'.format(c.name, c.os == 'windows' ? 'Windows' : 'Mac', seen));
				});
				access.push(pcs.length ? E('ul', { 'class': 'oc-user-pcs' }, pcs) : E('span', { 'class': 'oc-user-note' }, _('No computer has backed up yet')));
				if (acc.refused && acc.mode == 'one') access.push(E('span', { 'class': 'oc-badge', 'data-kind': 'warn' },
					_('Refused another computer (%s) %s').format(acc.refused.ip || '?', when(acc.refused.time))));
			}
			var state = acc.disabled ? E('span', { 'class': 'oc-badge', 'data-kind': 'off' }, _('Disabled'))
				: !acc.password ? E('span', { 'class': 'oc-badge', 'data-kind': 'warn', 'title': _('Set a password with Edit') }, _('No password'))
				: E('span', { 'class': 'oc-badge', 'data-kind': 'ok' }, _('Active'));
			return [ E('div', {}, [ E('strong', {}, u), acc.note ? E('span', { 'class': 'oc-user-note' }, acc.note) : '' ]),
				E('div', {}, access), used[u], limText, state,
				E('div', { 'class': 'oc-row-actions' }, [
					E('button', { 'class': 'btn cbi-button-edit', 'click': function() { editUser(acc, own ? lim[u] : null, st.limit_gb || 0); } }, _('Edit…')),
					E('button', { 'class': 'btn', 'click': function() { toggleUser(acc); } }, acc.disabled ? _('Enable…') : _('Disable…')),
					E('button', { 'class': 'btn cbi-button-negative', 'click': function() { deleteUser(acc); } }, _('Delete…')) ]) ];
		});
		/* space per user is counted on the disk (can take a few seconds): filled in when ready */
		if (backupUsers.length)
			callUserUsage().then(function(r) {
				backupUsers.forEach(function(u) {
					var k = r && r.used_kb ? r.used_kb[u] : null;
					dom.content(used[u], k == null ? _('–') : kb(k));
				});
			}).catch(function() { backupUsers.forEach(function(u) { dom.content(used[u], _('–')); }); });
		var name = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': _('name, e.g. office-mac'), 'autocomplete': 'off', 'aria-label': _('Name') });
		var kind = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Type') }, [
			E('option', { 'value': 'backup' }, _('Backups (Mac or Windows PC)')), E('option', { 'value': 'scans' }, _('Scans only')) ]);
		var mode = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Computers') }, [
			E('option', { 'value': 'several' }, _('Several computers')), E('option', { 'value': 'one' }, _('One computer')) ]);
		kind.addEventListener('change', function() { mode.disabled = kind.value == 'scans'; });
		var npw = pwFields('new-user');
		var limit = E('input', { 'type': 'number', 'min': 0, 'class': 'cbi-input-text', 'style': 'width:8em', 'value': st.limit_gb || 0 });

		return section(_('Backup users'), [
			E('p', { 'class': 'cbi-section-descr' }, _('Each Mac or Windows PC signs in with a backup user. Each user gets a private folder; computers of one user cannot reach another user\'s backups. "One computer" keeps a user for the first computer that backs up with it; "Several computers" lets Macs and PCs share it, each with its own backup. "Scans only" users can open the Scans folder and have no backup space. On a Mac, choose "Backups on OpenCapsule" in Time Machine settings; on Windows, use the OpenCapsule Backup app: it is in the Public folder on this box (open \\\\OpenCapsule\\Public and sign in with the backup user).')),
			table([ _('User'), _('Computers'), _('Space used'), _('Space limit'), _('State'), '' ], rows, _('No users yet. Add one below.')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Add user')),
				E('div', { 'class': 'cbi-value-field' }, [ name, ' ', kind, ' ', mode, ' ', npw.a, ' ', npw.b, ' ',
					E('button', { 'class': 'btn cbi-button-add', 'click': ui.createHandlerFn(self, function() {
						var v = npw.value(); if (v == null) return;
						return callUserAdd(name.value.trim(), v, kind.value, kind.value == 'scans' ? 'several' : mode.value).then(function(r) { npw.clear(); notify(r); if (r && r.ok) location.reload(); });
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
		this.st = st; this.live = null;
		var statusBox = E('div', {}, this.renderStatus(st, null));
		var draw = function() { dom.content(statusBox, self.renderStatus(self.st, self.live)); };
		poll.add(function() {
			return callStatus().then(function(s) { self.st = s; draw(); });
		}, 30);
		/* backups running now: every 10 seconds while the page is open */
		var live = function() {
			return callLive().then(function(l) {
				/* redraw only when something changed, so a focused button keeps its focus */
				var sig = JSON.stringify(l && l.active || []);
				self.live = l;
				if (sig !== self.sig) { self.sig = sig; draw(); }
			}).catch(function() {});
		};
		live();
		poll.add(live, 10);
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
