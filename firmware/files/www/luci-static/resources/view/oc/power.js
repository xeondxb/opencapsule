'use strict';
'require view';
'require rpc';
'require ui';
'require poll';

/* Restart and shut down (Normal mode). The board has no software power-off (say so plainly). */
var callPower = rpc.declare({ object: 'oc', method: 'power', params: [ 'action' ] });
var callOverview = rpc.declare({ object: 'oc', method: 'overview' });

function ask(title, text, label, fn) {
	ui.showModal(title, [ E('p', {}, text), E('div', { 'class': 'right' }, [
		E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
		E('button', { 'class': 'btn cbi-button-negative', 'click': function() { ui.hideModal(); fn(); } }, label) ]) ]);
}

return view.extend({
	load: function() { return callOverview(); },

	render: function(o) {
		var state = E('p', { 'class': 'oc-say', 'id': 'oc-power-state' }, (o.shutdown && o.shutdown.state == 'safe')
			? _('The box is shut down. It is safe to unplug it now.') : '');
		return E('div', {}, [
			E('h2', {}, _('Restart and shut down')),
			state,
			E('h3', {}, _('Restart')),
			E('p', {}, _('Stops everything and starts again. Backups that are running stop and continue at the next scheduled backup. Takes about two minutes.')),
			E('div', { 'class': 'oc-actions' }, [ E('button', { 'class': 'btn cbi-button-action', 'click': function() {
				ask(_('Restart the box?'), _('A running backup stops and resumes later.'), _('Restart'), function() {
					callPower('restart').then(function() { ui.showModal(_('Restarting'), [ E('p', { 'class': 'spinning' }, _('The box is restarting. This page reloads when it is back, in about two minutes.')) ]);
						window.setTimeout(function() { ui.awaitReconnect(); }, 15000); });
				});
			} }, _('Restart')) ]),
			E('h3', {}, _('Shut down')),
			E('p', {}, _('This box cannot switch itself off: there is no power switch it can control. Shutting down stops the backup share, finishes writing to the disk and parks it. When that is done, the light on the front blinks green slowly and this page says so: then it is safe to pull the power plug. Plug it back in to start the box again.')),
			E('p', {}, _('Until you unplug it, the fan and the temperature watch keep running.')),
			E('div', { 'class': 'oc-actions' }, [ E('button', { 'class': 'btn cbi-button-negative', 'click': function() {
				ask(_('Shut the box down?'), _('Backups stop until you unplug the box and plug it back in.'), _('Shut down'), function() {
					callPower('shutdown').then(function() {
						state.textContent = _('Shutting down: stopping the share and parking the disk…');
						poll.add(function() {
							return callOverview().then(function(n) {
								if (n.shutdown && n.shutdown.state == 'safe') state.textContent = _('Done. It is safe to unplug the box now. The front light blinks green slowly.');
								else if (n.shutdown && /^busy/.test(n.shutdown.state)) state.textContent = _('The disk is still in use (%s). Close files that are open from a computer and try again.').format(n.shutdown.state);
							});
						}, 2);
					});
				});
			} }, _('Shut down')) ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
