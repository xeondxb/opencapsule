// rpcd backend for the OpenCapsule pages (OpenCapsule, build 9).
// ubus object "oc". Settings themselves are written by the pages through LuCI's uci API
// (so network changes get LuCI's confirm-or-roll-back); this object reads status and runs
// the small OpenCapsule tools.
'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';
import zoneinfo from 'luci.zoneinfo';

const PORTS = [ 'lan1', 'lan2', 'lan3', 'wan' ];
const PORT_LABEL = { lan1: 'Port 1', lan2: 'Port 2', lan3: 'Port 3', wan: 'Port 4 (was WAN)' };
const FAN_MIN = 57, SLEEP_MIN_MIN = 10;

function readjson(p) { let t = fs.readfile(p); return t ? json(t) : null; }
function rd(p) { return trim(fs.readfile(p) ?? ''); }
function sh(cmd) {
	let p = fs.popen(cmd);
	if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: trim(out ?? ''), rc };
}

function bridge_dev(u) {
	let d = null;
	u.foreach('network', 'device', (s) => { if (s.name == 'br-lan') d = s; });
	return d;
}
function port_cfg(u, name) {
	let d = null;
	u.foreach('network', 'device', (s) => { if (s.name == name) d = s; });
	return d;
}

function map_bytes(s) { let r = []; for (let i = 0; i < length(s); i++) push(r, sprintf('%02x', ord(s, i))); return r; }

// MAC -> port, from the bridge's forwarding table (/sys/class/net/br-lan/brforward)
function fdb() {
	let byno = {};
	for (let p in PORTS) { let n = rd(`/sys/class/net/br-lan/brif/${p}/port_no`); if (n != '') byno[hex(n)] = p; }
	let raw = fs.readfile('/sys/class/net/br-lan/brforward') ?? '', tbl = {};
	for (let o = 0; o + 16 <= length(raw); o += 16) {
		let mac = join(':', map_bytes(substr(raw, o, 6)));
		let no = ord(raw, o + 6) | (ord(raw, o + 12) << 8);
		if (byno[no]) tbl[mac] = byno[no];
	}
	return tbl;
}

// ports carrying a web admin (HTTPS) connection right now: these may not be switched off
function admin_ports() {
	let ips = {}, arp = {}, res = {};
	for (let l in split(sh('netstat -tn 2>/dev/null').out, '\n')) {
		let f = split(replace(trim(l), /\s+/g, ' '), ' ');
		if (length(f) >= 6 && f[5] == 'ESTABLISHED' && match(f[3], /:443$/)) ips[replace(f[4], /:[0-9]+$/, '')] = true;
	}
	for (let l in split(fs.readfile('/proc/net/arp') ?? '', '\n')) {
		let f = split(replace(trim(l), /\s+/g, ' '), ' ');
		if (length(f) >= 4) arp[f[0]] = lc(f[3]);
	}
	let fd = fdb();
	for (let ip in keys(ips)) { let p = fd[arp[ip]]; if (p) res[p] = true; }
	return res;
}

function lan_addrs() {
	let r = [];
	for (let l in split(sh('ip -4 addr show dev br-lan').out, '\n')) {
		let m = match(l, /inet ([0-9.]+\/[0-9]+)/); if (m) push(r, m[1]);
	}
	return r;
}

// Phase 2: what the Overview says when the backup disk is not mounted: no disk inside, a new
// empty disk, a disk from another system, or the disk wizard is running (Disks page)
function disk_setup(mounts) {
	if (fs.access('/tmp/oc-disk-job.pid')) return 'preparing';
	if (index(mounts, ' /mnt/tcdata ') >= 0) return 'ready';
	let dev = null;
	for (let d in fs.lsdir('/sys/block') ?? []) if (match(d, /^sd[a-z]$/) && match(fs.readlink('/sys/block/' + d) ?? '', /\/ata/)) dev = d;
	if (!dev) return 'none';
	let bi = sh('block info 2>/dev/null').out;
	if (match(bi, regexp('(^|\n)/dev/' + dev + '[0-9]+:[^\n]*LABEL="tcdata"'))) return 'known';
	let parts = filter(fs.lsdir('/sys/block/' + dev) ?? [], (p) => match(p, regexp('^' + dev + '[0-9]+$')));
	if (!length(parts) && !match(bi, regexp('(^|\n)/dev/' + dev + ':'))) return 'blank';
	return 'foreign';
}

function changed_defaults() {
	let u = cursor(), c = [];
	if (u.get('network', 'lan', 'proto') != 'dhcp') push(c, { page: 'network', what: 'Address is not taken from the router' });
	let br = bridge_dev(u), ports = br?.ports ?? [];
	for (let p in PORTS) {
		if (!(p in ports)) push(c, { page: 'network', what: PORT_LABEL[p] + ' is switched off' });
		if (port_cfg(u, p)?.speed) push(c, { page: 'network', what: PORT_LABEL[p] + ' has a fixed speed' });
	}
	if ((u.get('opencapsule', 'net', 'fallback') ?? '192.168.254.1/24') != '192.168.254.1/24') push(c, { page: 'network', what: 'Fallback address changed' });
	if ((u.get('opencapsule', 'hw', 'fan_mode') ?? 'auto') != 'auto') push(c, { page: 'hardware', what: 'Fan runs at a fixed minimum' });
	if ((u.get('opencapsule', 'hw', 'light') ?? 'normal') != 'normal') push(c, { page: 'hardware', what: 'Status light stays dark while all is fine' });
	if (u.get('opencapsule', 'time', 'router') == '0') push(c, { page: 'time', what: 'Router time is off' });
	if (u.get('opencapsule', 'time', 'browser') == '0') push(c, { page: 'time', what: 'Browser time check is off' });
	if (u.get('opencapsule', 'time', 'internet') == '1') push(c, { page: 'time', what: 'Internet time is on (the box contacts time servers)' });
	let sg = u.get('opencapsule', 'smb', 'signing') ?? 'off';
	if (sg != 'off') push(c, { url: 'admin/backups', what: sg == 'on' ? 'SMB signing is on (slower backups)' : 'SMB signing is on when the Mac asks (auto)' });
	if (fs.access('/etc/opencapsule/cert-custom')) push(c, { page: 'certificate', what: 'Your own certificate is in use' });
	return c;
}

function usb_devices() {
	let r = [];
	for (let d in (fs.lsdir('/sys/bus/usb/devices') ?? [])) {
		let b = `/sys/bus/usb/devices/${d}`;
		if (!fs.access(b + '/idVendor') || match(d, /^usb/)) continue;
		push(r, { id: d, vendor: rd(b + '/idVendor'), product_id: rd(b + '/idProduct'),
		          name: trim(rd(b + '/manufacturer') + ' ' + rd(b + '/product')), speed: rd(b + '/speed') });
	}
	let disks = [];
	for (let s in (fs.lsdir('/sys/block') ?? [])) {
		if (!match(s, /^sd/)) continue;
		let link = fs.readlink(`/sys/block/${s}`) ?? '';
		if (index(link, '/usb') >= 0) push(disks, { dev: s, size_mb: int(+rd(`/sys/block/${s}/size`) / 2048) });
	}
	return { controller: fs.access('/sys/bus/usb') ? true : false, devices: r, disks };
}


// --- network changes (validated here, applied by oc-netapply with automatic roll-back) ---
function ip4(a) {
	let m = match(a ?? '', /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/);
	if (!m) return false;
	for (let i = 1; i <= 4; i++) if (+m[i] > 255) return false;
	return true;
}
function cidr(a) { let m = match(a ?? '', /^([0-9.]+)\/([0-9]{1,2})$/); return m && ip4(m[1]) && +m[2] >= 8 && +m[2] <= 30; }
function pending() { return fs.access('/tmp/oc-net-pending'); }
function save_prev() {
	fs.mkdir('/tmp/oc-net-prev');
	for (let c in [ 'network', 'dhcp' ]) fs.writefile(`/tmp/oc-net-prev/${c}`, fs.readfile(`/etc/config/${c}`) ?? '');
}
function start_apply() { system('/usr/sbin/oc-netapply start'); return { ok: true, pending: true, wait: 90 }; }

const methods = {
	net_apply: {
		args: { mode: '', ipaddr: '', gateway: '', dns: '', fallback: '' },
		call: function(req) {
			let a = req.args, u = cursor();
			if (pending()) return { ok: false, message: 'Confirm or wait for the previous network change first' };
			if (!(a.mode in [ 'dhcp', 'static', 'standalone' ])) return { ok: false, message: 'Unknown address mode' };
			if (a.fallback && !cidr(a.fallback)) return { ok: false, message: 'Fallback address: use the form 192.168.254.1/24' };
			if (a.mode != 'dhcp' && !cidr(a.ipaddr)) return { ok: false, message: 'Address: use the form 192.168.1.20/24' };
			if (a.mode == 'static' && a.gateway && !ip4(a.gateway)) return { ok: false, message: 'Router address is not valid' };
			let dns = filter(split(a.dns ?? '', /[ ,]+/), length);
			for (let d in dns) if (!ip4(d)) return { ok: false, message: 'DNS server ' + d + ' is not valid' };
			save_prev();
			u.set('network', 'lan', 'proto', a.mode == 'dhcp' ? 'dhcp' : 'static');
			for (let o in [ 'ipaddr', 'netmask', 'gateway', 'dns' ]) u.delete('network', 'lan', o);
			if (a.mode != 'dhcp') {
				u.set('network', 'lan', 'ipaddr', a.ipaddr);
				if (a.mode == 'static' && a.gateway) u.set('network', 'lan', 'gateway', a.gateway);
				if (a.mode == 'static' && length(dns)) u.set('network', 'lan', 'dns', dns);
			}
			u.set('dhcp', 'lan', 'ignore', a.mode == 'standalone' ? '0' : '1');
			u.set('dhcp', 'lan', 'force', '0');      // never hand out addresses if another DHCP server answers
			u.set('dhcp', 'lan', 'start', '100'); u.set('dhcp', 'lan', 'limit', '50');
			if (a.fallback) u.set('opencapsule', 'net', 'fallback', a.fallback);
			u.commit('network'); u.commit('dhcp'); u.commit('opencapsule');
			return start_apply();
		}
	},
	ports_apply: {
		args: { ports: {} },
		call: function(req) {
			let want = req.args.ports, u = cursor(), adm = admin_ports(), on = [];
			if (pending()) return { ok: false, message: 'Confirm or wait for the previous network change first' };
			if (type(want) != 'object') return { ok: false, message: 'No port settings' };
			for (let p in PORTS) {
				let w = want[p] ?? {};
				if (w.enabled === false && adm[p]) return { ok: false, message: PORT_LABEL[p] + ' carries your connection to this page and stays on' };
				if (w.enabled !== false) push(on, p);
				if (w.speed != null && !(+w.speed in [ 10, 100, 1000 ])) return { ok: false, message: 'Speed must be automatic, 10, 100 or 1000' };
			}
			if (!length(on)) return { ok: false, message: 'At least one port must stay on' };
			save_prev();
			let br = null;
			u.foreach('network', 'device', (s) => { if (s.name == 'br-lan') br = s['.name']; });
			u.set('network', br, 'ports', on);
			for (let p in PORTS) {
				let sec = null, sp = (want[p] ?? {}).speed;
				u.foreach('network', 'device', (s) => { if (s.name == p) sec = s['.name']; });
				if (sp == null) { if (sec) { u.delete('network', sec, 'speed'); u.delete('network', sec, 'duplex'); } continue; }
				if (!sec) { sec = u.add('network', 'device'); u.set('network', sec, 'name', p); }
				u.set('network', sec, 'speed', '' + sp); u.set('network', sec, 'duplex', '1');
			}
			u.commit('network');
			return start_apply();
		}
	},
	net_pending: {
		call: function() {
			let d = +rd('/tmp/oc-net-pending');
			return { pending: pending(), seconds_left: pending() ? max(0, d - time()) : 0, result: readjson('/tmp/oc-net-result.json'), addrs: lan_addrs() };
		}
	},
	net_confirm: {
		call: function() { return { ok: system('/usr/sbin/oc-netapply confirm') == 0 }; }
	},
	hw_set: {
		args: { fan_mode: '', fan_level: 0, light: '' },
		call: function(req) {
			let a = req.args, u = cursor();
			// a field left out keeps its current value
			a.fan_mode ??= u.get('opencapsule', 'hw', 'fan_mode') ?? 'auto';
			a.fan_level ??= u.get('opencapsule', 'hw', 'fan_level') ?? 120;
			a.light ??= u.get('opencapsule', 'hw', 'light') ?? 'normal';
			let lv = +a.fan_level;
			if (!(a.fan_mode in [ 'auto', 'fixed' ])) return { ok: false, message: 'Unknown fan mode' };
			if (type(lv) != 'int' || lv < FAN_MIN || lv > 255) return { ok: false, message: sprintf('Fixed speed must be %d to 255', FAN_MIN) };
			if (!(a.light in [ 'normal', 'off' ])) return { ok: false, message: 'Unknown light setting' };
			u.set('opencapsule', 'hw', 'fan_mode', a.fan_mode); u.set('opencapsule', 'hw', 'fan_level', '' + lv);
			u.set('opencapsule', 'hw', 'light', a.light); u.commit('opencapsule');
			return { ok: true };
		}
	},
	time_set: {
		args: { router: false, browser: false, internet: false },
		call: function(req) {
			let a = req.args, u = cursor();
			u.set('opencapsule', 'time', 'router', a.router ? '1' : '0');
			u.set('opencapsule', 'time', 'browser', a.browser ? '1' : '0');
			u.set('opencapsule', 'time', 'internet', a.internet ? '1' : '0');
			u.commit('opencapsule');
			return { ok: true };
		}
	},
	overview: {
		call: function() {
			let u = cursor(), mounts = fs.readfile('/proc/mounts') ?? '';
			let df = split(replace(sh('df -k /mnt/tcdata 2>/dev/null | tail -n 1').out, /\s+/g, ' '), ' ');
			return {
				time: time(),
				hostname: rd('/proc/sys/kernel/hostname'),
				build: rd('/etc/opencapsule_build'),
				health: readjson('/tmp/a1470-health.json'),
				memcheck_failed: !!fs.access('/tmp/a1470-memcheck-failed'),
				diskcheck: readjson('/tmp/oc-diskcheck.json'),
				shutdown: readjson('/tmp/oc-shutdown.json'),
				disk: (index(mounts, ' /mnt/tcdata ') >= 0) ? { mounted: true, total_kb: +df[1], used_kb: +df[2], free_kb: +df[3] } : { mounted: false },
				smart: readjson('/tmp/a1470-smart.json'),
				disk_setup: disk_setup(mounts),
				backups: readjson('/tmp/a1470-backups.json'),
				net: { proto: u.get('network', 'lan', 'proto'), addrs: lan_addrs(),
				       fallback: u.get('opencapsule', 'net', 'fallback') ?? '192.168.254.1/24',
				       standalone: u.get('dhcp', 'lan', 'ignore') != '1' },
				timesync: readjson('/tmp/oc-time.json'),
				browser_time: u.get('opencapsule', 'time', 'browser') != '0',
				changed: changed_defaults()
			};
		}
	},
	// dashboard graphs (Phase 3 item 4): rows from /tmp/oc-stats.txt (oc-stats, every 5 minutes),
	// at most about 300 points for the period; columns as in oc-stats, '-' becomes null.
	stats: {
		args: { hours: 24 },
		call: function(req) {
			let h = +(req.args.hours ?? 24); if (!(h >= 1 && h <= 168)) h = 24;
			let since = time() - h * 3600, rows = [];
			for (let l in split(fs.readfile('/tmp/oc-stats.txt') ?? '', '\n')) {
				let f = split(l, ' ');
				if (length(f) < 10 || +f[0] < since) continue;
				push(rows, map(f, (v) => (v == "-" || v == "") ? null : +v));
			}
			let step = int(length(rows) / 300) + 1, out = [];
			for (let i = 0; i < length(rows); i += step) push(out, rows[i]);
			if (length(rows) && out[length(out) - 1] !== rows[length(rows) - 1]) push(out, rows[length(rows) - 1]);
			return { hours: h, cols: [ 'time', 'board_c', 'disk_c', 'fan_rpm', 'load', 'mem_kb', 'used_kb', 'total_kb', 'rx', 'tx' ], rows: out };
		}
	},
	// firmware versions and the way back (Phase 3 item 5): /usr/sbin/oc-firmware
	firmware: { call: function() { return json(sh('/usr/sbin/oc-firmware status').out || '{}'); } },
	firmware_goback: { call: function() { let r = sh('/usr/sbin/oc-firmware goback 2>&1'); return { ok: r.rc == 0, message: replace(r.out, /^oc-firmware: /, '') }; } },
	firmware_unsigned: {
		args: { allow: false },
		call: function(req) { sh('/usr/sbin/oc-firmware unsigned ' + (req.args.allow ? 'on' : 'off')); return { ok: true }; }
	},
	ports: {
		call: function() {
			let u = cursor(), br = bridge_dev(u), members = br?.ports ?? [], adm = admin_ports(), r = [];
			for (let p in PORTS) {
				let b = `/sys/class/net/${p}`, cfg = port_cfg(u, p);
				let carrier = rd(b + '/carrier') == '1';
				push(r, { name: p, label: PORT_LABEL[p], enabled: (p in members), link: carrier,
				          speed: carrier ? +rd(b + '/speed') : null, duplex: carrier ? rd(b + '/duplex') : null,
				          forced_speed: cfg?.speed ? +cfg.speed : null, admin_here: !!adm[p],
				          rx_bytes: +rd(b + '/statistics/rx_bytes'), tx_bytes: +rd(b + '/statistics/tx_bytes') });
			}
			return { ports: r, addrs: lan_addrs() };
		}
	},
	hardware: {
		call: function() {
			return { health: readjson('/tmp/a1470-health.json'), button: readjson('/tmp/oc-button.json'),
			         button_down: !!fs.access('/tmp/oc-button-pressed'), usb: usb_devices(),
			         limits: { fan_min_pwm: FAN_MIN, fan_max_pwm: 255, board_warn_c: 70, board_shutdown_c: 85,
			                   disk_warn_c: 55, disk_shutdown_c: 60, sleep_min_minutes: SLEEP_MIN_MIN } };
		}
	},
	time_status: {
		call: function() {
			return { time: time(), last: readjson('/tmp/oc-time.json'), zone: sh('/usr/sbin/oc-timezone show').out,
			         zones: sort(keys(zoneinfo)),
			         router_ntp: rd('/tmp/oc-router-ntp'), router_gw: rd('/tmp/oc-router-gw'),
			         rtc: sh('/usr/sbin/a1470-rtc show 2>&1').out };
		}
	},
	timezone_set: {
		args: { zone: '' },
		call: function(req) {
			let z = req.args.zone;
			if (type(z) != 'string' || !(z == 'UTC' || zoneinfo[z])) return { ok: false, message: 'Choose a time zone from the list.' };
			let r = sh("/usr/sbin/oc-timezone '" + z + "' 2>&1");
			return r.rc == 0 ? { ok: true } : { ok: false, message: replace(r.out, /^oc-timezone: /, '') };
		}
	},
	set_time: {
		args: { epoch: 0 },
		call: function(req) {
			let e = +req.args.epoch;
			if (type(e) != 'int' || e < 1735689600 || e > 4102444800) return { ok: false, message: 'Time out of range' };
			let r = sh(`date -u -s @${e} >/dev/null 2>&1 && /usr/sbin/a1470-rtc save 2>&1`);
			fs.writefile('/tmp/oc-time.json', sprintf('%J\n', { ok: r.rc == 0, source: 'browser', server: '', time: time() }));
			system(`logger -t opencapsule "time set from the browser, written to the clock chip"`);
			return { ok: r.rc == 0, message: r.out };
		}
	},
	sync_now: {
		call: function() { let r = sh('/usr/sbin/oc-timesync'); return { ok: r.rc == 0, last: readjson('/tmp/oc-time.json') }; }
	},
	cert_info: {
		call: function() { return json(sh('/usr/sbin/oc-cert info').out || '{"ok":false}'); }
	},
	cert_install: {
		call: function() {
			// files uploaded by the page with LuCI's file upload (cgi-upload) to these paths
			let c = '/tmp/oc-upload.crt', k = '/tmp/oc-upload.key';
			if (!fs.access(c) || !fs.access(k)) return { ok: false, message: 'Upload both the certificate and the key first' };
			system(`(sleep 1; /usr/sbin/oc-cert install ${c} ${k}) >/dev/null 2>&1 &`);
			return { ok: true, message: 'applying' };
		}
	},
	cert_reset: {
		call: function() { system('(sleep 1; /usr/sbin/oc-cert reset) >/dev/null 2>&1 &'); return { ok: true, message: 'applying' }; }
	},
	power: {
		args: { action: '' },
		call: function(req) {
			if (req.args.action == 'restart') { system('(sleep 2; reboot) >/dev/null 2>&1 &'); return { ok: true }; }
			if (req.args.action == 'shutdown') { system('/usr/sbin/oc-shutdown >/dev/null 2>&1 &'); return { ok: true }; }
			return { ok: false, message: 'Unknown action' };
		}
	},
	restore: {
		args: { page: '' },
		call: function(req) {
			let p = req.args.page, u = cursor();
			if (p == 'network') { system('/usr/sbin/oc-reset network >/dev/null 2>&1'); return { ok: true }; }
			if (p == 'hardware') { u.set('opencapsule', 'hw', 'fan_mode', 'auto'); u.set('opencapsule', 'hw', 'fan_level', '120'); u.set('opencapsule', 'hw', 'light', 'normal'); }
			else if (p == 'time') { u.set('opencapsule', 'time', 'router', '1'); u.set('opencapsule', 'time', 'browser', '1'); u.set('opencapsule', 'time', 'internet', '0'); }
			else return { ok: false, message: 'Unknown page' };
			u.commit('opencapsule');
			return { ok: true };
		}
	}
};

return { oc: methods };
