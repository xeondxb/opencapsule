'use strict';
'require view';
'require rpc';

/* Help (both modes): the guide stored on the box at /help/ (also readable before sign-in). */
return view.extend({
	load: function() {
		return Promise.all([
			fetch('/help/index.html').then(function(r) { return r.text(); }),
			rpc.declare({ object: 'system', method: 'board' })().catch(function() { return {}; }),
			rpc.declare({ object: 'oc', method: 'overview' })().catch(function() { return {}; })
		]);
	},
	render: function(data) {
		var html = data[0], rel = (data[1] && data[1].release) || {}, build = data[2] && data[2].build;
		var doc = new DOMParser().parseFromString(html, 'text/html'), main = doc.querySelector('main');
		var box = E('div', { 'class': 'oc-help' });
		if (main) Array.prototype.slice.call(main.childNodes).forEach(function(n) { box.appendChild(document.importNode(n, true)); });
		var v = box.querySelector('#oc-version');   /* About section: the running version */
		if (v) v.textContent = 'OpenCapsule ' + (build ? 'build ' + build : '') + (rel.version ? ', built on OpenWrt ' + rel.version : '') + (rel.revision ? ' (' + rel.revision + ')' : '');
		return box;
	},
	handleSave: null, handleSaveApply: null, handleReset: null
});
