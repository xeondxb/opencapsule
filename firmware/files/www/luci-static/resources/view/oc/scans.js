'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

/* Scans: scans from the office printer, sorted by date
   (Scans/YYYY/MM Month/DD/). List, preview (PDF and pictures), download, delete with confirmation.
   Setup: the printer's address and the password the printer uses (user "scanner"). Backup users can also
   read the scans from a Mac or PC in the "Scans" share. */
var callStatus = rpc.declare({ object: 'oc-scans', method: 'status' });
var callList = rpc.declare({ object: 'oc-scans', method: 'list' });
var callSetup = rpc.declare({ object: 'oc-scans', method: 'setup', params: [ 'printer', 'password' ] });
var callOff = rpc.declare({ object: 'oc-scans', method: 'off' });
var callSmb2 = rpc.declare({ object: 'oc-scans', method: 'smb2', params: [ 'on' ] });
var callDelete = rpc.declare({ object: 'oc-scans', method: 'delete', params: [ 'path' ] });
var callMail = rpc.declare({ object: 'oc-scans', method: 'mail_status' });
var callMailSet = rpc.declare({ object: 'oc-scans', method: 'mail_set', params: [ 'enabled', 'to', 'from', 'server', 'port', 'user', 'password' ] });
var callMailTest = rpc.declare({ object: 'oc-scans', method: 'mail_test' });
var callUsers = rpc.declare({ object: 'oc-scans', method: 'users', params: [ 'users' ] });
var callPushSet = rpc.declare({ object: 'oc-scans', method: 'push_set', params: [ 'enabled', 'host', 'port', 'user', 'path' ] });
var callPushTest = rpc.declare({ object: 'oc-scans', method: 'push_test' });
var callKey = rpc.declare({ object: 'oc-copy', method: 'key' });
function note(r, okText) { ui.addNotification(null, E('p', r.ok ? (okText || r.message) : r.message), r.ok ? 'info' : 'danger'); return r; }

var BASE = '/mnt/tcdata/Scans/';
function size(b) { return b >= 1048576 ? '%.1f MB'.format(b / 1048576) : '%d KB'.format(Math.max(1, Math.ceil(b / 1024))); }
function mime(p) {
	var e = (p.split('.').pop() || '').toLowerCase();
	return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff' }[e] || 'application/octet-stream';
}
function fetchBlob(path) {
	var body = new URLSearchParams({ sessionid: rpc.getSessionID(), path: BASE + path, filename: path.split('/').pop(), mimetype: mime(path) });
	return fetch(L.env.cgi_base + '/cgi-download', { method: 'POST', body: body }).then(function(r) {
		if (!r.ok) throw new Error(r.status);
		return r.blob();
	});
}

return view.extend({
	load: function() { return Promise.all([ callStatus(), callList(), callMail().catch(function() { return null; }) ]); },

	render: function(data) {
		var st = data[0] || {}, list = (data[1] && data[1].scans) || [], self = this;
		var pr = E('input', { 'id': 'oc-printer', 'class': 'cbi-input-text', 'inputmode': 'decimal', 'value': st.printer || '', 'placeholder': '192.168.1.50' });
		var pw = E('input', { 'id': 'oc-scanpw', 'class': 'cbi-input-password', 'type': 'password', 'autocomplete': 'new-password', 'minlength': 8, 'maxlength': 64 });
		var msg = E('p', { 'class': 'alert-message warning', 'role': 'alert', 'hidden': '' });
		var save = function() {
			msg.hidden = true;
			if (!st.password && pw.value.length < 8) { msg.textContent = _('Set the scanner password (8 characters or more).'); msg.hidden = false; return; }
			return callSetup(pr.value.trim(), pw.value).then(function(r) {
				if (r.ok) { ui.addNotification(null, E('p', _('Scans folder is on.')), 'info'); setTimeout(function() { location.reload(); }, 800); }
				else { msg.textContent = r.message; msg.hidden = false; }
			});
		};

		var setup = E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('Printer')),
			E('p', {}, st.enabled ? _('The Scans folder is on. The printer at %s saves into the folder "ScanDrop" with the user name "scanner"; the box files each scan by date.').format(st.printer)
				: _('Off. Set the printer\'s address and a password for the printer, then enter the same details in the printer\'s "scan to network folder" settings.')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-printer' }, _('Printer address')), E('div', { 'class': 'cbi-value-field' }, [ pr,
				E('div', { 'class': 'cbi-value-description' }, _('Only this address may save scans. Give the printer a fixed address in your router.')) ]) ]),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-scanpw' }, _('Scanner password')), E('div', { 'class': 'cbi-value-field' }, [ pw,
				E('div', { 'class': 'cbi-value-description' }, st.password ? _('Set. Leave empty to keep it.') : _('8 to 64 characters. The printer uses it with the user name "scanner".')) ]) ]),
			E('dl', { 'class': 'oc-facts' }, [ E('dt', {}, _('In the printer')), E('dd', {}, [ _('Server: '), E('code', {}, location.hostname), _(', folder: '), E('code', {}, 'ScanDrop'), _(', user: '), E('code', {}, 'scanner'), st.smb2 ? _(', SMB 2 or 3') : _(', SMB 3') ]) ]),
			/* printers from before about 2020 often fail with SMB 3 ("Connecting to server: failed") */
			E('label', { 'class': 'oc-accept' }, [ E('input', { 'type': 'checkbox', 'checked': st.smb2 ? '' : null, 'change': function(ev) {
				var on = ev.target.checked; ev.target.disabled = true;
				return callSmb2(on).then(function(r) {
					ev.target.disabled = false;
					if (!r.ok) { ev.target.checked = !on; ui.addNotification(null, E('p', r.message), 'danger'); return; }
					ui.addNotification(null, E('p', on ? _('Older printers may now connect with SMB 2.') : _('Only SMB 3 is allowed again.')), 'info'); }); } }),
				' ', _('Allow older printers (SMB 2)') ]),
			E('div', { 'class': 'cbi-value-description' }, _('Tick this if the printer\'s test stops at "Connecting to server". It applies to the whole box: computers may then also use SMB 2. SMB 1 is never allowed.')),
			msg,
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, save) }, st.enabled ? _('Save printer settings') : _('Switch the Scans folder on')),
				st.enabled ? E('button', { 'class': 'btn cbi-button-reset', 'click': ui.createHandlerFn(this, function() {
					return callOff().then(function() { location.reload(); }); }) }, _('Switch off')) : '' ])
		]);

		var viewer = E('div', { 'class': 'oc-scanview', 'hidden': '' });
		var rows = list.map(function(s) {
			var name = s.path.split('/').pop(), folder = s.path.split('/').slice(0, -1).join(' / ');
			return E('tr', {}, [
				E('td', {}, [ E('b', {}, name), E('small', { 'class': 'oc-sub' }, ' ' + folder) ]),
				E('td', {}, new Date(s.time * 1000).toLocaleString()),
				E('td', {}, size(s.size)),
				E('td', { 'class': 'oc-row-actions' }, [
					/^(application\/pdf|image\/(jpeg|png))$/.test(mime(s.path)) ? E('button', { 'class': 'btn', 'click': ui.createHandlerFn(self, function() {
						return fetchBlob(s.path).then(function(b) {
							var u = URL.createObjectURL(b);
							dom.content(viewer, [ E('div', { 'class': 'oc-scanview-bar' }, [ E('b', {}, name),
								E('button', { 'class': 'btn', 'click': function() { viewer.hidden = true; URL.revokeObjectURL(u); dom.content(viewer, ''); } }, _('Close preview')) ]),
								/pdf/.test(b.type) ? E('iframe', { 'src': u, 'title': name }) : E('img', { 'src': u, 'alt': name }) ]);
							viewer.hidden = false; viewer.scrollIntoView({ block: 'nearest' });
						}).catch(function(e) { ui.addNotification(null, E('p', _('The scan could not be opened (%s).').format(e.message)), 'danger'); });
					}) }, _('Preview')) : '',
					E('button', { 'class': 'btn', 'click': ui.createHandlerFn(self, function() {
						return fetchBlob(s.path).then(function(b) {
							var a = E('a', { 'href': URL.createObjectURL(b), 'download': name, 'style': 'display:none' });
							document.body.appendChild(a); a.click(); setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
						});
					}) }, _('Download')),
					E('button', { 'class': 'btn cbi-button-negative', 'click': function() {
						ui.showModal(_('Delete this scan?'), [
							E('p', {}, _('%s will be deleted from the box. This cannot be undone.').format(name)),
							E('div', { 'class': 'right' }, [
								E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Keep it')), ' ',
								E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(self, function() {
									return callDelete(s.path).then(function(r) {
										ui.hideModal();
										if (r.ok) location.reload(); else ui.addNotification(null, E('p', r.message), 'danger');
									});
								}) }, _('Delete scan')) ]) ]);
					} }, _('Delete')) ]) ]);
		});

		var files = E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('Scans')),
			st.waiting ? E('p', {}, _('%d file(s) arriving; they appear here a minute after the printer finishes.').format(st.waiting)) : '',
			!st.disk ? E('p', { 'class': 'oc-empty' }, _('The scans appear when the backup disk is available.'))
				: rows.length ? E('div', { 'class': 'oc-tablewrap' }, E('table', { 'class': 'table oc-scans' }, [
					E('tr', {}, [ E('th', {}, _('Scan')), E('th', {}, _('Arrived')), E('th', {}, _('Size')), E('th', {}, '') ]) ].concat(rows)))
				: E('p', { 'class': 'oc-empty' }, st.enabled ? _('No scans yet. Scan a page on the printer and choose this box as the destination.')
					: _('No scans yet. Switch the Scans folder on above first.')),
			viewer ]);

		var m = data[2] || {}, mi = {};
		[ [ 'to', _('Send to'), 'email', m.to ], [ 'from', _('Send from (the account\'s address)'), 'email', m.from ], [ 'server', _('Mail server'), 'text', m.server || 'smtp.gmail.com' ],
		  [ 'user', _('User name'), 'text', m.user ], [ 'pw', _('Password'), 'password', '' ] ].forEach(function(f) {
			mi[f[0]] = E('input', { 'id': 'oc-m-' + f[0], 'class': 'cbi-input-text', 'type': f[2], 'value': f[3] || '', 'autocomplete': f[0] == 'pw' ? 'new-password' : 'off' }); });
		var port = E('select', { 'id': 'oc-m-port', 'class': 'cbi-input-select' }, [ E('option', { 'value': 587, 'selected': m.port != '465' ? '' : null }, _('587 (STARTTLS)')), E('option', { 'value': 465, 'selected': m.port == '465' ? '' : null }, _('465 (TLS)')) ]);
		var mon = E('input', { 'type': 'checkbox', 'id': 'oc-m-on', 'checked': m.enabled ? '' : null });
		var row = function(k, label, help) { return E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-m-' + k }, label), E('div', { 'class': 'cbi-value-field' }, [ k == 'port' ? port : mi[k], help ? E('div', { 'class': 'cbi-value-description' }, help) : '' ]) ]); };
		var saveMail = function() { return callMailSet(mon.checked, mi.to.value.trim(), mi.from.value.trim(), mi.server.value.trim(), +port.value, mi.user.value.trim(), mi.pw.value).then(function(r) {
			ui.addNotification(null, E('p', r.ok ? _('E-mail settings saved.') : r.message), r.ok ? 'info' : 'danger'); return r; }); };
		var mail = m.to !== undefined ? E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('E-mail new scans')),
			E('p', {}, _('Off unless you switch it on. Each new scan (up to 25 MB) is e-mailed to one address. For Gmail or Outlook.com use an app password, not your normal password. The password stays on the box and is never shown again.')),
			E('label', { 'class': 'oc-accept' }, [ mon, ' ', _('E-mail each new scan') ]),
			row('to', _('Send to')), row('from', _('Send from (the account\'s address)')), row('server', _('Mail server'), _('Gmail: smtp.gmail.com, Outlook.com: smtp-mail.outlook.com')), row('port', _('Port')),
			row('user', _('User name')), row('pw', _('Password'), m.password ? _('Set. Leave empty to keep it.') : _('An app password from your mail provider.')),
			/* a failed e-mail was only in the log; the newest line is shown here when it is an error */
			(function() { var last = (m.log || '').split('|').filter(String).pop() || '';
				return /FAILED|will retry/.test(last) ? E('p', { 'class': 'alert-message warning' }, _('Last e-mail failed: %s').format(last)) : ''; })(),
			m.log ? E('pre', { 'class': 'oc-log' }, m.log.split('|').filter(String).reverse().join('\n')) : '',
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, saveMail) }, _('Save e-mail settings')),
				E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() { return saveMail().then(function(r) { if (r.ok) return callMailTest().then(function(t) {
					ui.addNotification(null, E('p', t.ok ? _('Test message sent.') : _('Test failed: %s').format(t.message)), t.ok ? 'info' : 'danger'); }); }); }) }, _('Save and send a test message')) ]) ]) : '';
		/* the Scans folder from a computer: every backup user can open it, ticked users can change it */
		var allowed = (st.users || '').split(' ').filter(String), names = (st.backup_users || '').split(' ').filter(String), ticks = {};
		var share = st.enabled ? E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('Open scans from your computers')),
			E('p', {}, [ _('The Scans folder is also a network folder. On a Mac: Finder, Go, Connect to Server, '), E('code', {}, 'smb://' + location.hostname + '/Scans'),
				_('. On Windows: File Explorer, Map network drive, '), E('code', {}, '\\\\' + location.hostname + '\\Scans'), _('. Sign in with a backup user or a Scans only user (Backups page), not with "scanner": that user only works from the printer. If Windows keeps refusing, open ') , E('code', {}, '\\\\OpenCapsule\\Scans'), _(' instead. Every one of them can open the scans; the users ticked here can also move, rename and delete them.') ]),
			names.length ? E('div', {}, names.map(function(n) {
				ticks[n] = E('input', { 'type': 'checkbox', 'checked': allowed.indexOf(n) >= 0 ? '' : null });
				return E('label', { 'class': 'oc-accept' }, [ ticks[n], ' ', _('%s may change scans').format(n) ]); }))
				: E('p', { 'class': 'oc-empty' }, _('No users yet: add a backup user or a Scans only user on the Backups page.')),
			names.length ? E('div', { 'class': 'oc-actions' }, E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
				return callUsers(names.filter(function(n) { return ticks[n].checked; }).join(' ')).then(function(r) { note(r, _('Saved.')); });
			}) }, _('Save who may change scans'))) : '' ]) : '';

		/* copy new scans to a computer or NAS (optional, off by default) */
		var ps = st.push || {}, pin = {};
		[ [ 'host', _('Computer or NAS address'), ps.host, '192.168.1.20' ], [ 'port', _('SSH port'), ps.port || '22', '22' ], [ 'user', _('User on that computer'), ps.user, '' ],
		  [ 'path', _('Folder on that computer'), ps.path, '/home/me/Scans' ] ].forEach(function(f) {
			pin[f[0]] = E('input', { 'id': 'oc-p-' + f[0], 'class': 'cbi-input-text', 'type': 'text', 'value': f[2] || '', 'placeholder': f[3] }); });
		var pon = E('input', { 'type': 'checkbox', 'checked': ps.enabled ? '' : null });
		var prow = function(k, label) { return E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-p-' + k }, label), E('div', { 'class': 'cbi-value-field' }, pin[k]) ]); };
		var keyBox = E('div');
		var savePush = function() { return callPushSet(pon.checked, pin.host.value.trim(), +pin.port.value || 22, pin.user.value.trim(), pin.path.value.trim()).then(function(r) { return note(r, _('Saved.')); }); };
		var push = st.enabled ? E('section', { 'class': 'oc-card' }, [
			E('h3', {}, _('Copy new scans to a computer or NAS')),
			E('p', {}, _('Off unless you switch it on. Each new scan is also copied over SSH into a folder on another computer or NAS, in the same year / month / day folders. If that computer is off, the box tries again later (for up to 7 days).')),
			E('label', { 'class': 'oc-accept' }, [ pon, ' ', _('Copy each new scan') ]),
			prow('host', _('Computer or NAS address')), prow('port', _('SSH port')), prow('user', _('User on that computer')), prow('path', _('Folder on that computer')),
			keyBox,
			ps.log ? E('pre', { 'class': 'oc-log' }, ps.log.split('|').filter(String).reverse().join('\n')) : '',
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, savePush) }, _('Save')),
				E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
					return savePush().then(function(r) { if (r.ok) return callKey().then(function(k) {
						if (k.ok) dom.content(keyBox, [ E('p', {}, _('Add this line to ~/.ssh/authorized_keys of that user on the other computer (the same key as the second copy):')),
							E('pre', { 'class': 'oc-log', 'style': 'white-space:pre-wrap;word-break:break-all;user-select:all' }, k.key) ]);
						return callPushTest().then(function(t) { note(t, _('Connected, folder found.')); }); }); });
				}) }, _('Save and test the connection')) ]) ]) : '';

		return E('div', {}, [ E('h2', {}, _('Printer / Scans')), files, setup, share, push, mail ]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
