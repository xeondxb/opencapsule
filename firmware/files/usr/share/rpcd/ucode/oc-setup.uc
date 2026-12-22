// rpcd backend for the OpenCapsule first-setup gate. ubus object "oc-setup".
// Callable WITHOUT a login (acl.d/oc-setup.json), so it does only two things:
//   status              { setup: true|false, fingerprint }   (fingerprint = SHA-256 of the web certificate)
//   set_admin_password  { password, accept }   only while root has no password; refused afterwards.
//   accept must be true: the disclaimer tick box on the first-setup page.
//   zone: the browser's time zone (IANA name), set after the password (optional).
// The password goes to passwd on stdin, never on a command line, and is never logged.
'use strict';
import * as fs from 'fs';

function sh(cmd) {
	let p = fs.popen(cmd);
	if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: trim(out ?? ''), rc };
}
function root_pw_empty() {
	for (let l in split(fs.readfile('/etc/shadow') ?? '', '\n')) {
		let m = match(l, /^root:([^:]*):/);
		if (m) return m[1] === '';
	}
	return false;
}
function fingerprint() {
	let t = sh('/usr/sbin/oc-cert info 2>/dev/null').out;
	let j = t ? json(t) : null;
	return j?.fingerprint ?? null;
}

const methods = {
	status: {
		call: function() {
			let setup = root_pw_empty();
			if (!setup) sh('/usr/sbin/oc-setupgate apply');   // password set by SSH: open the login
			return { setup, fingerprint: fingerprint() };
		}
	},
	set_admin_password: {
		args: { password: '', accept: false, zone: '' },
		call: function(req) {
			let pw = req.args.password;
			if (!root_pw_empty()) return { ok: false, message: 'An admin password is already set. Sign in instead.' };
			if (req.args.accept !== true) return { ok: false, message: 'Tick the box to confirm you have read the disclaimer.' };
			if (type(pw) != 'string' || length(pw) < 10 || length(pw) > 128)
				return { ok: false, message: 'Use 10 to 128 characters.' };
			for (let i = 0; i < length(pw); i++) { let c = ord(pw, i); if (c < 32 || c == 127) return { ok: false, message: 'Use letters, digits, spaces and punctuation only.' }; }
			let p = fs.popen('/bin/passwd root >/dev/null 2>&1', 'w');
			if (!p) return { ok: false, message: 'Could not start passwd.' };
			p.write(pw + '\n' + pw + '\n');
			p.close();
			if (root_pw_empty()) return { ok: false, message: 'The password was not saved. Try again.' };
			sh('/usr/sbin/oc-setupgate apply');
			// fix (b), build 11a: the SSH policy depends on the password (a1470-sshguard): apply it now,
			// not only at the next restart
			sh('/usr/sbin/a1470-sshguard >/dev/null 2>&1');
			sh('/usr/sbin/oc-event "First setup: admin password set"');
			// the browser's time zone (scans were filed by UTC date); oc-timezone checks the name
			let z = req.args.zone;
			if (type(z) == 'string' && match(z, /^[A-Za-z0-9_\/+-]{1,64}$/)) sh("/usr/sbin/oc-timezone '" + z + "' >/dev/null 2>&1");
			return { ok: true };
		}
	}
};

return { 'oc-setup': methods };
