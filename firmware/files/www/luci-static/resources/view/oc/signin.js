'use strict';
'require view';
'require rpc';
'require ui';
'require dom';
'require oc-qr as qr';

/* Sign-in (Phase 3 item 2, advanced mode): optional two-factor sign-in with an authenticator app (TOTP).
   Off by default. While on: the web sign-in asks for a 6-digit code after the password, SSH password
   login is off, 10 one-time recovery codes are the way in without the phone. The long reset button
   (10 s) switches it off and wipes the secret. */
var callStatus = rpc.declare({ object: 'oc-totp', method: 'status' });
var callBegin = rpc.declare({ object: 'oc-totp', method: 'begin' });
var callConfirm = rpc.declare({ object: 'oc-totp', method: 'confirm', params: [ 'code' ] });
var callOff = rpc.declare({ object: 'oc-totp', method: 'off', params: [ 'code' ] });

function codeInput(id) { return E('input', { 'id': id, 'class': 'cbi-input-text', 'inputmode': 'numeric', 'autocomplete': 'one-time-code', 'maxlength': 11, 'style': 'max-width:10rem' }); }

return view.extend({
	load: function() { return callStatus(); },

	render: function(st) {
		var box = E('section', { 'class': 'oc-card' });
		var self = this;
		function off() {
			var c = codeInput('oc-offcode');
			dom.content(box, [
				E('h3', {}, _('Two-factor sign-in is on')),
				E('p', {}, _('Signing in to this page needs your password and a code from your authenticator app. SSH accepts keys only. Recovery codes left: %d.').format(st.recovery_left || 0)),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-offcode' }, _('Current code or a recovery code')), E('div', { 'class': 'cbi-value-field' }, c) ]),
				E('div', { 'class': 'oc-actions' }, E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(self, function() {
					return callOff(c.value.trim()).then(function(r) {
						if (r.ok) location.reload(); else ui.addNotification(null, E('p', r.message), 'danger'); });
				}) }, _('Switch two-factor sign-in off'))) ]);
		}
		function start() {
			return callBegin().then(function(b) {
				var c = codeInput('oc-code'), group = b.secret.replace(/(.{4})/g, '$1 ').trim();
				dom.content(box, [
					E('h3', {}, _('Set up your authenticator app')),
					E('ol', {}, [
						E('li', {}, _('On your phone, open an authenticator app (for example Aegis, 2FAS, Google Authenticator or Microsoft Authenticator) and scan this QR code:')),
						E('li', { 'style': 'list-style:none' }, E('div', { 'class': 'oc-qr-box' }, qr.svg(b.uri, 220))),
						E('li', { 'style': 'list-style:none' }, [ _('Can\'t scan it? On the phone itself tap '), E('a', { 'href': b.uri }, _('this link')),
							_(', or add an account by hand with this key (time-based, 6 digits):') ]),
						E('li', { 'style': 'list-style:none' }, E('code', { 'style': 'font-size:1.15em;letter-spacing:.05em;user-select:all' }, group)),
						E('li', {}, _('Type the 6-digit code the app now shows. Two-factor sign-in turns on only when this code is right:')) ]),
					E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-code' }, _('Code')), E('div', { 'class': 'cbi-value-field' }, c) ]),
					E('div', { 'class': 'oc-actions' }, [
						E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(self, function() {
							return callConfirm(c.value.trim()).then(function(r) {
								if (!r.ok) return ui.addNotification(null, E('p', r.message), 'danger');
								dom.content(box, [
									E('h3', {}, _('Two-factor sign-in is on')),
									E('p', { 'class': 'alert-message warning' }, _('Save these recovery codes now (print them or keep them in your password manager). Each works once, in place of a code, if you lose your phone. They are not shown again.')),
									E('pre', { 'class': 'oc-log', 'style': 'font-size:1.1em;user-select:all' }, r.recovery.join('\n')),
									E('div', { 'class': 'oc-actions' }, E('button', { 'class': 'btn', 'click': function() { location.reload(); } }, _('I have saved them'))) ]);
							});
						}) }, _('Switch on')),
						E('button', { 'class': 'btn', 'click': function() { location.reload(); } }, _('Cancel')) ]) ]);
			});
		}
		if (st.enabled) off();
		else dom.content(box, [
			E('h3', {}, _('Two-factor sign-in is off')),
			E('p', {}, _('When it is on, signing in to this page needs your password and a 6-digit code from an app on your phone, so a stolen password alone is not enough. SSH then accepts keys only. Recovery codes let you in without the phone. The long press of the reset button (10 seconds) switches it off.')),
			E('div', { 'class': 'oc-actions' }, E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, start) }, _('Set up two-factor sign-in'))) ]);

		return E('div', {}, [ E('h2', {}, _('Sign-in')), box ]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
