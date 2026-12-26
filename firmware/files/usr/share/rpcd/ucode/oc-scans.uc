// OpenCapsule Scans folder API, ubus object "oc-scans".
//   status                         enabled, printer address, scanner password set, waiting files, disk
//   list                           sorted scans, newest first (at most 500)
//   setup  { printer, password }   password optional when one is set; switches the folder on
//   off                            switches the folder off (files stay)
//   delete { path }                one scan, path below /mnt/tcdata/Scans
// The scanner password goes to oc-scans on stdin, never on a command line, and is never logged.
'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';

function sh(cmd, input) {
	let p = fs.popen(cmd, input != null ? 'w' : 'r');
	if (!p) return { out: '', rc: -1 };
	let out = '';
	if (input != null) p.write(input); else out = p.read('all');
	let rc = p.close();
	return { out: trim(out ?? ''), rc };
}
function q(s) { return "'" + replace(s, "'", "'\\''") + "'"; }
function ok_ip(s) { return type(s) == 'string' && match(s, /^([0-9]{1,3}\.){3}[0-9]{1,3}$/) && length(filter(split(s, '.'), (x) => +x > 255)) == 0; }

const methods = {
	status: { call: function() { return json(sh('/usr/sbin/oc-scans status').out || '{}'); } },
	list: { call: function() { return json(sh('/usr/sbin/oc-scans list').out || '{"scans":[]}'); } },
	setup: {
		args: { printer: '', password: '' },
		call: function(req) {
			let a = req.args;
			if (!ok_ip(a.printer)) return { ok: false, message: 'Printer address: use the form 192.168.1.50' };
			if (a.password != null && a.password !== '') {
				if (type(a.password) != 'string' || length(a.password) < 8 || length(a.password) > 64)
					return { ok: false, message: 'The scanner password needs 8 to 64 characters.' };
				for (let i = 0; i < length(a.password); i++) { let c = ord(a.password, i); if (c < 32 || c == 127) return { ok: false, message: 'Use letters, digits, spaces and punctuation only.' }; }
				let p = fs.popen('/usr/sbin/oc-scans password >/tmp/oc-scans.err 2>&1', 'w');
				if (!p) return { ok: false, message: 'Could not save the password.' };
				p.write(a.password + '\n');
				if (p.close() != 0) return { ok: false, message: trim(fs.readfile('/tmp/oc-scans.err') ?? 'Could not save the password.') };
			}
			let r = sh('/usr/sbin/oc-scans enable ' + q(a.printer) + ' 2>&1');
			return r.rc == 0 ? { ok: true } : { ok: false, message: replace(r.out, /^oc-scans: /, '') };
		}
	},
	off: { call: function() { sh('/usr/sbin/oc-scans disable'); return { ok: true }; } },
	// older printers that only speak SMB 2: whole box SMB 2.02 or newer, never SMB 1
	smb2: {
		args: { on: false },
		call: function(req) {
			let r = sh('/usr/sbin/oc-scans smb2 ' + (req.args.on ? '1' : '0') + ' 2>&1');
			return r.rc == 0 ? { ok: true } : { ok: false, message: replace(r.out, /^oc-scans: /, '') };
		}
	},
	// who may change scans from a computer: backup user names, space separated
	users: {
		args: { users: '' },
		call: function(req) {
			let u = req.args.users ?? '';
			if (type(u) != 'string' || length(u) > 400 || !match(u, /^[a-z0-9_ -]*$/)) return { ok: false, message: 'Choose backup users from the list.' };
			let r = sh('/usr/sbin/oc-scans users ' + q(trim(u)) + ' 2>&1');
			return r.rc == 0 ? { ok: true } : { ok: false, message: replace(r.out, /^oc-scans: /, '') };
		}
	},
	// copy new scans to a computer or NAS over SSH (optional, off by default); the key is the second copy's
	push_set: {
		args: { enabled: false, host: '', port: 22, user: '', path: '' },
		call: function(req) {
			let a = req.args;
			if (a.enabled) {
				if (!match(a.host ?? '', /^[A-Za-z0-9.-]{1,253}$/)) return { ok: false, message: 'Computer: a name or an address like 192.168.1.20.' };
				if (!(+a.port >= 1 && +a.port <= 65535)) return { ok: false, message: 'Port: 1 to 65535 (SSH is usually 22).' };
				if (!match(a.user ?? '', /^[A-Za-z0-9._-]{1,32}$/)) return { ok: false, message: 'User: letters, digits, dot, dash or underscore.' };
				if (!match(a.path ?? '', /^\/[A-Za-z0-9 ._\/-]{0,200}$/) || index(a.path, '..') >= 0) return { ok: false, message: 'Folder: a full path like /home/me/Scans.' };
			}
			let u = cursor();
			if (!u.get('opencapsule', 'scans')) u.set('opencapsule', 'scans', 'scans');
			u.set('opencapsule', 'scans', 'push_enabled', a.enabled ? '1' : '0');
			for (let k in [ 'host', 'user', 'path' ]) u.set('opencapsule', 'scans', 'push_' + k, a[k] ?? '');
			u.set('opencapsule', 'scans', 'push_port', '' + (+a.port || 22));
			u.commit('opencapsule');
			if (a.enabled) sh('/usr/sbin/oc-copy key >/dev/null 2>&1');
			return { ok: true };
		}
	},
	push_test: { call: function() { let r = sh('/usr/sbin/oc-scans push test 2>&1'); return { ok: r.rc == 0, message: replace(r.out, /^oc-scans: /, '') }; } },
	// e-mail new scans
	mail_status: { call: function() { return json(sh('/usr/sbin/oc-mail status').out || '{}'); } },
	mail_test: { call: function() { let r = sh('/usr/sbin/oc-mail test 2>&1'); return { ok: r.rc == 0, message: replace(r.out, /^oc-mail: /, '') }; } },
	mail_set: {
		args: { enabled: false, to: '', from: '', server: '', port: 587, user: '', password: '' },
		call: function(req) {
			let a = req.args, mail = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
			if (!match(a.to ?? '', mail)) return { ok: false, message: 'Send to: one e-mail address.' };
			if (!match(a.from ?? '', mail)) return { ok: false, message: 'Send from: the e-mail address of the account.' };
			if (!match(a.server ?? '', /^[A-Za-z0-9.-]{3,253}$/)) return { ok: false, message: 'Mail server: a name like smtp.gmail.com.' };
			if (!(+a.port in [ 465, 587 ])) return { ok: false, message: 'Port: 587 (STARTTLS) or 465 (TLS).' };
			if (!match(a.user ?? '', /^[^[:space:]'"]{1,254}$/)) return { ok: false, message: 'User name: usually the e-mail address.' };
			if (a.password) {
				if (length(a.password) > 256 || index(a.password, '\n') >= 0 || index(a.password, '\r') >= 0) return { ok: false, message: 'Password: one line.' };
				let p = fs.popen('/usr/sbin/oc-mail password', 'w'); p.write(a.password + '\n'); p.close();
			}
			let u = cursor();
			if (!u.get('opencapsule', 'mail')) u.set('opencapsule', 'mail', 'mail');
			for (let k in [ 'to', 'from', 'server', 'user' ]) u.set('opencapsule', 'mail', k, a[k]);
			u.set('opencapsule', 'mail', 'port', '' + (+a.port)); u.set('opencapsule', 'mail', 'enabled', a.enabled ? '1' : '0');
			u.commit('opencapsule');
			return { ok: true };
		}
	},
	delete: {
		args: { path: '' },
		call: function(req) {
			let p = req.args.path;
			if (type(p) != 'string' || !length(p) || index(p, '..') >= 0 || substr(p, 0, 1) == '/' || index(p, '/.') >= 0 || substr(p, 0, 1) == '.')
				return { ok: false, message: 'Not a scan.' };
			let r = sh('/usr/sbin/oc-scans delete ' + q(p) + ' 2>&1');
			return r.rc == 0 ? { ok: true } : { ok: false, message: replace(r.out, /^oc-scans: /, '') };
		}
	}
};

return { 'oc-scans': methods };
