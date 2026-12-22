'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

/* Second copy (Phase 3 item 1, advanced mode): a daily rsync copy of every computer's backups to a USB
   drive or to another computer over SSH (a NAS, a Linux PC, a Mac with Remote Login). */
var callStatus = rpc.declare({ object: 'oc-copy', method: 'status' });
var callSet = rpc.declare({ object: 'oc-copy', method: 'set', params: [ 'enabled', 'target', 'usb_id', 'host', 'port', 'user', 'path', 'hour' ] });
var callKey = rpc.declare({ object: 'oc-copy', method: 'key' });
var callTest = rpc.declare({ object: 'oc-copy', method: 'test' });
var callRun = rpc.declare({ object: 'oc-copy', method: 'run' });
var callDisks = rpc.declare({ object: 'oc-disk', method: 'list' });

function when(t) { return t ? new Date(t * 1000).toLocaleString() : _('never'); }
function field(id, label, input, help) {
	return E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': id }, label),
		E('div', { 'class': 'cbi-value-field' }, [ input, help ? E('div', { 'class': 'cbi-value-description' }, help) : '' ]) ]);
}

return view.extend({
	load: function() { return Promise.all([ callStatus(), callDisks() ]); },

	statusBox: function(st) {
		var now = st.now || {}, last = st.last;
		var line = st.running ? [ E('b', {}, _('Copying now: ')), now.text || '' ]
			: last ? [ E('b', {}, last.result == 'ok' ? _('Last copy finished: ') : _('Last copy FAILED: ')), when(last.time), ' (', last.text, ')' ]
			: [ _('No copy made yet.') ];
		return E('p', { 'id': 'oc-copystate', 'class': last && last.result != 'ok' && !st.running ? 'alert-message warning' : null }, line);
	},

	render: function(data) {
		var st = data[0] || {}, usb = ((data[1] && data[1].disks) || []).filter(function(d) { return d.kind == 'usb'; }), self = this;
		var tgt = E('select', { 'id': 'oc-tgt', 'class': 'cbi-input-select', 'change': function() { show(); } }, [
			E('option', { 'value': 'usb', 'selected': st.target != 'ssh' ? '' : null }, _('A USB drive plugged into the box')),
			E('option', { 'value': 'ssh', 'selected': st.target == 'ssh' ? '' : null }, _('Another computer on the network (SSH and rsync)')) ]);
		var drv = E('select', { 'id': 'oc-drv', 'class': 'cbi-input-select' }, usb.length ? usb.map(function(d) {
			return E('option', { 'value': d.id, 'selected': d.id == st.usb_id ? '' : null }, '%s, %d GB'.format(d.name, Math.round((d.bytes || 0) / 1e9)));
		}) : [ E('option', { 'value': '' }, _('No USB drive connected')) ]);
		var host = E('input', { 'id': 'oc-host', 'class': 'cbi-input-text', 'value': st.host || '', 'placeholder': '192.168.1.20' });
		var port = E('input', { 'id': 'oc-port', 'class': 'cbi-input-text', 'inputmode': 'numeric', 'value': st.port || '22' });
		var user = E('input', { 'id': 'oc-user', 'class': 'cbi-input-text', 'value': st.user || '', 'autocomplete': 'off' });
		var path = E('input', { 'id': 'oc-path', 'class': 'cbi-input-text', 'value': st.path || '', 'placeholder': '/volume1/opencapsule-copy' });
		var hour = E('select', { 'id': 'oc-hour', 'class': 'cbi-input-select' }, Array.from({ length: 24 }, function(_x, h) {
			return E('option', { 'value': h, 'selected': String(h) == String(st.hour || 3) ? '' : null }, ('0' + h).slice(-2) + ':05'); }));
		var on = E('input', { 'id': 'oc-on', 'type': 'checkbox', 'checked': st.enabled ? '' : null });
		var keyBox = E('div', {});
		var usbPart = E('div', {}, [ field('oc-drv', _('Drive'), drv, _('The drive is used only while a copy runs. Format it on the Disks page first (exFAT or ext4). The copy goes into the folder OpenCapsule-copy.')) ]);
		var sshPart = E('div', {}, [
			field('oc-host', _('Computer address'), host), field('oc-port', _('SSH port'), port),
			field('oc-user', _('User on that computer'), user), field('oc-path', _('Folder on that computer'), path, _('The folder must exist. The computer needs SSH and rsync (most NAS boxes and Linux computers have both).')),
			keyBox ]);
		function show() { usbPart.hidden = tgt.value != 'usb'; sshPart.hidden = tgt.value != 'ssh'; }
		show();
		var save = function() {
			return callSet(on.checked, tgt.value, drv.value, host.value.trim(), +port.value || 22, user.value.trim(), path.value.trim(), +hour.value).then(function(r) {
				ui.addNotification(null, E('p', r.ok ? _('Second copy settings saved.') : r.message), r.ok ? 'info' : 'danger');
				return r;
			});
		};
		if (st.target == 'ssh' || st.key) callKey().then(function(r) {
			if (r.ok) dom.content(keyBox, [ E('p', {}, _('Add this key of the box to the file ~/.ssh/authorized_keys of that user on the other computer:')),
				E('textarea', { 'class': 'cbi-input-textarea', 'readonly': '', 'rows': 3, 'style': 'width:100%;font-family:monospace' }, r.key) ]);
		});

		poll.add(function() { return callStatus().then(function(s) { var o = document.getElementById('oc-copystate'); if (o) o.replaceWith(self.statusBox(s)); }); }, 10);

		return E('div', {}, [
			E('h2', {}, _('Second copy')),
			E('p', {}, _('A second copy protects the backups if the box or its disk fails. Once a day the box copies every computer\'s backups to the place you choose. Files deleted on the box are deleted in the copy too, so the copy always matches the current backups.')),
			this.statusBox(st),
			E('section', { 'class': 'oc-card' }, [
				E('label', { 'class': 'oc-accept' }, [ on, ' ', _('Make a second copy every day') ]),
				field('oc-hour', _('Time'), hour, _('When the box is usually idle. The disk wakes up for the copy.')),
				field('oc-tgt', _('Copy to'), tgt),
				usbPart, sshPart,
				E('div', { 'class': 'oc-actions' }, [
					E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() { return save().then(function() { location.reload(); }); }) }, _('Save')),
					E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
						return save().then(function(r) { if (r.ok && tgt.value == 'ssh') return callTest().then(function(t) {
							ui.addNotification(null, E('p', t.message), t.ok ? 'info' : 'danger'); }); });
					}) }, _('Save and test the connection')),
					E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
						return callRun().then(function(r) { ui.addNotification(null, E('p', r.ok ? _('Copy started.') : r.message), r.ok ? 'info' : 'danger'); });
					}) }, _('Copy now')) ]) ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
