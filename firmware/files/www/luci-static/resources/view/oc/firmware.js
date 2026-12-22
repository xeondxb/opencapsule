'use strict';
'require view';
'require rpc';
'require ui';

/* Firmware (Phase 3 item 5, advanced mode): running version, the way back to the version before the
   last update, and the switch that allows one image not signed by OpenCapsule (own builds). Installing
   a new version: the "Backup / Flash Firmware" page (signed images only, unless allowed here). */
var callFw = rpc.declare({ object: 'oc', method: 'firmware' });
var callBack = rpc.declare({ object: 'oc', method: 'firmware_goback' });
var callUnsigned = rpc.declare({ object: 'oc', method: 'firmware_unsigned', params: [ 'allow' ] });

return view.extend({
	load: function() { return callFw(); },
	render: function(fw) {
		fw = fw || {};
		var tick = E('input', { 'type': 'checkbox', 'id': 'oc-unsigned', 'checked': fw.unsigned_allowed ? '' : null, 'change': function() {
			callUnsigned(tick.checked).then(function() {
				ui.addNotification(null, E('p', tick.checked ? _('An image not signed by OpenCapsule can be installed until the next restart.') : _('Only signed images can be installed.')), 'info');
			});
		} });
		return E('div', {}, [
			E('h2', {}, _('Firmware')),
			E('section', { 'class': 'oc-card' }, [
				E('dl', { 'class': 'oc-facts' }, [
					E('dt', {}, _('Running')), E('dd', {}, 'OpenCapsule ' + (fw.running || '?')),
					E('dt', {}, _('Previous version')), E('dd', {}, fw.previous ? fw.previous + ' (' + new Date(fw.previous_time * 1000).toLocaleDateString() + ')'
						: (fw.disk ? _('none saved yet (saved after the next update)') : _('kept on the backup disk; the disk is not available'))) ]),
				E('p', {}, [ _('Install a new version on the '), E('a', { 'href': L.url('admin/system/flash') }, _('Backup / Flash Firmware')), _(' page. The box accepts only images signed by OpenCapsule.') ]),
				fw.previous ? E('div', { 'class': 'oc-actions' }, E('button', { 'class': 'btn cbi-button-negative', 'click': function() {
					ui.showModal(_('Go back to the previous version?'), [
						E('p', {}, _('The box installs %s again, keeps its settings and restarts. Backups are not touched. This takes about 6 minutes; do not unplug the box.').format(fw.previous)),
						E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
							E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, function() {
								return callBack().then(function(r) {
									ui.hideModal();
									ui.addNotification(null, E('p', r.ok ? _('Going back now. The box restarts in a few minutes.') : r.message), r.ok ? 'info' : 'danger');
								});
							}) }, _('Go back')) ]) ]);
				} }, _('Go back to the previous version…'))) : ''
			]),
			E('section', { 'class': 'oc-card' }, [
				E('h3', {}, _('Images not signed by OpenCapsule')),
				E('p', {}, _('Only for your own builds. An unsigned image has not been checked by OpenCapsule and could damage the box or your data.')),
				E('label', { 'class': 'oc-accept' }, [ tick, ' ', _('I understand the risks: allow one unsigned image until the next restart') ]) ])
		]);
	},
	handleSave: null, handleSaveApply: null, handleReset: null
});
