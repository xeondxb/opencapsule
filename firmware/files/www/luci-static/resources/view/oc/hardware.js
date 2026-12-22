'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require poll';
'require oc-chart as chart';
'require dom';

/* Hardware (Advanced): fan, status light, reset button test, USB. Safety limits are shown
   but fixed. */
var callHw = rpc.declare({ object: 'oc', method: 'hardware' });
var callRestore = rpc.declare({ object: 'oc', method: 'restore', params: [ 'page' ] });
var callHwSet = rpc.declare({ object: 'oc', method: 'hw_set', params: [ 'fan_mode', 'fan_level', 'light' ] });

function when(t) { return t ? new Date(t * 1000).toLocaleString() : _('never'); }

return view.extend({
	load: function() { return Promise.all([ callHw(), uci.load('opencapsule') ]); },

	live: function(hw) {
		var h = hw.health || {}, b = hw.button, u = hw.usb || {};
		var btn = hw.button_down ? _('Held down now') : (b ? _('Last press %s, held %d s: %s').format(when(b.time), b.held,
			b.action == 'none' ? _('test only, nothing changed') : (b.action == 'network' ? _('network reset') : _('back to first setup'))) : _('Not pressed since the box started'));
		return E('dl', { 'class': 'oc-facts', 'id': 'oc-hwlive' }, [
			E('dt', {}, _('Fan')), E('dd', {}, h.fan_rpm != null ? _('%d rpm (duty %d of 255)').format(h.fan_rpm, h.pwm) : '–'),
			E('dt', {}, _('Board temperatures')), E('dd', {}, (h.board || []).map(function(t) { return t + ' °C'; }).join(', ') || '–'),
			E('dt', {}, _('Disk temperature')), E('dd', {}, h.disk != null ? h.disk + ' °C' : _('not read while the disk sleeps')),
			E('dt', {}, _('Reset button')), E('dd', {}, btn),
			E('dt', {}, _('USB')), E('dd', {}, !u.controller ? _('USB controller not found') :
				(u.devices.length ? u.devices.map(function(d) { return '%s (%s:%s, %s Mbit/s)'.format(d.name || _('device'), d.vendor, d.product_id, d.speed); }).join('; ') : _('Nothing plugged in')) +
				(u.disks.length ? _('; drives: ') + u.disks.map(function(d) { return '%s %d MB'.format(d.dev, d.size_mb); }).join(', ') : ''))
		]);
	},

	render: function(data) {
		var hw = data[0], L1 = hw.limits, self = this;
		var mode = uci.get('opencapsule', 'hw', 'fan_mode') || 'auto';
		var level = +(uci.get('opencapsule', 'hw', 'fan_level') || 120);
		var light = uci.get('opencapsule', 'hw', 'light') || 'normal';

		var fanSel = E('select', { 'id': 'oc-fan', 'class': 'cbi-input-select', 'change': function() { lvl.disabled = (fanSel.value != 'fixed'); } }, [
			E('option', { 'value': 'auto', 'selected': mode == 'auto' ? '' : null }, _('Automatic: follows the temperatures (recommended)')),
			E('option', { 'value': 'fixed', 'selected': mode == 'fixed' ? '' : null }, _('At least a fixed speed')) ]);
		var lvl = E('input', { 'id': 'oc-fanlvl', 'type': 'range', 'min': L1.fan_min_pwm, 'max': L1.fan_max_pwm, 'value': level, 'disabled': mode == 'fixed' ? null : '',
			'aria-describedby': 'oc-fanlvl-v', 'input': function() { document.getElementById('oc-fanlvl-v').textContent = _('duty %d of 255').format(lvl.value); } });
		var lightSel = E('select', { 'id': 'oc-light-set', 'class': 'cbi-input-select' }, [
			E('option', { 'value': 'normal', 'selected': light == 'normal' ? '' : null }, _('Green while all is fine')),
			E('option', { 'value': 'off', 'selected': light == 'off' ? '' : null }, _('Dark while all is fine')) ]);

		poll.add(function() { return callHw().then(function(n) { dom.content(document.getElementById('oc-hwlive').parentNode, self.live(n)); }); }, 5);

		return E('div', {}, [
			E('h2', {}, _('Hardware')),
			E('div', {}, this.live(hw)),

			E('h3', {}, _('History')),
			chart.history('hardware'),

			E('h3', {}, _('Fan')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-fan' }, _('Fan mode')), E('div', { 'class': 'cbi-value-field' }, fanSel) ]),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-fanlvl' }, _('Fixed speed')), E('div', { 'class': 'cbi-value-field' }, [ lvl, ' ', E('span', { 'id': 'oc-fanlvl-v' }, _('duty %d of 255').format(level)),
				E('div', { 'class': 'cbi-value-description' }, _('The box still speeds the fan up when the temperatures ask for more.')) ]) ]),
			E('p', { 'class': 'oc-fixed' }, _('the fan never runs below duty %d of 255, and runs at full speed if a sensor stops answering, the fan stalls, the board reaches %d °C or the disk %d °C.').format(L1.fan_min_pwm, L1.board_warn_c, L1.disk_warn_c)),
			E('p', { 'class': 'oc-fixed' }, _('the box shuts itself down safely when the board stays at %d °C or the disk at %d °C.').format(L1.board_shutdown_c, L1.disk_shutdown_c)),

			E('h3', {}, _('Status light')),
			E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-light-set' }, _('When all is fine')), E('div', { 'class': 'cbi-value-field' }, lightSel) ]),
			E('p', { 'class': 'oc-fixed' }, _('problems always show amber; starting up, button stages and "safe to unplug" always show.')),

			E('h3', {}, _('Disk sleep')),
			E('p', { 'class': 'oc-fixed' }, _('the disk never goes to sleep after less than %d minutes idle, to protect it from too many start-ups.').format(L1.sleep_min_minutes)),

			E('h3', {}, _('Reset button')),
			E('p', {}, _('A press under 2 seconds only shows up above, so you can test the button. Held 2 to 9 seconds (light turns amber): network settings back to the defaults. Held 10 seconds or more (light blinks fast): back to first setup, with the admin password, SSH keys and the backup users\' passwords cleared. Backups are never erased or unlocked.')),

			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
					return callHwSet(fanSel.value, +lvl.value, lightSel.value).then(function(r) {
						ui.addNotification(null, E('p', r.ok ? _('Hardware settings saved.') : r.message), r.ok ? 'info' : 'danger');
					});
				}) }, _('Save hardware settings')),
				E('button', { 'class': 'btn cbi-button-reset', 'click': ui.createHandlerFn(this, function() {
					return callRestore('hardware').then(function() { location.reload(); });
				}) }, _('Restore defaults for this page')) ])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
