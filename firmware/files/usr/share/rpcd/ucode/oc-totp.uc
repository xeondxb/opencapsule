// OpenCapsule two-factor sign-in (Phase 3 item 2, build 12b), ubus object "oc-totp".
// TOTP per RFC 6238 (HMAC-SHA1, 30 s, 6 digits), the kind every authenticator app uses.
//   status                    { enabled, recovery_left }
//   begin                     new secret (pending until confirmed): { secret (base32), uri }
//   confirm { code }          switches on when the code from the app is right; returns 10 recovery codes once
//   off { code }              switches off; needs a current code or a recovery code
//   verify { code }           used by the sign-in (LuCI dispatcher, local call): { required, ok }
// Secrets only in /etc/oc/secrets (flash, 0600), never on the disk or in logs; recovery codes stored as
// SHA-1 hashes and each works once. Wrong codes: at most 5 in 5 minutes, then sign-in waits 5 minutes.
// A code that was used once is not accepted again (replay). The long reset wipes everything (oc-reset).
'use strict';
import * as fs from 'fs';
import { sha1 } from 'digest';
import { cursor } from 'uci';

const D = '/etc/oc/secrets', SEC = D + '/totp', PEND = D + '/totp.pending', REC = D + '/totp.recovery';
const LAST = D + '/totp.last', FAIL = '/tmp/oc-totp.fail';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function hex2bin(h) { let s = ''; for (let i = 0; i < length(h); i += 2) s += chr(hex(substr(h, i, 2))); return s; }
function hmac_sha1(key, msg) {
	if (length(key) > 64) key = hex2bin(sha1(key));
	while (length(key) < 64) key += chr(0);
	let ik = '', ok = '';
	for (let i = 0; i < 64; i++) { ik += chr(ord(key, i) ^ 0x36); ok += chr(ord(key, i) ^ 0x5c); }
	return hex2bin(sha1(ok + hex2bin(sha1(ik + msg))));
}
function b32dec(s) {
	let bits = 0, val = 0, out = '';
	for (let c in split(uc(replace(s, /[ =]/g, '')), '')) {
		let v = index(B32, c); if (v < 0) return null;
		val = ((val << 5) | v) & 0xffff; bits += 5;
		if (bits >= 8) { bits -= 8; out += chr((val >> bits) & 0xff); }
	}
	return out;
}
function b32enc(b) {
	let bits = 0, val = 0, out = '';
	for (let i = 0; i < length(b); i++) {
		val = ((val << 8) | ord(b, i)) & 0xffff; bits += 8;
		while (bits >= 5) { bits -= 5; out += substr(B32, (val >> bits) & 31, 1); }
	}
	if (bits > 0) out += substr(B32, (val << (5 - bits)) & 31, 1);
	return out;
}
function totp(key, counter) {
	let msg = '';
	for (let i = 7; i >= 0; i--) msg += chr((counter >> (i * 8)) & 0xff);
	let h = hmac_sha1(key, msg), o = ord(h, 19) & 0x0f;
	let n = ((ord(h, o) & 0x7f) << 24) | (ord(h, o + 1) << 16) | (ord(h, o + 2) << 8) | ord(h, o + 3);
	return sprintf('%06d', n % 1000000);
}
function rnd(n) { let f = fs.open('/dev/urandom', 'r'); let b = f.read(n); f.close(); return b; }
function wr(p, s) { fs.mkdir(D, 0o700); let f = fs.open(p, 'w', 0o600); f.write(s); f.close(); fs.chmod(p, 0o600); }
function rd(p) { return trim(fs.readfile(p) ?? ''); }
function enabled() { return cursor().get('opencapsule', 'totp', 'enabled') == '1' && length(rd(SEC)) > 0; }
function set_enabled(on) {
	let u = cursor();
	if (!u.get('opencapsule', 'totp')) u.set('opencapsule', 'totp', 'totp');
	u.set('opencapsule', 'totp', 'enabled', on ? '1' : '0'); u.commit('opencapsule');
	system('/usr/sbin/a1470-sshguard >/dev/null 2>&1');   // SSH password login follows (off while on)
}
// matching time step within +-1 step (clock drift), not used before; returns the step or null
function check_code(secret_b32, code, record) {
	if (!match(code ?? '', /^[0-9]{6}$/)) return null;
	let key = b32dec(secret_b32); if (!key) return null;
	let now = int(time() / 30), last = +(rd(LAST) || 0);
	for (let d in [ 0, -1, 1 ]) {
		let c = now + d;
		if (c > last && totp(key, c) == code) { if (record) wr(LAST, '' + c); return c; }
	}
	return null;
}
function use_recovery(code) {
	let c = lc(replace(code ?? '', /[^0-9A-Za-z]/g, ''));
	if (length(c) != 10) return false;
	let h = sha1(c), lines = filter(split(rd(REC), '\n'), length);
	let i = index(lines, h); if (i < 0) return false;
	splice(lines, i, 1); wr(REC, join('\n', lines) + '\n');
	return true;
}
function fails() { let f = filter(split(rd(FAIL), '\n'), (t) => +t > time() - 300); return f; }

return { 'oc-totp': {
	status: { call: function() { return { enabled: enabled(), recovery_left: length(filter(split(rd(REC), '\n'), length)) }; } },
	begin: {
		call: function() {
			let s = b32enc(rnd(20)); wr(PEND, s);
			let host = rd('/proc/sys/kernel/hostname') || 'OpenCapsule';
			return { secret: s, uri: sprintf('otpauth://totp/OpenCapsule:%s?secret=%s&issuer=OpenCapsule&digits=6&period=30', host, s) };
		}
	},
	confirm: {
		args: { code: '' },
		call: function(req) {
			let p = rd(PEND); if (!p) return { ok: false, message: 'Start again: no new secret is waiting.' };
			if (check_code(p, req.args.code, true) == null) return { ok: false, message: 'The code is not right. Check the clock of the phone and of the box, then try the newest code.' };
			wr(SEC, p); fs.unlink(PEND);
			let codes = [], hashes = [];
			for (let i = 0; i < 10; i++) {
				let c = lc(substr(b32enc(rnd(8)), 0, 10)); push(codes, substr(c, 0, 5) + '-' + substr(c, 5));
				push(hashes, sha1(c));
			}
			wr(REC, join('\n', hashes) + '\n');
			set_enabled(true);
			system("/usr/sbin/oc-event 'Two-factor sign-in switched on'");
			return { ok: true, recovery: codes };
		}
	},
	off: {
		args: { code: '' },
		call: function(req) {
			if (!enabled()) return { ok: true };
			if (check_code(rd(SEC), req.args.code, true) == null && !use_recovery(req.args.code))
				return { ok: false, message: 'Enter a current code from the app (or a recovery code) to switch it off.' };
			set_enabled(false); fs.unlink(SEC); fs.unlink(REC); fs.unlink(LAST);
			system("/usr/sbin/oc-event 'Two-factor sign-in switched off'");
			return { ok: true };
		}
	},
	verify: {
		args: { code: '' },
		call: function(req) {
			if (!enabled()) return { required: false, ok: true };
			let f = fails();
			if (length(f) >= 5) return { required: true, ok: false, wait: true };
			let code = trim(req.args.code ?? '');
			if (check_code(rd(SEC), code, true) != null) return { required: true, ok: true };
			if (use_recovery(code)) { system("/usr/sbin/oc-event 'Signed in with a recovery code'"); return { required: true, ok: true, recovery: true }; }
			push(f, '' + time()); fs.writefile(FAIL, join('\n', f) + '\n');
			if (length(f) >= 5) system("/usr/sbin/oc-event 'Sign-in: 5 wrong codes, waiting 5 minutes'");
			return { required: true, ok: false };
		}
	}
} };
