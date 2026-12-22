// rpcd backend for the OpenCapsule "Disks" page (Phase 2): disk detection, the backup-disk
// wizard and USB formatting. ubus object "oc-disk". All erasing is done by /usr/sbin/oc-disk,
// which checks everything again (disk id, typed drive name, nothing in use, kind of disk).
'use strict';
import * as fs from 'fs';

function rd(p) { return trim(fs.readfile(p) ?? ''); }
function readjson(p) { let t = fs.readfile(p); return t ? json(t) : null; }
function q(s) { return "'" + replace('' + s, "'", "'\\''") + "'"; }
function sh(cmd) {
	let p = fs.popen(cmd);
	if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: trim(out ?? ''), rc };
}

// block info: /dev/sda1: UUID="…" LABEL="tcdata" VERSION="1.0" TYPE="ext4"
function blockinfo() {
	let r = {};
	for (let l in split(sh('block info 2>/dev/null').out, '\n')) {
		let m = match(l, /^\/dev\/([a-z0-9]+):(.*)$/);
		if (!m) continue;
		let e = {};
		for (let kv in match(m[2], /([A-Z_]+)="([^"]*)"/g) ?? []) e[lc(kv[1])] = kv[2];
		r[m[1]] = e;
	}
	return r;
}

function disks() {
	let bi = blockinfo(), mounts = fs.readfile('/proc/mounts') ?? '', swaps = fs.readfile('/proc/swaps') ?? '';
	let res = [];
	for (let d in sort(fs.lsdir('/sys/block') ?? [])) {
		if (!match(d, /^sd[a-z]$/)) continue;
		let path = fs.readlink('/sys/block/' + d) ?? '';
		let tr = match(path, /\/usb/) ? 'usb' : (match(path, /\/ata/) ? 'ata' : 'other');
		let e = { dev: d, transport: tr, bytes: +rd(`/sys/block/${d}/size`) * 512,
		          name: sh('/usr/sbin/oc-disk name ' + d).out, id: sh('/usr/sbin/oc-disk id ' + d).out,
		          vendor: rd(`/sys/block/${d}/device/vendor`), parts: [], in_use: false };
		for (let p in sort(fs.lsdir('/sys/block/' + d) ?? [])) {
			if (!match(p, regexp('^' + d + '[0-9]+$'))) continue;
			let i = bi[p] ?? {}, mp = match(mounts, regexp('(^|\n)/dev/' + p + ' ([^ ]+) '));
			let part = { dev: p, bytes: +rd(`/sys/block/${d}/${p}/size`) * 512, label: i.label, type: i.type,
			             mount: mp ? mp[2] : null, swap: index(swaps, '/dev/' + p + ' ') >= 0 };
			if (part.mount || part.swap) e.in_use = true;
			push(e.parts, part);
		}
		let whole = bi[d];   // a file system written straight onto the disk, no partition table
		if (whole) e.whole = { label: whole.label, type: whole.type };
		let labels = map(e.parts, (p) => p.label);
		if (tr == 'ata') {
			if ('tcdata' in labels) {
				e.kind = 'known';
				e.layout = ('ocsys' in labels) ? 'full' : 'old';
			} else if (!length(e.parts) && !whole) e.kind = 'blank';
			else e.kind = 'foreign';
			// WD Red without "Plus"/"Pro" (EFAX) is SMR: slow for large rewrites (roadmap Phase 2, item 2)
			e.smr = !!match(e.name, /WD[0-9]+EFAX/);
		} else {
			e.kind = (('tcdata' in labels) || ('ocsys' in labels)) ? 'backup-layout' : 'usb';
		}
		push(res, e);
	}
	return res;
}

const methods = {
	list: {
		call: function() {
			return { disks: disks(), job: readjson('/tmp/oc-disk-job.json'),
			         swap: rd('/proc/swaps'), swap_wanted: sh('uci -q get opencapsule.disk.swap').out != '0',
			         sleep: readjson('/tmp/oc-diskidle.json'), memcheck_failed: !!fs.access('/tmp/a1470-memcheck-failed') };
		}
	},
	job: {
		call: function() { return readjson('/tmp/oc-disk-job.json') ?? { state: 'none' }; }
	},
	prepare: {
		args: { dev: '', id: '', name: '', swap: true, sysgb: 32 },
		call: function(req) {
			let a = req.args;
			if (!match(a.dev ?? '', /^sd[a-z]$/) || !match(a.id ?? '', /^[0-9a-f]{16}$/) || type(a.name) != 'string' ||
			    length(a.name) > 64 || type(+a.sysgb) != 'int')
				return { ok: false, message: 'Bad request' };
			let r = sh('/usr/sbin/oc-disk prepare ' + a.dev + ' ' + a.id + ' ' + q(a.name) + ' ' + (a.swap ? 1 : 0) + ' ' + (+a.sysgb) + ' 2>&1');
			return { ok: r.rc == 0, message: replace(r.out, /^error: /, '') };
		}
	},
	usb_format: {
		args: { dev: '', id: '', name: '', fs: '', label: '' },
		call: function(req) {
			let a = req.args;
			if (!match(a.dev ?? '', /^sd[a-z]$/) || !match(a.id ?? '', /^[0-9a-f]{16}$/) || type(a.name) != 'string' ||
			    length(a.name) > 64 || !(a.fs in ['fat32', 'exfat', 'ext4']) || !match(a.label ?? '', /^[A-Za-z0-9_-]{1,16}$/))
				return { ok: false, message: 'Bad request' };
			let r = sh('/usr/sbin/oc-disk usbformat ' + a.dev + ' ' + a.id + ' ' + q(a.name) + ' ' + a.fs + ' ' + a.label + ' 2>&1');
			return { ok: r.rc == 0, message: replace(r.out, /^error: /, '') };
		}
	}
};

return { 'oc-disk': methods };
