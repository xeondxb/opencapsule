// rpcd backend for the A1470 "Backups" page (OpenCapsule).
// ubus object "a1470". Read methods only read files and status; write methods call the
// small A1470 tools, passing passwords on stdin (never on a command line).
'use strict';
import * as fs from 'fs';

function readjson(p) { let t = fs.readfile(p); return t ? json(t) : null; }
function sh(cmd) {
	let p = fs.popen(cmd);
	if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: trim(out ?? ''), rc };
}
function run_stdin(cmd, input) {
	let p = fs.popen(cmd + ' >/tmp/.a1470-out 2>&1', 'w');
	if (!p) return { ok: false, message: 'cannot start tool' };
	p.write(input + '\n');
	let rc = p.close();
	let msg = trim(fs.readfile('/tmp/.a1470-out') ?? ''); fs.unlink('/tmp/.a1470-out');
	return { ok: rc == 0, message: replace(msg, /^error: /, '') };
}
function service_running(name) {
	return sh('/etc/init.d/' + name + ' running >/dev/null 2>&1; echo $?').out == '0';
}
function valid_user(n) { return type(n) == 'string' && match(n, /^[a-z][a-z0-9_-]{0,30}$/) != null; }
function valid_pw(p) { return type(p) == 'string' && length(p) >= 8 && length(p) <= 128 && index(p, '\n') < 0; }

function disk_space() {
	let r = sh('df -k /mnt/tcdata 2>/dev/null | tail -n 1');
	if (index(fs.readfile('/proc/mounts') ?? '', ' /mnt/tcdata ') < 0) return { mounted: false };
	let f = split(replace(r.out, /\s+/g, ' '), ' ');
	return { mounted: true, total_kb: +f[1], used_kb: +f[2], free_kb: +f[3] };
}

function user_limits() {
	let l = {};
	for (let line in split(sh('/usr/sbin/a1470-tmuser limits').out, '\n')) {
		let m = match(line, /^([a-z][a-z0-9_-]*) ([0-9]+)$/);
		if (m) l[m[1]] = +m[2];
	}
	return l;
}

const methods = {
	status: {
		call: function() {
			let shadow = fs.readfile('/etc/shadow') ?? '';
			let rootpw = null;
			for (let l in split(shadow, '\n')) { let m = match(l, /^root:([^:]*):/); if (m) rootpw = m; }
			let keys = fs.readfile('/etc/dropbear/authorized_keys') ?? '';
			let nkeys = length(filter(split(keys, '\n'), (l) => match(l, /^(ssh-|ecdsa-)/)));
			let users = filter(split(sh('/usr/sbin/a1470-tmuser list').out, '\n'), length);
			let svc = {};
			// running, or off on purpose (start at boot switched off) vs. stopped although it should run
			for (let s in ['samba4', 'avahi-daemon', 'wsdd2', 'a1470-fand', 'dropbear', 'uhttpd', 'cron', 'oc-diskidle']) {
				let run = service_running(s);
				svc[s] = run ? 'running' : (sh('/etc/init.d/' + s + ' enabled; echo $?').out == '0' ? 'stopped' : 'off');
			}
			// SSH switched off by the SSH policy (no admin password and no key): off on purpose
			if (svc['dropbear'] != 'running' && sh('uci -q get dropbear.@dropbear[0].enable').out == '0') svc['dropbear'] = 'off';
			// internet time is a setting of oc-timesync (sysntpd stays off on purpose): on or off by choice
			svc['internet-time'] = sh('uci -q get opencapsule.time.internet').out == '1' ? 'on' : 'off';
			let cpus = length(filter(split(fs.readfile('/proc/cpuinfo') ?? '', '\n'), (l) => match(l, /^processor/)));
			return {
				time: time(),
				uptime: +split(fs.readfile('/proc/uptime') ?? '0', ' ')[0],
				cpus,
				health: readjson('/tmp/a1470-health.json'),
				smart: readjson('/tmp/a1470-smart.json'),
				report: readjson('/tmp/a1470-backups.json'),
				last_shutdown: readjson('/etc/a1470/last-shutdown.json'),
				disk: disk_space(),
				services: svc,
				users,
				limit_gb: +(sh('uci -q get opencapsule.tm.limit_gb').out || sh('uci -q get samba4.timemachine.timemachine_maxsize').out || 0),
				user_limits: user_limits(),
				signing: sh('uci -q get opencapsule.smb.signing').out || 'off',
				admin_password_set: !!(rootpw && !(rootpw[1] in ['', '*', 'x']) && substr(rootpw[1], 0, 1) != '!'),
				ssh: { keys: nkeys, keys_only: !!fs.access('/etc/a1470/ssh-keys-only'),
				       password_login: sh('uci -q get dropbear.@dropbear[0].PasswordAuth').out != 'off' }
			};
		}
	},
	scan: {
		call: function() {
			system('/usr/sbin/a1470-tmscan force >/dev/null 2>&1 &');
			return { ok: true };
		}
	},
	user_add: {
		args: { name: 'name', password: 'password' },
		call: function(req) {
			let a = req.args;
			if (!valid_user(a.name)) return { ok: false, message: 'Name: lower-case letters, digits, - and _ (max 31), starting with a letter' };
			if (!valid_pw(a.password)) return { ok: false, message: 'Password: 8 to 128 characters' };
			return run_stdin('/usr/sbin/a1470-tmuser add ' + a.name, a.password);
		}
	},
	user_passwd: {
		args: { name: 'name', password: 'password' },
		call: function(req) {
			let a = req.args;
			if (!valid_user(a.name)) return { ok: false, message: 'Unknown user' };
			if (!valid_pw(a.password)) return { ok: false, message: 'Password: 8 to 128 characters' };
			return run_stdin('/usr/sbin/a1470-tmuser passwd ' + a.name, a.password);
		}
	},
	user_del: {
		args: { name: 'name', delete_data: false },
		call: function(req) {
			let a = req.args;
			if (!valid_user(a.name)) return { ok: false, message: 'Unknown user' };
			let r = sh('/usr/sbin/a1470-tmuser del ' + a.name + (a.delete_data === true ? ' delete' : ' keep') + ' 2>&1');
			return { ok: r.rc == 0, message: replace(r.out, /^error: /, '') };
		}
	},
	set_user_limit: {
		args: { name: 'name', gb: 0 },
		call: function(req) {
			let a = req.args, g = +a.gb;
			if (!valid_user(a.name)) return { ok: false, message: 'Unknown user' };
			if (type(g) != 'int' || g < -1 || g > 100000) return { ok: false, message: 'Limit: whole GB, 0 = no limit' };
			let r = sh('/usr/sbin/a1470-tmuser ulimit ' + a.name + ' ' + (g < 0 ? 'all' : g) + ' 2>&1');
			return { ok: r.rc == 0, message: replace(r.out, /^error: /, '') };
		}
	},
	user_usage: {
		call: function() {
			let used = {};
			for (let l in split(sh('/usr/sbin/a1470-tmuser usage').out, '\n')) {
				let m = match(l, /^([a-z][a-z0-9_-]*) ([0-9]+)$/);
				if (m) used[m[1]] = +m[2];
			}
			return { used_kb: used };
		}
	},
	set_limit: {
		args: { gb: 0 },
		call: function(req) {
			let g = +req.args.gb;
			if (type(g) != 'int' || g < 0 || g > 100000) return { ok: false, message: 'Limit: whole GB, 0 = no limit' };
			let r = sh('/usr/sbin/a1470-tmuser limit ' + g + ' 2>&1');
			return { ok: r.rc == 0, message: r.out };
		}
	},
	set_signing: {
		args: { mode: '' },
		call: function(req) {
			let m = req.args.mode;
			if (!(m in ['off', 'auto', 'on'])) return { ok: false, message: 'Signing: off, auto or on' };
			let r = sh('/usr/sbin/oc-smbsigning set ' + m + ' 2>&1');
			return { ok: r.rc == 0, message: r.out };
		}
	},
	ssh_policy: {
		args: { keys_only: false },
		call: function(req) {
			if (req.args.keys_only) {
				let keys = fs.readfile('/etc/dropbear/authorized_keys') ?? '';
				if (!length(filter(split(keys, '\n'), (l) => match(l, /^(ssh-|ecdsa-)/)))) return { ok: false, message: 'Add an SSH key first (System > Administration > SSH-Keys)' };
				fs.mkdir('/etc/a1470'); fs.writefile('/etc/a1470/ssh-keys-only', '1\n');
			} else fs.unlink('/etc/a1470/ssh-keys-only');
			let r = sh('/usr/sbin/a1470-sshguard 2>&1');
			return { ok: r.rc == 0, message: r.out };
		}
	},
	ssh_refresh: {
		call: function() { return { ok: sh('/usr/sbin/a1470-sshguard').rc == 0 }; }
	}
};

return { a1470: methods };
