// Builds one e-mail with a scan attached (MIME, base64), for oc-mail. Run: ucode mailbuild.uc FROM TO FILE [SUBJECT]
// Writes the message to stdout (piped into msmtp). Never contains a password.
import * as fs from 'fs';
let from = ARGV[0], to = ARGV[1], file = ARGV[2];
let name = replace(file, /^.*\//, '');
let data = fs.readfile(file);
let b = 'oc-' + sprintf('%08x%08x', time(), length(data));
let mime = match(name, /\.pdf$/i) ? 'application/pdf' : match(name, /\.jpe?g$/i) ? 'image/jpeg' : match(name, /\.png$/i) ? 'image/png' : match(name, /\.tiff?$/i) ? 'image/tiff' : 'application/octet-stream';
let safe = replace(name, /["\r\n\\]/g, '_');
let enc = b64enc(data), lines = [];
for (let i = 0; i < length(enc); i += 76) push(lines, substr(enc, i, 76));
print(join('\r\n', [
	'From: OpenCapsule <' + from + '>', 'To: <' + to + '>', 'Subject: ' + (ARGV[3] ? ARGV[3] : 'New scan: ' + safe),   // ARGV[3]: only from oc-mail itself
	'Date: ' + replace(trim(fs.popen('date -R').read('all')), /\n/g, ''), 'MIME-Version: 1.0',
	'Content-Type: multipart/mixed; boundary="' + b + '"', '', '--' + b,
	'Content-Type: text/plain; charset=utf-8', '', 'A new scan arrived on your OpenCapsule box: ' + safe, '',
	'--' + b, 'Content-Type: ' + mime + '; name="' + safe + '"', 'Content-Transfer-Encoding: base64',
	'Content-Disposition: attachment; filename="' + safe + '"', '', join('\r\n', lines), '--' + b + '--', '' ]));
