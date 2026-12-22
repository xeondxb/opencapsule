'use strict';
'require view';
'require rpc';
'require ui';

/* Certificate (Advanced): the web admin's HTTPS certificate. */
var callInfo = rpc.declare({ object: 'oc', method: 'cert_info' });
var callInstall = rpc.declare({ object: 'oc', method: 'cert_install' });
var callReset = rpc.declare({ object: 'oc', method: 'cert_reset' });

function upload(file, path) {
	var fd = new FormData();
	fd.append('sessionid', L.env.sessionid);
	fd.append('filename', path);
	fd.append('filedata', file);
	return fetch(L.env.cgi_base + '/cgi-upload', { method: 'POST', body: fd }).then(function(r) { if (!r.ok) throw new Error(r.statusText); });
}
function waitAndReload(msg) {
	ui.showModal(_('Applying'), [ E('p', { 'class': 'spinning' }, msg) ]);
	window.setTimeout(function() { location.reload(); }, 8000);
}

return view.extend({
	load: function() { return callInfo(); },

	render: function(c) {
		var crt = E('input', { 'type': 'file', 'id': 'oc-crt', 'accept': '.crt,.pem,.cer,.der' });
		var key = E('input', { 'type': 'file', 'id': 'oc-key', 'accept': '.key,.pem,.der' });
		var d = function(t) { return t ? new Date(t * 1000).toLocaleDateString() : '–'; };
		return E('div', {}, [
			E('h2', {}, _('Certificate')),
			E('p', {}, _('The web admin always uses HTTPS. The box made its own certificate the first time it started; it is unique to this box. Browsers warn about it because no public authority can vouch for a box on a home network. Check that the fingerprint below matches what your browser shows, then accept it.')),
			E('dl', { 'class': 'oc-facts' }, [
				E('dt', {}, _('In use')), E('dd', {}, c.custom ? _('Your own certificate') : _('The box\'s own certificate')),
				E('dt', {}, _('Name')), E('dd', {}, c.subject || '–'),
				E('dt', {}, _('Fingerprint (SHA-256)')), E('dd', { 'style': 'font-family:var(--font-mono);font-size:13px;word-break:break-all' }, c.fingerprint || '–'),
				E('dt', {}, _('Valid')), E('dd', {}, c.ok ? _('%s to %s (%d days left)').format(d(c.not_before), d(c.not_after), c.days_left) : '–'),
				E('dt', {}, _('Renewal')), E('dd', {}, c.custom ? _('Yours to renew: upload the new one before it expires.') : _('Automatic, 30 days before it expires (the fingerprint then changes).')),
				c.last ? E('dt', {}, _('Last change')) : '', c.last ? E('dd', {}, c.last.message) : '' ]),
			E('h3', {}, _('Use your own certificate')),
			E('p', {}, _('Upload a certificate and its private key (PEM or DER). If the web server cannot use them, the box keeps the current certificate.')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-crt' }, _('Certificate')), E('div', { 'class': 'cbi-value-field' }, crt) ]),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-key' }, _('Private key')), E('div', { 'class': 'cbi-value-field' }, key) ]),
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
					if (!crt.files[0] || !key.files[0]) { ui.addNotification(null, E('p', _('Choose both files first.')), 'warning'); return; }
					return upload(crt.files[0], '/tmp/oc-upload.crt').then(function() { return upload(key.files[0], '/tmp/oc-upload.key'); })
						.then(function() { return callInstall(); })
						.then(function(r) { if (r.ok) waitAndReload(_('Switching the certificate. The page reloads in a few seconds; your browser may ask you to accept the new certificate.')); else ui.addNotification(null, E('p', r.message), 'danger'); })
						.catch(function(e) { ui.addNotification(null, E('p', _('Upload failed: %s').format(e.message)), 'danger'); });
				}) }, _('Use these files')),
				c.custom ? E('button', { 'class': 'btn cbi-button-reset', 'click': ui.createHandlerFn(this, function() {
					return callReset().then(function() { waitAndReload(_('Going back to the box\'s own certificate.')); });
				}) }, _('Go back to the box\'s own certificate')) : '' ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
