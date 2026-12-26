// rpcd backend for the A1470 "Backups" page (OpenCapsule).
// ubus object "a1470". Read methods only read files and status; write methods call the
// small A1470 tools, passing passwords on stdin (never on a command line).
// backup users (type, one/several computers, disabled, notes, rename),
// "live" (sessions, backups running right now, last backup per computer) and session_close.
'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';

// a missing, empty or half-written file gives null instead of failing the whole call
function tryjson(t) { if (!t) return null; try { return json(t); } catch (e) { return null; } }
function readjson(p) { return tryjson(fs.readfile(p)); }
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

// ---- backup users ----
const BASE = '/mnt/tcdata/TimeMachine', AGENT = 'OpenCapsule Windows';
function group_members(g) {
	for (let l in split(fs.readfile('/etc/group') ?? '', '\n')) {
		let f = split(l, ':');
		if (f[0] == g) return filter(split(f[3] ?? '', ','), length);
	}
	return [];
}
function is_ip(s) { return type(s) == 'string' && match(s, /^([0-9.]+|[0-9a-fA-F:]+)$/) != null; }
// Every user with its settings: type (backup / scans), access (one / several computers), disabled,
// notes, password set (a reset removes the passwords), the computer kept for "One computer", the
// last refused computer, and the computers that back up with it (from the Backups report).
function accounts(report) {
	let u = cursor(), set = {}, pw = {}, comps = {}, out = [], now = time();
	u.foreach('opencapsule', 'user', (s) => { if (s.name) set[s.name] = s; });
	for (let l in split(sh('pdbedit -L 2>/dev/null').out, '\n')) { let m = match(l, /^([^:]+):/); if (m) pw[m[1]] = true; }
	for (let b in (report?.backups ?? [])) {
		if (!comps[b.user]) comps[b.user] = [];
		push(comps[b.user], { name: b.computer, os: b.os ?? 'mac', ip: b.ip, connected: !!b.connected,
			last_seen: b.connected ? now : (b.ip_time ?? null), last_backup: b.last_backup ?? null, state: b.state });
	}
	let add = function(name, kind) {
		let s = set[name] ?? {}, lock = null, refused = null;
		if (s.lock_key) {
			let cn = null;
			for (let c in (comps[name] ?? [])) if (c.ip && c.ip == s.lock_ip) cn = c.name;
			lock = { ip: s.lock_ip, name: cn ?? (is_ip(s.lock_name) ? null : s.lock_name), time: +(s.lock_time ?? 0) || null,
				by: substr(s.lock_key, 0, 4) == 'mac:' ? 'hardware address' : 'address' };
		}
		let rf = split(trim(fs.readfile('/tmp/oc-refused/' + name) ?? ''), '\t');
		if (+rf[0] > 0) refused = { time: +rf[0], ip: rf[1] };
		push(out, { name, type: kind, mode: s.mode == 'one' ? 'one' : 'several', disabled: s.disabled == '1',
			note: s.note ?? '', password: !!pw[name], lock, refused, computers: comps[name] ?? [] });
	};
	for (let n in group_members('tmusers')) add(n, 'backup');
	for (let n in group_members('ocscans')) if (!(n in group_members('tmusers'))) add(n, 'scans');
	return out;
}

// ---- live activity: cheap, read-only; never reads inside a backup ----
// SMB sessions: one smbd process per computer ("smbd[address]"); oc-smbconnect writes who signed in
// (/tmp/oc-sess/<pid>-<share>). Data received: the connection's byte counter in conntrack (port 445),
// else the process's write counter. Speed: two samples, kept in /tmp/oc-live-prev.json.
const PREV = '/tmp/oc-live-prev.json';
function hexip(h) {
	if (length(h) == 8) return join('.', map([ 6, 4, 2, 0 ], (o) => '' + hex(substr(h, o, 2))));
	if (length(h) == 32 && substr(h, 0, 24) == '0000000000000000FFFF0000') return hexip(substr(h, 24, 8));
	if (length(h) == 32) {   // IPv6: four little-endian 32-bit words
		let g = [];
		for (let w = 0; w < 4; w++) {
			let x = substr(h, w * 8, 8), b = substr(x, 6, 2) + substr(x, 4, 2) + substr(x, 2, 2) + substr(x, 0, 2);
			push(g, sprintf('%x', hex(substr(b, 0, 4))), sprintf('%x', hex(substr(b, 4, 4))));
		}
		return join(':', g);
	}
	return null;
}
function sock_map() {
	let r = {};
	for (let f in [ '/proc/net/tcp', '/proc/net/tcp6' ]) {
		for (let l in split(fs.readfile(f) ?? '', '\n')) {
			let c = split(trim(l), /\s+/);
			if (length(c) < 10 || c[3] != '01') continue;                     // established only
			let loc = split(c[1], ':'), rem = split(c[2], ':');
			if (hex(loc[1]) != 445) continue;
			let ip = hexip(rem[0]);
			if (ip) r[c[9]] = { ip, port: hex(rem[1]) };
		}
	}
	return r;
}
function conntrack() {
	let t = fs.readfile('/proc/net/nf_conntrack');
	if (t == null) return null;
	let r = {};
	for (let l in split(t, '\n')) {
		if (index(l, 'dport=445 ') < 0) continue;
		let m = match(l, /src=([^ ]+) dst=[^ ]+ sport=([0-9]+) dport=445 packets=[0-9]+ bytes=([0-9]+) src=[^ ]+ dst=[^ ]+ sport=445 dport=[0-9]+ packets=[0-9]+ bytes=([0-9]+)/);
		if (m) r[m[2]] = { rx: +m[3], tx: +m[4] };
	}
	return r;
}
function boot_time() {
	let m = match(fs.readfile('/proc/stat') ?? '', /btime ([0-9]+)/);
	return m ? +m[1] : 0;
}
function disk_asleep() {
	let d = readjson('/tmp/oc-diskidle.json');
	return d?.state == 'standby';
}
function sessions(prev, next, now) {
	let recs = {}, uidn = {}, out = [];
	for (let l in split(fs.readfile('/etc/passwd') ?? '', '\n')) { let f = split(l, ':'); if (length(f) > 3) uidn[f[2]] = f[0]; }
	for (let f in (fs.lsdir('/tmp/oc-sess') ?? [])) {
		let m = match(f, /^([0-9]+)-(.*)$/);
		if (!m) continue;
		let c = split(trim(fs.readfile('/tmp/oc-sess/' + f) ?? ''), '\t');
		if (length(c) < 5) continue;
		if (!recs[m[1]]) recs[m[1]] = { user: c[0], ip: c[1], machine: c[2], shares: [], since: +c[4], arch: c[5] };
		if (c[3] != 'IPC$') push(recs[m[1]].shares, c[3]);   // IPC$: Samba's own service share, not a folder
		if (+c[4] < recs[m[1]].since) recs[m[1]].since = +c[4];
	}
	let sock = sock_map(), ct = conntrack(), bt = boot_time();
	for (let pid in (fs.lsdir('/proc') ?? [])) {
		if (!match(pid, /^[0-9]+$/)) continue;
		let comm = trim(fs.readfile('/proc/' + pid + '/comm') ?? '');
		if (substr(comm, 0, 5) != 'smbd[') continue;
		let r = recs[pid] ?? {}, ip = null, port = null, bundle = null, pc = null, fuser = null;
		for (let fd in (fs.lsdir('/proc/' + pid + '/fd') ?? [])) {
			let t = fs.readlink('/proc/' + pid + '/fd/' + fd) ?? '', m = match(t, /^socket:\[([0-9]+)\]$/);
			if (m) { let s = sock[m[1]]; if (s && port == null) { ip = s.ip; port = s.port; } continue; }
			if (substr(t, 0, length(BASE) + 1) != BASE + '/') continue;
			let mb = match(t, /^\/mnt\/tcdata\/TimeMachine\/([^\/]+)\/([^\/]+)\.(sparsebundle|backupbundle)(\/|$)/);
			if (mb) { fuser = mb[1]; bundle = mb[2]; continue; }
			let mw = match(t, /^\/mnt\/tcdata\/TimeMachine\/([^\/]+)\/OpenCapsule Windows\/([^\/]+)\//);
			if (mw) { fuser = mw[1]; pc = mw[2]; }
		}
		if (!ip) { let cm = match(comm, /^smbd\[([0-9a-fA-F.:]+)\]$/); if (cm) ip = cm[1]; }
		let user = r.user ?? fuser;
		if (!user) {
			let um = match(fs.readfile('/proc/' + pid + '/status') ?? '', /Uid:[ \t]+[0-9]+[ \t]+([0-9]+)/);
			if (um && um[1] != '0') user = uidn[um[1]];
		}
		if (!user) { let cw = match(fs.readlink('/proc/' + pid + '/cwd') ?? '', /^\/mnt\/tcdata\/TimeMachine\/([^\/]+)/); if (cw) user = cw[1]; }
		let since = r.since;
		if (!since) {
			let st = split(replace(fs.readfile('/proc/' + pid + '/stat') ?? '', /^.*\) /, ''), ' ');
			since = (bt && st[19]) ? bt + int(+st[19] / 100) : null;
		}
		let rx = null, tx = null;
		if (ct && port != null && ct['' + port]) { rx = ct['' + port].rx; tx = ct['' + port].tx; }
		else { let io = match(fs.readfile('/proc/' + pid + '/io') ?? '', /write_bytes: ([0-9]+)/); if (io) rx = +io[1]; }
		let p = prev['s' + pid], speed = null;
		if (rx != null && p && p.rx != null && now - p.t >= 3 && now - p.t <= 120) speed = max(0, int((rx - p.rx) / (now - p.t)));
		else if (p && now - p.t < 3) speed = p.speed;
		next['s' + pid] = (p && now - p.t < 3) ? p : { t: now, rx, speed };
		push(out, { pid: +pid, user, address: ip ?? r.ip, machine: is_ip(r.machine) ? null : r.machine, arch: r.arch,
			shares: r.shares ?? [], since, rx, tx, speed, bundle, pc,
			os: bundle ? 'mac' : (pc ? 'windows' : (r.arch == 'OSX' ? 'mac' : null)) });
	}
	return out;
}
// Windows app status files: "<user>/OpenCapsule Windows/<PC>.status.json" (fields: see a1470-tmscan)
function iso2epoch(s) {
	let m = match(s ?? '', /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|\+00:00)$/);
	return m ? timegm({ year: +m[1], mon: +m[2], mday: +m[3], hour: +m[4], min: +m[5], sec: +m[6] }) : null;
}
function windows_status(prev, next, now) {
	let out = [];
	for (let user in (fs.lsdir(BASE) ?? [])) {
		let wd = BASE + '/' + user + '/' + AGENT;
		for (let e in (fs.lsdir(wd) ?? [])) {
			let m = match(e, /^(.+)\.status\.json$/);
			if (!m) continue;
			let j = tryjson(fs.readfile(wd + '/' + e, 65536)), k = 'w' + user + '/' + m[1], p = prev[k];
			if (type(j) != 'object') { if (p?.st) { next[k] = p; push(out, p.st); } continue; }   // half-written: last good one
			let upd = iso2epoch(j.updated), st = { user, computer: m[1], os: 'windows', state: j.state, phase: j.phase,
				percent: j.percent, seconds_left: j.seconds_left, bytes_done: j.bytes_done, bytes_total: j.bytes_total,
				started: iso2epoch(j.started), updated: upd, last_backup: iso2epoch(j.last_backup), result: j.result,
				running: j.state == 'backing-up' && upd != null && now - upd < 180 };
			// processing speed from two status files (the app rewrites it every 15 s)
			let speed = p?.speed;
			if (p && p.upd && upd && upd > p.upd && j.bytes_done != null && p.bytes != null)
				speed = max(0, int((j.bytes_done - p.bytes) / (upd - p.upd)));
			if (!st.running) speed = null;
			st.speed = speed;
			next[k] = (p && p.upd == upd) ? { upd: p.upd, bytes: p.bytes, speed: p.speed, st } : { upd, bytes: j.bytes_done, speed, st };
			push(out, st);
		}
	}
	return out;
}
function live() {
	let now = time(), prev = readjson(PREV) ?? {}, next = {};
	if (type(prev) != 'object') prev = {};
	let sess = sessions(prev, next, now), asleep = disk_asleep();
	// a sleeping disk is never woken for this (a running backup keeps it awake anyway)
	let win = asleep ? [] : windows_status(prev, next, now);
	fs.writefile(PREV + '.tmp', sprintf('%J', next)); fs.rename(PREV + '.tmp', PREV);
	let rep = readjson('/tmp/a1470-backups.json') ?? {}, active = [], last = {};
	for (let s in sess) if (s.bundle) push(active, { computer: s.bundle, os: 'mac', user: s.user, started: s.since, address: s.address,
		bytes: s.rx, speed: s.speed, percent: null, seconds_left: null, pid: s.pid });
	for (let w in win) {
		if (!w.running) continue;
		let ss = null;
		for (let s in sess) if (s.user == w.user && (s.pc == w.computer || (!s.bundle && !s.pc && s.os != 'mac'))) ss = s;
		push(active, { computer: w.computer, os: 'windows', user: w.user, started: w.started, address: ss?.address,
			bytes: w.bytes_done, bytes_total: w.bytes_total, speed: w.speed, net_speed: ss?.speed, percent: w.percent,
			seconds_left: w.seconds_left, phase: w.phase, pid: ss?.pid });
	}
	// last finished backup per computer: the Backups report, newer Windows status files win
	for (let b in (rep.backups ?? [])) {
		if (!b.last_backup && !(b.snapshots > 0)) continue;
		last[b.user + '/' + b.computer] = { computer: b.computer, os: b.os ?? 'mac', user: b.user, time: b.last_backup ?? b.changed, state: b.state };
	}
	for (let w in win) {
		let k = w.user + '/' + w.computer;
		// the app's end-of-backup file also carries the time of a backup that failed: only "ok" counts
		if (w.last_backup && (!w.result || w.result == 'ok') && (!last[k] || w.last_backup > last[k].time))
			last[k] = { computer: w.computer, os: 'windows', user: w.user, time: w.last_backup, state: 'complete' };
	}
	let lastl = sort(values(last), (a, b) => (b.time ?? 0) - (a.time ?? 0));
	let comps = {};
	for (let s in sess) comps[s.address ?? s.pid] = true;
	// data and speed are measured when the kernel counts bytes per connection (conntrack accounting)
	let measured = trim(fs.readfile('/proc/sys/net/netfilter/nf_conntrack_acct') ?? '0') == '1';
	return { time: now, asleep, measured, sessions: sess, active, last: lastl,
		counts: { sessions: length(sess), computers: length(keys(comps)), active: length(active) },
		windows: win };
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
				accounts: accounts(readjson('/tmp/a1470-backups.json')),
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
		args: { name: 'name', password: 'password', kind: 'backup', mode: 'several' },
		call: function(req) {
			let a = req.args, kind = a.kind ?? 'backup', mode = a.mode ?? 'several';
			if (!valid_user(a.name)) return { ok: false, message: 'Name: lower-case letters, digits, - and _ (max 31), starting with a letter' };
			if (!valid_pw(a.password)) return { ok: false, message: 'Password: 8 to 128 characters' };
			if (!(kind in [ 'backup', 'scans' ])) return { ok: false, message: 'Type: backups or Scans only' };
			if (!(mode in [ 'one', 'several' ])) return { ok: false, message: 'Computers: one or several' };
			return run_stdin('/usr/sbin/a1470-tmuser add ' + a.name + ' ' + kind + ' ' + mode, a.password);
		}
	},
	// Edit: any of new name (needs a new password: the computers sign in again), new
	// password, notes, one/several computers, release the kept computer, own space limit (-1 = as for
	// all users). Applied in that order; the first failure stops and says what was saved before it.
	user_edit: {
		args: { name: 'name', new_name: '', password: '', note: '', mode: '', unlock: false, gb: 0 },
		call: function(req) {
			let a = req.args, n = a.name, done = [];
			let fail = (r) => ({ ok: false, name: n, message: (length(done) ? 'Saved: ' + join(', ', done) + '. Not saved: ' : '') + replace(r.message ?? r.out ?? 'the change failed', /^error: /, '') });
			if (!valid_user(n)) return { ok: false, message: 'Unknown user' };
			if (a.new_name != null && a.new_name !== '' && a.new_name != n) {
				if (!valid_user(a.new_name)) return { ok: false, message: 'New name: lower-case letters, digits, - and _ (max 31), starting with a letter' };
				if (!valid_pw(a.password)) return { ok: false, message: 'Renaming needs a new password (8 to 128 characters): the computers sign in again with the new name.' };
				let r = run_stdin('/usr/sbin/a1470-tmuser rename ' + n + ' ' + a.new_name, a.password);
				if (!r.ok) return fail(r);
				n = a.new_name; push(done, 'new name and password');
			} else if (a.password != null && a.password !== '') {
				if (!valid_pw(a.password)) return { ok: false, message: 'Password: 8 to 128 characters' };
				let r = run_stdin('/usr/sbin/a1470-tmuser passwd ' + n, a.password);
				if (!r.ok) return fail(r);
				push(done, 'password');
			}
			if (a.note != null) {
				if (type(a.note) != 'string' || length(a.note) > 200) return fail({ message: 'Notes: at most 200 characters' });
				let r = run_stdin('/usr/sbin/a1470-tmuser note ' + n, replace(a.note, /[\r\n\t]+/g, ' '));
				if (!r.ok) return fail(r);
				push(done, 'notes');
			}
			if (a.mode != null && a.mode !== '') {
				if (!(a.mode in [ 'one', 'several' ])) return fail({ message: 'Computers: one or several' });
				let r = sh('/usr/sbin/a1470-tmuser mode ' + n + ' ' + a.mode + ' 2>&1');
				if (r.rc != 0) return fail(r);
				if (r.out != 'unchanged') push(done, 'computers');
			}
			if (a.unlock === true) {
				let r = sh('/usr/sbin/a1470-tmuser unlock ' + n + ' 2>&1');
				if (r.rc != 0) return fail(r);
				push(done, 'computer released');
			}
			if (a.gb != null) {
				let g = +a.gb;
				if (type(g) != 'int' || g < -1 || g > 100000) return fail({ message: 'Limit: whole GB, 0 = no limit' });
				let r = sh('/usr/sbin/a1470-tmuser ulimit ' + n + ' ' + (g < 0 ? 'all' : g) + ' 2>&1');
				if (r.rc != 0) return fail(r);
				push(done, 'space limit');
			}
			return { ok: true, name: n, message: length(done) ? 'Saved: ' + join(', ', done) + '.' : 'Nothing changed.' };
		}
	},
	user_enable: {
		args: { name: 'name', enabled: true },
		call: function(req) {
			let a = req.args;
			if (!valid_user(a.name)) return { ok: false, message: 'Unknown user' };
			let r = sh('/usr/sbin/a1470-tmuser ' + (a.enabled === false ? 'disable ' : 'enable ') + a.name + ' 2>&1');
			return { ok: r.rc == 0, message: replace(r.out, /^error: /, '') };
		}
	},
	live: { call: function() { return live(); } },
	// Advanced > Sessions: end one computer's connection (its smbd process). The computer may connect
	// again by itself; to keep it out, disable the user.
	session_close: {
		args: { pid: 0 },
		call: function(req) {
			let p = +req.args.pid;
			if (type(p) != 'int' || p < 2) return { ok: false, message: 'Unknown session' };
			if (substr(trim(fs.readfile('/proc/' + p + '/comm') ?? ''), 0, 5) != 'smbd[') return { ok: false, message: 'This session has ended already.' };
			let who = null;
			for (let s in sessions(readjson(PREV) ?? {}, {}, time())) if (s.pid == p) who = s;
			system([ '/bin/kill', '-TERM', '' + p ]);
			system([ '/usr/sbin/oc-event', sprintf('Admin disconnected %s (%s)', who?.user ?? 'a computer', who?.address ?? 'unknown address') ]);
			return { ok: true, message: 'Disconnected.' };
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
