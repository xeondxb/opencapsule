#!/usr/bin/env python3
# OpenCapsule changes to LuCI's stock "Flash new firmware" page:
#  - only in Advanced mode (the menu already hides it in Normal mode; this also refuses there);
#  - an "I understand the risks" tick box: Continue stays off until it is ticked AND the image check passed;
#  - never offer "Force upgrade": the image must pass the same check the install uses
#    (sysupgrade --test -> platform_check_image in lib/upgrade/a1470.sh: sizes, squashfs, 32 KiB reservation).
# Run by apply_a1470.sh (step 14). Fails loudly if LuCI's code no longer matches, so a silent no-op cannot ship.
import sys

MARK = '/* OpenCapsule flash page */'
path = sys.argv[1]
s = open(path, encoding='utf-8').read()
OLD_TEXT = "OpenCapsule is an independent hobby project, not affiliated with or endorsed by Apple. Flashing firmware can permanently damage the device; it is provided as is, with no warranty. Keep your own backup of the original firmware and of your data. Tested only on the Time Capsule A1470 (tower)."
if MARK in s:
    # already patched by an earlier build: bring the dialog text up to date (full disclaimer, 2026-12-20)
    import re
    m = re.search(r"E\('p', \{\}, _\('(OpenCapsule is an independent[^']*)'\)\)", open(__file__, encoding='utf-8').read())
    new_text = m.group(1) if m else None
    if new_text and OLD_TEXT in s:
        s = s.replace(OLD_TEXT, new_text); open(path, 'w', encoding='utf-8').write(s)
        print('flash page: disclaimer text updated')
    else:
        print('flash page: already patched')
    sys.exit(0)

def sub(old, new):
    global s
    if s.count(old) != 1:
        sys.exit('flash page: anchor not found exactly once: %r' % old[:60])
    s = s.replace(old, new)

# 1. Advanced mode only
sub("""	handleSysupgrade(storage_size, has_rootfs_data, ev) {
""", """	handleSysupgrade(storage_size, has_rootfs_data, ev) {
		""" + MARK + """
		let ocMode = 'normal';
		try { ocMode = localStorage.getItem('oc-mode') || 'normal'; } catch (e) {}
		if (ocMode != 'advanced') {
			ui.addNotification(null, E('p', _('Flashing new firmware is only available in Advanced mode.')), 'warning');
			return Promise.resolve();
		}
""")

# 2. never offer "Force upgrade"
sub("""				    is_forceable = res[1].forceable,
""", """				    is_forceable = false, /* OpenCapsule: no "Force upgrade"; the image check must pass */
""")

# 3. risk tick box; Continue only when ticked and the image passed every check
sub("""				const cntbtn = E('button', {
					'class': 'btn cbi-button-action important',
					'click': ui.createHandlerFn(this, 'handleSysupgradeConfirm', btn, opts),
				}, [ _('Continue') ]);
""", """				const ocRisk = E('input', { 'type': 'checkbox', 'id': 'oc-risk' });
				const ocPassed = is_valid && !is_too_big && res[2].code == 0;
				body.push(E('div', { 'class': 'alert-message warning' }, [
					E('p', {}, _('OpenCapsule is an independent, educational hobby project. Not affiliated with or endorsed by Apple. There is NO WARRANTY and NO GUARANTEE of any kind. You use it entirely at your own risk. Installing it can permanently damage your device and void any warranty; if your hardware breaks, that is your responsibility. OpenCapsule does not guarantee that your backups work, are complete or can be restored: checking your backups and keeping other copies of important data is your responsibility. The authors and contributors are not liable for any damage, data loss or other harm. Always keep your own backup of the original firmware and of your data. Wi-Fi is not supported; connect by cable. AirPort and Time Capsule are trademarks of Apple Inc., used only to describe compatible hardware. Tested only on the A1470 tower hardware.')),
					E('label', {}, [ ocRisk, ' ', E('strong', {}, _('I understand the risks')) ])
				]));

				const cntbtn = E('button', {
					'class': 'btn cbi-button-action important',
					'click': ui.createHandlerFn(this, 'handleSysupgradeConfirm', btn, opts),
					'disabled': ''
				}, [ _('Continue') ]);
				ocRisk.addEventListener('change', function(ev) { cntbtn.disabled = !(ev.target.checked && ocPassed); });
""")

# 4. the confirm handler checks again (no way round the tick box)
sub("""	handleSysupgradeConfirm(btn, opts, ev) {
""", """	handleSysupgradeConfirm(btn, opts, ev) {
		const ocRisk = document.getElementById('oc-risk');
		if (!ocRisk || !ocRisk.checked) return;
""")

open(path, 'w', encoding='utf-8').write(s)
print('flash page: Advanced mode only, risk tick box, no force upgrade')
