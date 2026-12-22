'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

/* Logs (Phase 2). Key events live on the flash and survive anything; today's log is in memory;
   older logs are copied to the disk's system area while the disk is awake (it is never woken for
   that). Every log can be downloaded as a text file. */
var callEvents = rpc.declare({ object: 'oc-log', method: 'events' });
var callToday = rpc.declare({ object: 'oc-log', method: 'today', params: [ 'lines' ] });
var callFiles = rpc.declare({ object: 'oc-log', method: 'files' });
var callPrepare = rpc.declare({ object: 'oc-log', method: 'prepare', params: [ 'what' ] });

function size(b) { return b >= 1048576 ? '%.1f MB'.format(b / 1048576) : '%d KB'.format(Math.ceil(b / 1024)); }

function download(path, name) {
	var form = E('form', { 'method': 'post', 'action': L.env.cgi_base + '/cgi-download', 'enctype': 'application/x-www-form-urlencoded', 'style': 'display:none' }, [
		E('input', { 'type': 'hidden', 'name': 'sessionid', 'value': rpc.getSessionID() }),
		E('input', { 'type': 'hidden', 'name': 'path', 'value': path }),
		E('input', { 'type': 'hidden', 'name': 'filename', 'value': name }),
		E('input', { 'type': 'hidden', 'name': 'mimetype', 'value': 'text/plain' }) ]);
	document.body.appendChild(form);
	form.submit();
	form.remove();
}
function stamp() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

return view.extend({
	load: function() { return Promise.all([ callEvents(), callToday(1000), callFiles() ]); },

	render: function(data) {
		var ev = data[0].events || [], today = data[1].text || '', files = data[2];
		var pre = E('pre', { 'class': 'oc-log', 'tabindex': '0', 'aria-label': _('Today\'s log') });
		var filt = E('input', { 'type': 'search', 'class': 'cbi-input-text', 'id': 'oc-filter', 'placeholder': _('for example samba or disk') });
		var show = function() {
			var f = filt.value.trim().toLowerCase(), lines = today.split('\n');
			if (f) lines = lines.filter(function(l) { return l.toLowerCase().indexOf(f) >= 0; });
			pre.textContent = lines.reverse().join('\n') || _('No matching lines.');
		};
		filt.addEventListener('input', show);
		show();

		var fileList = !files.mounted ? E('p', { 'class': 'oc-empty' }, _('The disk has no system area (or is not mounted), so logs are kept in memory only. Set the disk up on the Disks page to keep them.')) :
			(!files.files.length ? E('p', { 'class': 'oc-empty' }, _('Nothing saved yet. The log is copied to the disk every 10 minutes while the disk is awake.')) :
				E('ul', { 'class': 'oc-drives' }, files.files.map(function(f) {
					return E('li', {}, [ E('span', { 'class': 'oc-badge', 'data-kind': 'off' }, 'log'),
						E('div', {}, [ E('strong', {}, f.name), E('div', { 'class': 'oc-empty' }, _('%s, last written %s').format(size(f.size), new Date(f.mtime * 1000).toLocaleString())) ]),
						E('button', { 'class': 'btn', 'click': function() { download('/mnt/ocsys/logs/' + f.name, 'opencapsule-' + f.name + '.txt'); } }, _('Download')) ]);
				})));

		return E('div', {}, [
			E('h2', {}, _('Logs')),
			E('h3', {}, _('Key events')),
			E('p', { 'class': 'oc-empty' }, _('Starts, shutdowns, disk setup and disk problems. Kept on the box itself, newest first.')),
			ev.length ? E('ol', { 'class': 'oc-events' }, ev.slice(0, 100).map(function(l) {
				var m = l.match(/^(\S+ \S+|\(clock not set\)) (.*)$/);
				return E('li', {}, m ? [ E('time', {}, m[1]), ' ', m[2] ] : l);
			})) : E('p', { 'class': 'oc-empty' }, _('No events yet.')),
			E('div', { 'class': 'oc-actions' }, ev.length ? E('button', { 'class': 'btn', 'click': function() { download('/etc/oc/events.log', 'opencapsule-events-' + stamp() + '.txt'); } }, _('Download key events')) : ''),

			E('h3', {}, _('Today')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-filter' }, _('Show only lines with')), E('div', { 'class': 'cbi-value-field' }, filt) ]),
			pre,
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn', 'click': function() { callPrepare('today').then(function(r) { if (r.ok) download(r.path, 'opencapsule-log-' + stamp() + '.txt'); }); } }, _('Download today\'s log')),
				files.mounted ? E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, function() {
					return callPrepare('save').then(function() { location.reload(); }); }) }, _('Save to the disk now')) : '' ]),

			E('h3', {}, _('Saved on the disk')),
			fileList
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
