// rpcd backend for the OpenCapsule "Logs" page (Phase 2). ubus object "oc-log".
// Three places: key events on the flash (/etc/oc/events.log), today's log in memory (logread),
// older logs on the disk's system area (/mnt/ocsys/logs). Downloads go through cgi-download,
// which only serves the paths this ACL allows (oc-features.json).
'use strict';
import * as fs from 'fs';

function sh(cmd) {
	let p = fs.popen(cmd);
	if (!p) return { out: '', rc: -1 };
	let out = p.read('all'); let rc = p.close();
	return { out: out ?? '', rc };
}
const DIR = '/mnt/ocsys/logs';

const methods = {
	events: {
		call: function() {
			let l = filter(split(fs.readfile('/etc/oc/events.log') ?? '', '\n'), length);
			return { events: reverse(l) };
		}
	},
	today: {
		args: { lines: 0 },
		call: function(req) {
			let n = +req.args.lines; if (type(n) != 'int' || n < 1 || n > 5000) n = 1000;
			return { text: sh('logread | tail -n ' + n).out };
		}
	},
	files: {
		call: function() {
			let mounted = index(fs.readfile('/proc/mounts') ?? '', ' /mnt/ocsys ') >= 0, r = [];
			for (let f in sort(fs.lsdir(DIR) ?? [])) {
				if (!match(f, /^system\.log(\.[1-9])?$/)) continue;
				let st = fs.stat(DIR + '/' + f);
				push(r, { name: f, size: st?.size, mtime: st?.mtime });
			}
			return { mounted, files: r };
		}
	},
	// writes today's log to /tmp for a download; "save" copies it onto the disk now
	prepare: {
		args: { what: '' },
		call: function(req) {
			if (req.args.what == 'today') {
				sh('logread > /tmp/oc-log-today.txt');
				return { ok: true, path: '/tmp/oc-log-today.txt' };
			}
			if (req.args.what == 'save') {
				let r = sh('/usr/sbin/oc-logsave force 2>&1');
				return { ok: r.rc == 0 };
			}
			return { ok: false };
		}
	}
};

return { 'oc-log': methods };
