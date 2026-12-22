'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require poll';
'require dom';

/* Network (Advanced): address mode, fallback address, and the four ports.
   Changes are checked by the box and rolled back after 90 s unless confirmed. */
var callPorts = rpc.declare({ object: 'oc', method: 'ports' });
var callNetApply = rpc.declare({ object: 'oc', method: 'net_apply', params: [ 'mode', 'ipaddr', 'gateway', 'dns', 'fallback' ] });
var callPortsApply = rpc.declare({ object: 'oc', method: 'ports_apply', params: [ 'ports' ] });
var callRestore = rpc.declare({ object: 'oc', method: 'restore', params: [ 'page' ] });

function speedText(p) {
	if (!p.enabled) return _('Switched off');
	if (!p.link) return _('No cable');
	return _('%d Mbit/s, %s duplex').format(p.speed, p.duplex || '?');
}

function result(r, okText) {
	if (r && r.ok) {
		ui.addNotification(null, E('p', okText), 'info');
		window.setTimeout(function() { location.reload(); }, 4000);
	} else ui.addNotification(null, E('p', (r && r.message) || _('The change was not made.')), 'danger');
}

return view.extend({
	load: function() { return Promise.all([ callPorts(), uci.load([ 'network', 'dhcp', 'opencapsule' ]) ]); },

	panel: function(ports) {
		var jacks = ports.map(function(p) {
			return E('button', { 'type': 'button', 'class': 'oc-jack', 'data-link': p.link ? '1' : '0', 'data-off': p.enabled ? '0' : '1',
				'data-here': p.admin_here ? '1' : '0', 'aria-hidden': 'true', 'tabindex': '-1',
				'click': function() { var r = document.getElementById('oc-row-' + p.name); if (r) r.querySelector('select, input').focus(); } }, [
				E('span', { 'class': 'led l' }), E('span', { 'class': 'led r' }), E('span', { 'class': 'shape' }), E('span', { 'class': 'cap' }, p.label.replace(/ \(.*\)$/, '')) ]);
		});
		return E('div', { 'class': 'oc-panel', 'aria-hidden': 'true' }, jacks.concat([
			E('span', { 'class': 'oc-sep' }),
			E('span', { 'class': 'oc-jack oc-usb' }, [ E('span', { 'class': 'shape' }), E('span', { 'class': 'cap' }, 'USB') ]),
			E('span', { 'class': 'oc-jack oc-reset' }, [ E('span', { 'class': 'shape' }), E('span', { 'class': 'cap' }, _('Reset')) ])
		]));
	},

	render: function(data) {
		var st = data[0], ports = st.ports;
		var proto = uci.get('network', 'lan', 'proto');
		var mode = proto == 'dhcp' ? 'dhcp' : (uci.get('dhcp', 'lan', 'ignore') == '0' ? 'standalone' : 'static');
		var ipaddr = uci.get('network', 'lan', 'ipaddr') || '';
		if (Array.isArray(ipaddr)) ipaddr = ipaddr[0];
		var mask = uci.get('network', 'lan', 'netmask');
		if (ipaddr && ipaddr.indexOf('/') < 0 && mask) ipaddr += '/' + (mask.split('.').map(Number).reduce(function(a, b) { return a + (b.toString(2).match(/1/g) || []).length; }, 0));
		var dns = uci.get('network', 'lan', 'dns') || [];
		var fallback = uci.get('opencapsule', 'net', 'fallback') || '192.168.254.1/24';

		function field(id, label, value, hint) {
			return E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': id }, label),
				E('div', { 'class': 'cbi-value-field' }, [ E('input', { 'id': id, 'type': 'text', 'class': 'cbi-input-text', 'value': value }),
					hint ? E('div', { 'class': 'cbi-value-description' }, hint) : '' ]) ]);
		}
		var radios = [ [ 'dhcp', _('From my router (recommended)'), _('The router gives the box its address. Find the box as %s.local.').format('OpenCapsule') ],
			[ 'static', _('Fixed address'), _('You choose the address. It must be free and outside the router\'s own range.') ],
			[ 'standalone', _('Standalone (direct cable)'), _('No router: the box hands out addresses itself, but only if no other DHCP server answers.') ] ]
			.map(function(r) {
				return E('label', { 'class': 'oc-radio', 'style': 'display:block;margin:.35rem 0' }, [
					E('input', { 'type': 'radio', 'name': 'oc-mode', 'value': r[0], 'checked': r[0] == mode ? '' : null, 'change': function() { show(); } }),
					' ', E('strong', {}, r[1]), E('div', { 'class': 'cbi-value-description', 'style': 'margin-left:1.6rem' }, r[2]) ]);
			});
		var fixed = E('div', {}, [
			field('oc-ip', _('Address'), mode == 'dhcp' ? '' : ipaddr, _('With its size, for example 192.168.1.20/24')),
			E('div', { 'id': 'oc-static-only' }, [
				field('oc-gw', _('Router'), uci.get('network', 'lan', 'gateway') || '', _('Your router\'s address, for example 192.168.1.1')),
				field('oc-dns', _('DNS servers'), [].concat(dns).join(' '), _('Optional, separated by spaces')) ]) ]);
		function show() {
			var m = document.querySelector('input[name=oc-mode]:checked').value;
			fixed.hidden = (m == 'dhcp');
			document.getElementById('oc-static-only').hidden = (m != 'static');
			if (m == 'standalone' && !document.getElementById('oc-ip').value) document.getElementById('oc-ip').value = '192.168.254.1/24';
		}

		var rows = ports.map(function(p) {
			var on = E('select', { 'class': 'cbi-input-select', 'id': 'oc-on-' + p.name, 'disabled': p.admin_here ? '' : null }, [
				E('option', { 'value': '1', 'selected': p.enabled ? '' : null }, _('On')),
				E('option', { 'value': '0', 'selected': p.enabled ? null : '' }, _('Off')) ]);
			var sp = E('select', { 'class': 'cbi-input-select', 'id': 'oc-sp-' + p.name }, [ [ '', _('Automatic') ], [ '1000', '1000 Mbit/s' ], [ '100', '100 Mbit/s' ], [ '10', '10 Mbit/s' ] ]
				.map(function(o) { return E('option', { 'value': o[0], 'selected': String(p.forced_speed || '') == o[0] ? '' : null }, o[1]); }));
			return E('tr', { 'class': 'tr', 'id': 'oc-row-' + p.name }, [
				E('td', { 'class': 'td' }, [ E('strong', {}, p.label), p.admin_here ? E('div', { 'class': 'cbi-value-description' }, _('Your connection to this page runs through this port, so it stays on.')) : '' ]),
				E('td', { 'class': 'td' }, speedText(p)),
				E('td', { 'class': 'td' }, on),
				E('td', { 'class': 'td' }, sp) ]);
		});

		var view = E('div', {}, [
			E('h2', {}, _('Network')),
			E('p', {}, _('All four ports work as one switch: plug the box into your router or a computer on any port. Every change here is undone after 90 seconds unless you confirm it, so a wrong setting cannot lock you out. The reset button, held 2 to 9 seconds, also puts the network back to the defaults.')),

			E('h3', {}, _('Address')),
			E('div', {}, radios), fixed,
			field('oc-fb', _('Fallback address'), fallback, _('Used only while no router gives the box an address, so it can be reached on a bench. Default 192.168.254.1/24.')),
			E('div', { 'class': 'oc-actions' }, [ E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
				var m = document.querySelector('input[name=oc-mode]:checked').value;
				return callNetApply(m, document.getElementById('oc-ip').value.trim(), document.getElementById('oc-gw').value.trim(),
					document.getElementById('oc-dns').value.trim(), document.getElementById('oc-fb').value.trim())
					.then(function(r) { result(r, m == 'dhcp' || m == 'static'
						? _('Applying. If the address changes, open the new address or https://opencapsule.local within 90 seconds and choose Keep these settings.')
						: _('Applying. Confirm within 90 seconds.')); });
			}) }, _('Apply address settings')) ]),

			E('h3', {}, _('Ports')),
			this.panel(ports),
			E('table', { 'class': 'table' }, [ E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Port')), E('th', { 'class': 'th' }, _('Link now')), E('th', { 'class': 'th' }, _('Port on')), E('th', { 'class': 'th' }, _('Speed')) ]) ].concat(rows)),
			E('div', { 'class': 'oc-actions' }, [
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, function() {
					var want = {};
					ports.forEach(function(p) {
						var v = document.getElementById('oc-sp-' + p.name).value;
						want[p.name] = { enabled: document.getElementById('oc-on-' + p.name).value == '1', speed: v ? +v : null };
					});
					return callPortsApply(want).then(function(r) { result(r, _('Applying the port settings. Confirm within 90 seconds.')); });
				}) }, _('Apply port settings')),
				E('button', { 'class': 'btn cbi-button-reset', 'click': function() {
					ui.showModal(_('Restore network defaults?'), [
						E('p', {}, _('Address from the router, all ports on, automatic speed. If the address changes, find the box at opencapsule.local or at the fallback address.')),
						E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
							E('button', { 'class': 'btn cbi-button-negative', 'click': function() { ui.hideModal();
								callRestore('network').then(function(r) { result(r, _('Network settings are back to the defaults.')); }); } }, _('Restore network defaults')) ]) ]);
				} }, _('Restore network defaults')) ])
		]);
		window.setTimeout(show, 0);
		poll.add(function() {
			return callPorts().then(function(s) {
				s.ports.forEach(function(p) {
					var r = document.getElementById('oc-row-' + p.name);
					if (r) r.children[1].textContent = speedText(p);
				});
			});
		}, 10);
		return view;
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
