// Minimal DOM stand-in shared by the UI tests (no browser, no dependencies).
function makeNode(tag) {
  const n = {
    tag, className: '', children: [], listeners: {}, style: {}, attrs: {}, _text: '', value: '',
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, f) { this.listeners[t] = f; },
    focus() {},
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(' '); },
    set textContent(v) { this._text = v; this.children = []; },
  };
  return n;
}
const walk = (n, fn) => { fn(n); n.children.forEach((c) => walk(c, fn)); };
const find = (n, cls) => { const out = []; walk(n, (x) => { if (String(x.className).split(' ').includes(cls)) out.push(x); }); return out; };
const install = () => { globalThis.document = { createElement: makeNode }; };

module.exports = { makeNode, walk, find, install };
