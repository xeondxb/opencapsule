'use strict';
'require baseclass';
'require ui';
'require rpc';
'require poll';

/* OpenCapsule menu (OpenCapsule): rail with icons and Normal / Advanced modes, the
   front light beside the box name, the tab bar on phones, and the tab row for stock pages.
   The mode is remembered per browser. Design: docs/design/DESIGN_SUMMARY.md. */

/* Normal-mode pages, in menu order. "scans" is kept for it shows up
   here as soon as its menu entry exists, nothing else to change. */
var NORMAL = [ 'overview', 'backups', 'scans', 'power', 'help', 'logout' ];
var TABS = [ 'overview', 'backups', 'scans', 'power', 'help' ];
var ICONS = { overview: 'home', backups: 'backup', scans: 'scan', power: 'power', help: 'help', logout: 'out',
	box: 'gear', network: 'net', hardware: 'chip', time: 'clock', certificate: 'lock', disks: 'disk', logs: 'list', copy: 'copy', signin: 'key', firmware: 'update', sessions: 'net',
	status: 'list', system: 'gear', services: 'list', vpn: 'net' };
var SHORT = { power: _('Power'), scans: _('Scans') };   /* phone tab bar: six tabs share the width */

var callOverview = rpc.declare({ object: 'oc', method: 'overview' });
var callPending = rpc.declare({ object: 'oc', method: 'net_pending' });
var callConfirm = rpc.declare({ object: 'oc', method: 'net_confirm' });

function getMode() { try { return localStorage.getItem('oc-mode') || 'normal'; } catch (e) { return 'normal'; } }
function setMode(m) { try { localStorage.setItem('oc-mode', m); } catch (e) {} document.documentElement.dataset.ocMode = m; }

function icon(name) {
	var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
	svg.setAttribute('class', 'oc-icon'); svg.setAttribute('aria-hidden', 'true');
	use.setAttribute('href', '#oc-i-' + (name || 'list'));
	svg.appendChild(use);
	return svg;
}

/* The one place that decides what the box says about itself: the rail, the phone top bar
   and the Overview headline all use it, so they always agree with each other and with the
   front light. Returns { state: fine|info|attention|fault|safe, short, headline, detail }. */
/* a first backup counts as running when the Windows app reports it (status updated in the last 3 minutes)
   or, for a Mac or Windows' own backup, while the computer has its backup open on the box */
function firstBackupBusy(b) {
	return b.kind == 'OpenCapsule Backup for Windows' ? !!b.running : !!b.connected;
}

function boxState(o) {
	var h = o.health || {}, d = o.disk || {}, rep = o.backups || {}, att = rep.attention || [];
	var attTexts = att.map(function(a) { return a.text; });
	if (o.shutdown && o.shutdown.state == 'safe')
		return { state: 'safe', short: _('Shut down: safe to unplug'), headline: _('The box is shut down. You can unplug it now.'),
			detail: _('Backups are stopped and the disk is parked. Plug the box back in to start it again.') };
	if (o.memcheck_failed)
		return { state: 'fault', short: _('Memory self-check failed'), headline: _('Backups are stopped: the memory self-check failed.'),
			detail: _('The backup disk is locked read-only to protect it. Install a correct system image.') };
	var dc = o.diskcheck || {};
	if (dc.state == 'checking')
		return { state: 'attention', short: _('Checking the disk'), headline: _('Checking the backup disk after an unexpected stop.'),
			detail: _('The box restarted without shutting down properly. Backups pause while the disk is checked read-only; they resume by themselves when the check is clean.') };
	if (dc.state == 'failed' && dc.reason == 'ioerror')
		return { state: 'fault', short: _('Disk error'), headline: _('Backups are paused: the disk reported an error.'),
			detail: _('The disk switched itself to read-only to protect your backups. Restart the box; it checks the disk before backups resume.') };
	if (dc.state == 'failed')
		return { state: 'fault', short: _('Disk check found problems'), headline: _('Backups are paused: the disk check found problems.'),
			detail: _('After an unexpected stop the disk check did not come back clean, so the disk stays read-only to protect your backups. Your existing backups are untouched.') };
	if (o.smart && o.smart.health == 'replace' && o.smart.passed !== false)
		return { state: 'fault', short: _('Replace the disk soon'), headline: _('The backup disk is wearing out.'),
			detail: (o.smart.reasons || [])[0] ? _('%s. Plan a new disk; the Backups page lists the steps.').format(o.smart.reasons[0]) : _('Plan a new disk; the Backups page lists the steps.'),
			action: { href: L.url('admin/backups'), text: _('What to do') } };
	if ((o.smart && o.smart.passed === false) || h.fault == 'disk health (SMART) failed')
		return { state: 'fault', short: _('Disk needs attention'), headline: _('Disk needs attention.'),
			detail: _('The disk\'s own health check failed. Copy anything important and replace the disk soon.') };
	if (h.fault && attTexts.indexOf(h.fault) < 0 && !(h.fault == 'backup disk not available' && !d.mounted) && h.fault != 'setting up the backup disk')
		return { state: 'fault', short: h.fault, headline: _('The box needs attention: %s.').format(h.fault),
			detail: _('The front light is amber until this is fixed.') };
	var setup = { href: L.url('admin/box/disks'), text: _('Open Disks') };
	if (o.disk_setup == 'preparing')
		return { state: 'attention', short: _('Setting up the disk'), headline: _('Setting up the backup disk.'),
			detail: _('Backups start by themselves when the disk is ready. Leave the box switched on.'), action: setup };
	if (!d.mounted && o.disk_setup == 'none')
		return { state: 'fault', short: _('No disk inside'), headline: _('There is no disk inside the box.'),
			detail: _('Shut the box down, fit a 3.5-inch SATA disk and start it again.') };
	if (!d.mounted && o.disk_setup == 'blank')
		return { state: 'attention', short: _('New disk found'), headline: _('A new disk is inside. Set it up to start backups.'),
			detail: _('Setting it up takes a few minutes. Nothing happens until you confirm.'), action: { href: L.url('admin/box/disks'), text: _('Set up the disk') } };
	if (!d.mounted && o.disk_setup == 'foreign')
		return { state: 'attention', short: _('Disk not set up'), headline: _('The disk inside was used by another system.'),
			detail: _('The box leaves it untouched. To use it for backups, set it up on the Disks page; that erases it.'), action: setup };
	if (!d.mounted)
		return { state: 'fault', short: _('Backup disk not available'), headline: _('The backup disk isn\'t available.'),
			detail: _('Backups can\'t run until the disk is back. Restart the box; if that doesn\'t help, the disk may need checking.') };
	if (att.length) {
		var more = att.length - 1;
		return { state: 'attention', short: att[0].text, headline: att[0].text + '.',
			detail: more ? _('%d more computer(s) also need a look; see the list below.').format(more)
			             : _('Check that the computer is switched on, on your network and has Time Machine turned on.') };
	}
	var list = rep.backups || [];
	if (!list.length)
		return { state: 'info', short: _('Ready for the first computer'), headline: _('No computer backs up to this box yet.'),
			detail: _('Add a backup user, then choose this box in Time Machine on your Mac.') };
	/*: say "running" only when a first backup really runs, and name the right tool
	   (Time Machine only for a Mac; a Windows PC uses the OpenCapsule Backup app or Windows' own backup) */
	var first = list.filter(function(b) { return !b.last_backup; });
	if (first.length) {
		var busy = first.filter(firstBackupBusy), b = busy.length ? busy[0] : first[0];
		var tool = b.os !== 'windows' ? _('Time Machine') : b.kind == 'OpenCapsule Backup for Windows' ? _('the OpenCapsule Backup app') : _('Windows backup');
		if (busy.length)
			return { state: 'info', short: _('First backup running'), headline: _('%s\'s first backup is running.').format(b.computer),
				detail: _('Keep the computer on and connected until %s finishes. Large first backups can take a day.').format(tool) };
		return { state: 'info', short: _('First backup not finished'), headline: _('%s\'s first backup isn\'t finished.').format(b.computer),
			detail: _('Nothing is backing up right now. It goes on by itself the next time the computer is on, connected and %s runs.').format(tool) };
	}
	return { state: 'fine', short: _('Everything is fine'), headline: _('Your backups are safe.'),
		detail: list.length == 1 ? _('1 computer backs up to this box, and the disk and temperatures are fine.')
		                         : _('%d computers back up to this box, and the disk and temperatures are fine.').format(list.length) };
}

return baseclass.extend({
	icon: icon,
	boxState: boxState,
	firstBackupBusy: firstBackupBusy,

	__init__: function() {
		ui.menu.load().then(L.bind(this.render, this));
	},

	render: function(tree) {
		var admin = tree.children && tree.children.admin;
		if (!admin) return;
		this.admin = admin;
		this.renderModeSwitch();
		this.renderThemePicker();
		this.renderSide();
		this.renderTabbar();
		this.renderAdvancedNote();
		this.renderLight();
		this.groupCards();

		var node = tree, url = '';
		if (L.env.dispatchpath.length >= 3) {
			for (var i = 0; i < 3 && node; i++) {
				node = node.children[L.env.dispatchpath[i]];
				url = url + (url ? '/' : '') + L.env.dispatchpath[i];
			}
			if (node) this.renderTabMenu(node, url);
		}
	},

	isNormal: function(name) { return NORMAL.indexOf(name) >= 0; },

	renderModeSwitch: function() {
		var self = this;
		document.querySelectorAll('.oc-mode button').forEach(function(b) {
			b.setAttribute('aria-pressed', b.dataset.mode == getMode() ? 'true' : 'false');
			b.addEventListener('click', function() {
				setMode(b.dataset.mode);
				document.querySelectorAll('.oc-mode button').forEach(function(x) {
					x.setAttribute('aria-pressed', x.dataset.mode == b.dataset.mode ? 'true' : 'false');
				});
				self.renderSide();
				self.renderAdvancedNote();
			});
		});
	},

	renderThemePicker: function() {
		var sel = document.getElementById('oc-theme'), root = document.documentElement;
		if (!sel) return;
		sel.value = root.dataset.theme || 'teal';
		sel.addEventListener('change', function() {
			try { localStorage.setItem('oc-theme', sel.value); } catch (e) {}
			root.dataset.theme = sel.value;
			root.dataset.darkmode = (sel.value == 'dark') ? 'true' : 'false';
		});
	},

	link: function(href, name, title, current) {
		return E('a', { 'href': href, 'aria-current': current ? 'page' : null }, [ icon(ICONS[name]), E('span', {}, _(title)) ]);
	},

	/* Grouped, collapsible menu. Single pages stay plain links; groups open and
	   close, the open state is remembered in this browser, the group holding the current page is always open.
	   Normal mode shows fewer items inside the same groups; Advanced shows all, plus OpenWrt's own groups. */
	renderSide: function() {
		var ul = document.getElementById('oc-menu'), self = this, adv = getMode() == 'advanced';
		var cur1 = L.env.requestpath[1], cur2 = L.env.requestpath[2], top = {}, box = {}, open = {};
		ui.menu.getChildren(this.admin).forEach(function(c) { top[c.name] = c; });
		if (top.box) ui.menu.getChildren(top.box).forEach(function(c) { box[c.name] = c; });
		try { open = JSON.parse(localStorage.getItem('oc-menu-open') || '{}') || {}; } catch (e) {}
		ul.innerHTML = '';
		function item(path) {
			var p = path.split('/'), n = p[1] ? box[p[1]] : top[p[0]];
			if (!n || !(adv || NORMAL.indexOf(path) >= 0)) return null;
			var cur = p[1] ? (cur1 == 'box' && cur2 == p[1]) : cur1 == p[0];
			return { li: E('li', {}, self.link(L.url.apply(L, [ 'admin' ].concat(p)), p[1] || p[0], n.title, cur)), cur: cur };
		}
		function plain(path) { var x = item(path); if (x) ul.appendChild(x.li); }
		function group(id, title, ic, list) {
			list = list.filter(Boolean);
			if (!list.length) return;
			var isOpen = list.some(function(x) { return x.cur; }) || open[id] === true;
			var sub = E('ul', { 'id': 'oc-g-' + id, 'hidden': isOpen ? null : '' }, list.map(function(x) { return x.li; }));
			var btn = E('button', { 'type': 'button', 'class': 'oc-group-btn', 'aria-expanded': isOpen ? 'true' : 'false', 'aria-controls': 'oc-g-' + id },
				[ icon(ic), E('span', {}, title), E('i', { 'class': 'oc-chev', 'aria-hidden': 'true' }) ]);
			btn.addEventListener('click', function() {
				var now = sub.hidden; sub.hidden = !now; btn.setAttribute('aria-expanded', now ? 'true' : 'false');
				open[id] = now; try { localStorage.setItem('oc-menu-open', JSON.stringify(open)); } catch (e) {}
			});
			ul.appendChild(E('li', { 'class': 'oc-group' }, [ btn, sub ]));
		}
		var storage = [ 'disks', 'copy' ], system = [ 'network', 'hardware', 'time', 'certificate', 'signin', 'firmware', 'logs', 'sessions' ];
		Object.keys(box).forEach(function(k) { if (storage.indexOf(k) < 0 && system.indexOf(k) < 0) system.push(k); });   /* new pages land in System */
		plain('overview'); plain('backups'); plain('scans');
		group('storage', _('Storage'), 'disk', storage.map(function(k) { return item('box/' + k); }));
		group('system', _('System'), 'gear', system.map(function(k) { return item('box/' + k); }).concat([ item('power') ]));
		plain('help');
		if (adv) Object.keys(top).forEach(function(name) {
			if ([ 'overview', 'backups', 'scans', 'power', 'help', 'logout', 'box' ].indexOf(name) >= 0) return;
			var c = top[name], kids = ui.menu.getChildren(c);
			if (!kids.length) { plain(name); return; }
			group('wrt-' + name, _(c.title), ICONS[name], kids.map(function(k) {
				var cur = cur1 == name && cur2 == k.name;
				return { li: E('li', {}, self.link(L.url('admin', name, k.name), null, k.title, cur)), cur: cur };
			}));
		});
		plain('logout');
	},

	/* phones: the Normal pages as tabs, plus "Menu" for everything else */
	renderTabbar: function() {
		var bar = document.getElementById('oc-tabbar'), side = document.getElementById('oc-side');
		if (!bar) return;
		var byName = {}, current = L.env.requestpath[1];
		ui.menu.getChildren(this.admin).forEach(function(c) { byName[c.name] = c; });
		TABS.forEach(function(n) {
			var c = byName[n];
			if (!c) return;
			bar.appendChild(E('a', { 'href': L.url('admin', n), 'aria-current': current == n ? 'page' : null }, [ icon(ICONS[n]), E('span', {}, SHORT[n] || _(c.title)) ]));
		});
		var more = E('button', { 'type': 'button', 'aria-controls': 'oc-side', 'aria-expanded': 'false' }, [ icon('menu'), E('span', {}, _('Menu')) ]);
		more.addEventListener('click', function() {
			var open = side.classList.toggle('open');
			more.setAttribute('aria-expanded', open ? 'true' : 'false');
		});
		bar.appendChild(more);
	},

	renderAdvancedNote: function() {
		var note = document.getElementById('oc-advnote'), here = L.env.requestpath[1];
		if (!note) return;
		if (getMode() == 'normal' && here && !this.isNormal(here)) {
			note.innerHTML = '';
			note.appendChild(E('p', {}, [ _('This page belongs to Advanced mode. '),
				E('button', { 'class': 'btn', 'click': function() { document.querySelector('.oc-mode button[data-mode=advanced]').click(); } }, _('Show the advanced menu')) ]));
			note.hidden = false;
		} else note.hidden = true;
	},

	renderLight: function() {
		if (!L.env.sessionid) return;
		var update = function() {
			return callOverview().then(function(o) {
				var s = boxState(o);
				document.querySelectorAll('.oc-light').forEach(function(el) { el.dataset.state = s.state; });
				document.querySelectorAll('.oc-light-text').forEach(function(el) { el.textContent = s.short; });
			}).catch(function() {});
		};
		update();
		poll.add(update, 15);
		this.renderPending();
	},

	/* Our own pages are built as a heading followed by its settings. Put each such group in a
	   panel, so every page has the same look without repeating markup in each view. */
	groupCards: function() {
		var view = document.getElementById('view');
		if (!view) return;
		var wrap = function() {
			var root = view.firstElementChild;
			/* only our flat pages: stock LuCI pages and Backups already come in sections */
			if (!root || root.classList.contains('spinning') || root.dataset.ocCards || root.querySelector('.cbi-map, .cbi-section, .oc-hero')) return;
			var page = root.children.length == 1 && root.firstElementChild.tagName == 'DIV' ? root.firstElementChild : root;
			var card = null;
			root.dataset.ocCards = '1';
			Array.prototype.slice.call(page.children).forEach(function(k) {
				if (k.tagName == 'H2' || k.classList.contains('alert-message')) { card = null; return; }
				if (k.tagName == 'H3' || !card) { card = E('section', { 'class': 'oc-card' }); page.insertBefore(card, k); }
				card.appendChild(k);
			});
		};
		new MutationObserver(wrap).observe(view, { childList: true });
		wrap();
	},

	/* a network change waiting for confirmation: shown on every page, at any address */
	renderPending: function() {
		var bar = E('div', { 'class': 'alert-message warning', 'id': 'oc-pending', 'hidden': true });
		var main = document.getElementById('maincontent');
		main.insertBefore(bar, main.firstChild);
		var check = function() {
			return callPending().then(function(p) {
				if (!p.pending) { bar.hidden = true; return; }
				bar.innerHTML = '';
				bar.appendChild(E('p', {}, _('Network settings were just changed. If this page works for you, keep them. Without an answer the box goes back to the previous settings in %d seconds.').format(p.seconds_left)));
				bar.appendChild(E('div', { 'class': 'oc-actions' }, [
					E('button', { 'class': 'btn cbi-button-positive', 'click': function() {
						return callConfirm().then(function() { bar.hidden = true; ui.addNotification(null, E('p', _('Network settings kept.')), 'info'); });
					} }, _('Keep these settings')) ]));
				bar.hidden = false;
			}).catch(function() {});
		};
		check();
		poll.add(check, 3);
	},

	renderTabMenu: function(tree, url, level) {
		var container = document.querySelector('#tabmenu'), ul = E('ul', { 'class': 'tabs' });
		var children = ui.menu.getChildren(tree), activeNode = null;
		children.forEach(function(child) {
			var isActive = (L.env.dispatchpath[3 + (level || 0)] == child.name);
			ul.appendChild(E('li', { 'class': 'tabmenu-item-%s %s'.format(child.name, isActive ? 'active' : '') }, [
				E('a', { 'href': L.url(url, child.name) }, [ _(child.title) ]) ]));
			if (isActive) activeNode = child;
		});
		if (!ul.children.length) return;
		container.appendChild(ul);
		container.style.display = '';
		if (activeNode) this.renderTabMenu(activeNode, url + '/' + activeNode.name, (level || 0) + 1);
	}
});
