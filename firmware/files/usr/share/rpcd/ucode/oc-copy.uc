// OpenCapsule second copy API (Phase 3 item 1, build 12b), ubus object "oc-copy".
//   status | key | test | run                 see /usr/sbin/oc-copy
//   set { enabled, target, usb_id, host, port, user, path, hour }
'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';

function sh(cmd) {
	let p = fs.popen(cmd); if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: trim(out ?? ''), rc };
}
function msg(r) { return replace(r.out, /^oc-copy: /, ''); }
const SAFE = /^[A-Za-z0-9._@:\/ -]*$/;

return { 'oc-copy': {
	status: { call: function() { return json(sh('/usr/sbin/oc-copy status').out || '{}'); } },
	key: { call: function() { let r = sh('/usr/sbin/oc-copy key 2>&1'); return r.rc == 0 ? { ok: true, key: r.out } : { ok: false, message: msg(r) }; } },
	test: { call: function() { let r = sh('/usr/sbin/oc-copy test 2>&1'); return { ok: r.rc == 0, message: msg(r) }; } },
	run: { call: function() { let r = sh('/usr/sbin/oc-copy run 2>&1'); return { ok: r.rc == 0, message: msg(r) }; } },
	set: {
		args: { enabled: false, target: '', usb_id: '', host: '', port: 22, user: '', path: '', hour: 3 },
		call: function(req) {
			let a = req.args;
			if (!(a.target in [ 'usb', 'ssh' ])) return { ok: false, message: 'Choose a USB drive or another computer.' };
			let hour = +a.hour; if (!(hour >= 0 && hour <= 23)) return { ok: false, message: 'Hour: 0 to 23.' };
			if (a.target == 'usb' && !match(a.usb_id ?? '', /^[0-9a-f]{16}$/)) return { ok: false, message: 'Choose the USB drive.' };
			if (a.target == 'ssh') {
				if (!match(a.host ?? '', /^[A-Za-z0-9.-]{1,253}$/)) return { ok: false, message: 'Computer address: a name or an address like 192.168.1.20.' };
				if (!match(a.user ?? '', /^[a-z_][a-z0-9_.-]{0,31}$/)) return { ok: false, message: 'User name: lower-case letters, digits, . _ -' };
				if (!match(a.path ?? '', /^\/[A-Za-z0-9._\/ -]{0,200}$/) || index(a.path, '..') >= 0) return { ok: false, message: 'Folder: a full path like /volume1/opencapsule-copy.' };
				let port = +a.port; if (!(port >= 1 && port <= 65535)) return { ok: false, message: 'Port: 1 to 65535.' };
			}
			let u = cursor();
			if (!u.get('opencapsule', 'copy')) u.set('opencapsule', 'copy', 'copy');
			u.set('opencapsule', 'copy', 'enabled', a.enabled ? '1' : '0');
			u.set('opencapsule', 'copy', 'target', a.target);
			u.set('opencapsule', 'copy', 'hour', '' + hour);
			if (a.target == 'usb') u.set('opencapsule', 'copy', 'usb_id', a.usb_id);
			else { u.set('opencapsule', 'copy', 'host', a.host); u.set('opencapsule', 'copy', 'port', '' + (+a.port)); u.set('opencapsule', 'copy', 'user', a.user); u.set('opencapsule', 'copy', 'path', a.path); }
			u.commit('opencapsule');
			return { ok: true };
		}
	}
} };
