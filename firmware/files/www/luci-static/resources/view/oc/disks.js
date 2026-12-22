'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

/* Disks (Phase 2): the backup disk inside the box and USB drives.
   Backup disk: no disk / ready / new blank disk / disk from another system. Setting a disk up
   erases it, so it is never automatic: the wizard explains what happens and the user types the
   drive name. USB drives: format as exFAT, FAT32 or ext4 with the same typed confirmation; the
   backup disk and anything in use are refused (checked again on the box by oc-disk). */
var callList = rpc.declare({ object: 'oc-disk', method: 'list' });
var callJob = rpc.declare({ object: 'oc-disk', method: 'job' });
var callPrepare = rpc.declare({ object: 'oc-disk', method: 'prepare', params: [ 'dev', 'id', 'name', 'swap', 'sysgb' ] });
var callUsb = rpc.declare({ object: 'oc-disk', method: 'usb_format', params: [ 'dev', 'id', 'name', 'fs', 'label' ] });

function gb(b) { return b >= 1e12 ? '%.1f TB'.format(b / 1e12) : (b >= 1e9 ? '%d GB'.format(Math.round(b / 1e9)) : '%d MB'.format(Math.round(b / 1e6))); }
function adv() { return document.documentElement.dataset.ocMode == 'advanced'; }
function same(a, b) { return String(a).trim().replace(/\s+/g, ' ').toLowerCase() == String(b).trim().replace(/\s+/g, ' ').toLowerCase(); }
function when(t) { return t ? new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–'; }
var FSNAME = { ext4: 'ext4', hfsplus: 'Mac (HFS+)', hfs: 'Mac (HFS)', apfs: 'Mac (APFS)', ntfs: 'Windows (NTFS)', vfat: 'FAT', exfat: 'exFAT', swap: 'swap', btrfs: 'btrfs', xfs: 'XFS' };
function partText(p) {
	return '%s: %s%s, %s%s'.format(p.dev, FSNAME[p.type] || p.type || _('no file system'), p.label ? ' "' + p.label + '"' : '',
		gb(p.bytes), p.mount ? _(', in use at %s').format(p.mount) : (p.swap ? _(', in use as swap') : ''));
}

/* typed confirmation: the action button only works when the drive name matches */
function confirmBox(d, verb, go) {
	var btn = E('button', { 'class': 'btn cbi-button-negative', 'disabled': '' }, verb);
	var inp = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'id': 'oc-confirm', 'autocomplete': 'off', 'spellcheck': 'false',
		'input': function() { btn.disabled = !same(inp.value, d.name); },
		/* Enter in the name field does the same as the button (b11a: Enter did nothing, the owner saw no status) */
		'keydown': function(ev) { if (ev.key == 'Enter') { ev.preventDefault(); if (!btn.disabled) btn.click(); } } });
	btn.addEventListener('click', function() { if (!btn.disabled && same(inp.value, d.name)) go(inp.value, btn); });
	return { node: E('div', { 'class': 'oc-confirm' }, [
		E('label', { 'for': 'oc-confirm' }, [ _('To confirm, type the drive name: '), E('strong', {}, d.name) ]), inp ]), button: btn };
}

/* the request did not reach the box or was refused by it (session expired, network): say so, nothing was changed */
function failed(btn, e) {
	btn.disabled = false;
	var box = document.querySelector('.modal .oc-confirm');
	var msg = E('p', { 'class': 'oc-changed', 'role': 'alert' }, _('The box did not get the request (%s). Nothing was erased. Sign in again if the session expired, then retry.').format(e && e.message ? e.message : e));
	if (box) box.parentNode.insertBefore(msg, box.nextSibling); else ui.addNotification(null, msg, 'danger');
}

function progress(job) {
	var pct = job.steps ? Math.round(100 * job.step / job.steps) : 0;
	return E('div', { 'class': 'oc-job', 'data-state': job.state }, [
		E('p', { 'class': 'oc-say' }, job.state == 'running' ? _('Working: %s').format(job.text) :
			(job.state == 'done' ? _('Done') : _('Stopped: %s').format(job.text))),
		E('div', { 'class': 'oc-meter', 'role': 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct }, E('span', { 'style': 'width:' + pct + '%' })),
		E('p', {}, job.state == 'running' ? _('Step %d of %d. Leave the box switched on; this page updates by itself.').format(job.step, job.steps) : (job.message || ''))
	]);
}

function watchJob() {
	var box = E('div', {}, E('p', {}, _('Starting…')));
	ui.showModal(_('Working on the disk'), [ box, E('div', { 'class': 'right' }, E('button', { 'class': 'btn', 'id': 'oc-job-close', 'disabled': '', 'click': function() { ui.hideModal(); location.reload(); } }, _('Close'))) ]);
	var tick = function() {
		return callJob().then(function(j) {
			dom.content(box, progress(j));
			if (j.state != 'running') { document.getElementById('oc-job-close').disabled = false; return; }
			window.setTimeout(tick, 2000);
		});
	};
	window.setTimeout(tick, 1000);
}

function prepareWizard(d) {
	var swap = E('input', { 'type': 'checkbox', 'id': 'oc-swap', 'checked': '' });
	var sys = E('input', { 'type': 'number', 'id': 'oc-sys', 'min': 8, 'max': 128, 'value': 32, 'class': 'cbi-input-text', 'style': 'width:6em' });
	var erase = d.kind == 'blank' ? _('The disk looks new and empty.') :
		(d.kind == 'known' ? _('Everything on this disk is deleted, including all Time Machine backups. Computers start again with a full backup.') :
			_('Everything on this disk is deleted. It holds data from another system:'));
	var c = confirmBox(d, _('Erase and set up'), function(name, btn) {
		btn.disabled = true;
		callPrepare(d.dev, d.id, name, swap.checked, +sys.value).then(function(r) {
			if (!r.ok) { btn.disabled = false; ui.addNotification(null, E('p', {}, r.message), 'danger'); ui.hideModal(); return; }
			watchJob();
		}).catch(function(e) { failed(btn, e); });
	});
	ui.showModal(_('Set up %s as the backup disk').format(d.name), [
		E('p', {}, '%s, %s.'.format(d.name, gb(d.bytes))),
		E('p', {}, erase),
		d.kind == 'foreign' ? E('ul', {}, d.parts.map(function(p) { return E('li', {}, partText(p)); })) : '',
		E('p', {}, _('The box then makes three parts: a system area for logs and graphs, swap (extra memory for large backups) and the backup area with the rest of the disk.')),
		d.smr ? E('p', { 'class': 'oc-changed' }, _('This model uses SMR recording, which can be slow when large backups are rewritten. A WD Red Plus or Pro (CMR) suits a backup box better.')) : '',
		E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-swap' }, _('Swap')),
			E('div', { 'class': 'cbi-value-field' }, [ swap, ' ', _('Use 2 GB of the disk as extra memory (recommended)') ]) ]),
		E('div', { 'class': 'cbi-value oc-adv-only' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-sys' }, _('System area')),
			E('div', { 'class': 'cbi-value-field' }, [ sys, ' GB' ]) ]),
		c.node,
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', c.button ])
	]);
}

function usbWizard(d) {
	var fsSel = E('select', { 'id': 'oc-fs', 'class': 'cbi-input-select' }, [
		E('option', { 'value': 'exfat' }, _('exFAT: Mac and Windows, large files (recommended)')),
		E('option', { 'value': 'fat32' }, _('FAT32: also older devices, files up to 4 GB')),
		E('option', { 'value': 'ext4' }, _('ext4: for this box and Linux (second copies)')) ]);
	var label = E('input', { 'type': 'text', 'id': 'oc-label', 'class': 'cbi-input-text', 'value': 'USB', 'maxlength': 16 });
	var c = confirmBox(d, _('Erase and format'), function(name, btn) {
		var l = fsSel.value == 'fat32' ? label.value.toUpperCase() : label.value;
		btn.disabled = true;
		callUsb(d.dev, d.id, name, fsSel.value, l).then(function(r) {
			if (!r.ok) { btn.disabled = false; ui.addNotification(null, E('p', {}, r.message), 'danger'); ui.hideModal(); return; }
			watchJob();
		}).catch(function(e) { failed(btn, e); });
	});
	ui.showModal(_('Format %s').format(d.name), [
		E('p', {}, _('%s, %s. Everything on the drive is deleted.').format(d.name, gb(d.bytes))),
		d.parts.length ? E('ul', {}, d.parts.map(function(p) { return E('li', {}, partText(p)); })) : '',
		E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-fs' }, _('Format as')), E('div', { 'class': 'cbi-value-field' }, fsSel) ]),
		E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title', 'for': 'oc-label' }, _('Drive name after formatting')),
			E('div', { 'class': 'cbi-value-field' }, [ label, E('div', { 'class': 'cbi-value-description' }, _('Letters, digits, - and _. FAT32: up to 11, exFAT 15, ext4 16.')) ]) ]),
		c.node,
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ', c.button ])
	]);
}

function sleepText(s) {
	if (!s) return _('not watched yet');
	var st = s.state == 'standby' ? _('Sleeping since %s').format(when(s.last_sleep)) : _('Awake');
	return _('%s. Sleeps after %d minutes without use; today %d of at most %d sleeps, woken %d times.').format(st, s.sleep_after, s.sleeps_today, s.max_per_day, s.wakes_today);
}

return view.extend({
	load: function() { return callList(); },

	backupDisk: function(o) {
		var d = (o.disks || []).filter(function(x) { return x.transport == 'ata'; })[0];
		if (!d) return E('div', { 'class': 'oc-card' }, [ E('p', { 'class': 'oc-say' }, _('No disk inside the box')),
			E('p', {}, _('Shut the box down (Restart and shut down), unplug it, fit a 3.5-inch SATA disk, then start it again. This page then offers to set the disk up.')) ]);
		var facts = [ E('dt', {}, _('Disk')), E('dd', {}, '%s, %s'.format(d.name, gb(d.bytes))) ];
		var body = [], actions = [];
		if (d.kind == 'known') {
			var data = d.parts.filter(function(p) { return p.label == 'tcdata'; })[0];
			facts.push(E('dt', {}, _('Backup area')), E('dd', {}, data.mount ? _('%s, in use').format(gb(data.bytes)) : _('%s, not mounted').format(gb(data.bytes))));
			facts.push(E('dt', {}, _('System area')), E('dd', {}, d.layout == 'full' ? _('Logs and graphs are kept on the disk') : _('None (older layout): logs stay in memory only')));
			facts.push(E('dt', {}, _('Swap')), E('dd', {}, o.swap.split('\n').length > 1 ? _('On') : _('Off')));
			facts.push(E('dt', {}, _('Sleep')), E('dd', {}, sleepText(o.sleep)));
			body.push(E('p', { 'class': 'oc-say' }, _('The backup disk is ready')));
			if (d.layout == 'old') body.push(E('p', {}, _('This disk was set up before the system area existed. Backups work as they are; to add the system area the disk has to be erased and set up again (Advanced mode).')));
			actions.push(E('button', { 'class': 'btn cbi-button-negative oc-adv-only', 'click': function() { prepareWizard(d); } }, _('Erase and set up again…')));
		} else if (d.kind == 'blank') {
			body.push(E('p', { 'class': 'oc-say' }, _('New disk found')));
			body.push(E('p', {}, _('The disk is empty. Set it up to start Time Machine backups on it.')));
			actions.push(E('button', { 'class': 'btn primary', 'click': function() { prepareWizard(d); } }, _('Set up this disk…')));
		} else {
			body.push(E('p', { 'class': 'oc-say' }, _('This disk was used by another system')));
			body.push(E('p', {}, _('The box does not use it until it is set up. Setting it up deletes what is on it:')));
			body.push(E('ul', {}, d.parts.length ? d.parts.map(function(p) { return E('li', {}, partText(p)); }) :
				E('li', {}, '%s%s'.format(FSNAME[(d.whole || {}).type] || _('unknown data'), (d.whole || {}).label ? ' "' + d.whole.label + '"' : ''))));
			actions.push(E('button', { 'class': 'btn cbi-button-negative', 'click': function() { prepareWizard(d); } }, _('Erase and set up…')));
		}
		if (o.memcheck_failed) { actions = []; body.push(E('p', { 'class': 'oc-changed' }, _('The memory self-check failed, so the disk is locked: no changes until the box passes it.'))); }
		return E('div', { 'class': 'oc-card' }, body.concat([ E('dl', { 'class': 'oc-facts' }, facts), E('div', { 'class': 'oc-actions' }, actions) ]));
	},

	usbDrives: function(o) {
		var list = (o.disks || []).filter(function(x) { return x.transport == 'usb'; });
		if (!list.length) return E('p', { 'class': 'oc-empty' }, _('No USB drive plugged in. Plug one into the USB port at the back to format it here.'));
		return E('ul', { 'class': 'oc-drives' }, list.map(function(d) {
			var why = d.kind == 'backup-layout' ? _('Holds a backup disk layout: not formatted here') : (d.in_use ? _('In use: unmount it first') : null);
			return E('li', {}, [
				E('span', { 'class': 'ic' }, E('span', { 'class': 'oc-badge', 'data-kind': why ? 'off' : 'ok' }, 'USB')),
				E('div', {}, [ E('strong', {}, '%s, %s'.format(d.name, gb(d.bytes))),
					E('div', { 'class': 'oc-empty' }, d.parts.length ? d.parts.map(partText).join('; ') : _('No partitions')),
					why ? E('div', { 'class': 'oc-empty' }, why) : '' ]),
				E('button', { 'class': 'btn', 'disabled': why ? '' : null, 'click': function() { usbWizard(d); } }, _('Format…')) ]);
		}));
	},

	render: function(o) {
		var self = this;
		var page = E('div', {}, [
			E('h2', {}, _('Disks')),
			(o.job && o.job.state == 'running') ? E('div', { 'class': 'oc-card' }, progress(o.job)) : '',
			E('h3', {}, _('Backup disk')),
			E('div', { 'id': 'oc-bd' }, this.backupDisk(o)),
			E('h3', {}, _('USB drives')),
			E('div', { 'id': 'oc-usb' }, this.usbDrives(o))
		]);
		poll.add(function() {
			if (document.querySelector('.modal')) return;   /* never redraw under an open wizard */
			return callList().then(function(n) {
				dom.content(document.getElementById('oc-bd'), self.backupDisk(n));
				dom.content(document.getElementById('oc-usb'), self.usbDrives(n));
			});
		}, 10);
		return page;
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
