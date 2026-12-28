// Serves the two test sites. node sites.mjs <port> <phone|mac>
import {createServer} from 'node:http';
const [port, site] = [Number(process.argv[2]), process.argv[3]];
let seed = 7;
const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const word = () =>
  Array.from({length: 3}, () => String.fromCharCode(97 + rnd(26))).join('');
/** Hides the page code among 5000 modules, as a bundler would. */
function bundle(code) {
  const mods = [];
  for (let i = 1; i < 5000; i++)
    mods.push(
      `${i}:(e,t,r)=>{var n=${rnd(999)},o="${word()}${word()}";e.exports=function(a){return a&&a.${word()}?a.${word()}+o:n}}`,
    );
  mods.splice(3127, 0, `9001:(e,t,r)=>{${code.replace(/\n\s*/g, '')}}`);
  return `(()=>{var m={${mods.join(',')}},c={};function r(i){if(c[i])return c[i].exports;var t=c[i]={exports:{}};m[i](t,t.exports,r);return t.exports}r(9001)})();`;
}
const filler = () =>
  Array.from(
    {length: 900},
    () => `.${word()}-${word()}{margin:${rnd(40)}px;padding:${rnd(30)}px}`,
  );
const styles = css => {
  const f = filler();
  f.splice(400, 0, css.replace(/\n\s*/g, ''));
  return f.join('');
};
const page = (
  name,
  title,
  body,
  viewport = 'width=device-width, initial-scale=1, viewport-fit=cover',
) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="${viewport}"><title>${title}</title><link rel="stylesheet" href="/app.css"><link rel="icon" href="data:,"></head><body data-page="${name}">${body}<script src="/app.js"></script></body></html>`;

const phone = {
  css: `*{box-sizing:border-box}body{margin:0;font:17px/1.4 system-ui,sans-serif;color:#2b1d14;background:#fffaf3}a{color:#b4511e}
    .top{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;padding:14px 20px;background:#2b1d14;color:#fff;z-index:2}.top a{color:#fff;padding:10px 0 10px 20px}main p a{display:inline-block;padding:10px 0}
    .menu{position:relative}.menu>button{height:44px;padding:0 14px;border:1px solid #fff5;border-radius:10px;background:none;color:#fff;font:inherit}
    .menu nav{display:none;position:absolute;right:0;top:44px;width:200px;background:#fff;border-radius:10px;box-shadow:0 6px 24px #0003}.menu.open nav{display:block}.menu nav a{display:block;padding:12px 16px;color:#b4511e}
    main{max-width:720px;margin:0 auto;padding:20px 20px 120px}ul{list-style:none;margin:0;padding:0}li{display:flex;align-items:center;gap:12px;padding:14px 0;border-bottom:1px solid #eadccb}li .n{flex:1}
    .btn{display:inline-block;height:44px;padding:10px 18px;border:0;border-radius:12px;background:#b4511e;color:#fff;font:600 17px/24px system-ui;text-decoration:none}
    .rm{height:44px;padding:0 12px;border:1px solid #b4511e;border-radius:10px;background:none;color:#b4511e;font:inherit;opacity:0;transition:opacity .15s}li:hover .rm,.rm:focus-visible{opacity:1}
    .bar{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:space-between;align-items:center;padding:12px 20px;background:#fff;border-top:1px solid #eadccb}
    .sheet{position:fixed;inset:0 0 auto 0;height:100vh;display:flex;flex-direction:column}.sheet .f{flex:1;overflow:auto;padding:20px}.sheet label{display:block;margin-bottom:16px}
    .sheet input{display:block;width:100%;height:44px;margin-top:4px;padding:0 12px;border:1px solid #cbb8a4;border-radius:10px;font:14px system-ui;background:#fff}.sheet footer{padding:12px 20px;border-top:1px solid #eadccb;background:#fffaf3}.pay{width:100%;height:52px}.pay:disabled{opacity:.5}`,
  js: `var P=[["flat","Flat white",4.2],["bun","Cinnamon bun",3.8],["oat","Oat cookie",2.5],["tea","Green tea",3.1]],$=function(s){return document.querySelector(s)},
    g=function(){return JSON.parse(localStorage.getItem("cart")||"[]")},s=function(x){localStorage.setItem("cart",JSON.stringify(x))},f=function(i){return P.find(function(p){return p[0]===i})},
    u=function(n){return"€"+n.toFixed(2)},T=function(){return g().reduce(function(a,i){return a+f(i)[2]},0)},k=document.body.dataset.page,M=$(".menu");
    if(M){M.addEventListener("pointerenter",function(e){"mouse"===e.pointerType&&M.classList.add("open")});M.addEventListener("pointerleave",function(){M.classList.remove("open")})}
    var R={home:function(){var l=$("#l");l.replaceChildren();P.forEach(function(p){var r=document.createElement("li");r.innerHTML='<span class="n">'+p[1]+"</span><span>"+u(p[2])+'</span><button class="btn" type="button">Add</button>';r.lastChild.onclick=function(){s(g().concat(p[0]));R.home()};l.append(r)});var c=g().length;$("#c").textContent=c+(1===c?" item, ":" items, ")+u(T())},
    cart:function(){var l=$("#l"),c=g();l.replaceChildren();c.forEach(function(i,n){var r=document.createElement("li");r.innerHTML='<span class="n">'+f(i)[1]+"</span><span>"+u(f(i)[2])+'</span><button class="rm" type="button">Remove</button>';r.lastChild.onclick=function(){s(g().filter(function(_,a){return a!==n}));R.cart()};l.append(r)});$("#t").textContent=c.length?"Total "+u(T()):"Your order is empty";$(".bar a").style.display=c.length?"":"none"},
    pay:function(){var b=$(".pay");b.textContent="Pay "+u(T());b.disabled=!g().length;$("form").onsubmit=function(e){e.preventDefault();fetch("/order",{method:"POST",body:JSON.stringify(g())}).then(function(){s([]);b.disabled=!0;b.textContent="Paid";$("#s").textContent="Paid. Thank you! Your order is ready in 5 minutes."})}},
    hours:function(){var on="granted"===Notification.permission;$("main").innerHTML='<h1>Opening hours</h1><p>Every day from 7:00 to 18:00.</p><p><a href="/">Back to the shop</a></p>'+(on?"<p>We will remind you.</p>":"")}};
    R[k]();addEventListener("pageshow",function(e){e.persisted&&R[k]()});`,
  pages: {
    '/': page(
      'home',
      'Corner Coffee',
      '<header class="top"><strong>Corner Coffee</strong><div class="menu"><button type="button">Menu</button><nav><a href="/cart">Your order</a><a href="/hours">Opening hours</a></nav></div></header><main><h1>What would you like?</h1><ul id="l"></ul></main><div class="bar"><span id="c"></span><a class="btn" href="/cart">View order</a></div>',
    ),
    '/cart': page(
      'cart',
      'Your order',
      '<header class="top"><strong>Your order</strong></header><main><ul id="l"></ul><p><a href="/">Add something else</a></p></main><div class="bar"><span id="t"></span><a class="btn" href="/checkout">Check out</a></div>',
    ),
    '/hours': page(
      'hours',
      'Opening hours',
      '<header class="top"><strong>Corner Coffee</strong></header><main></main>',
    ),
    '/checkout': page(
      'pay',
      'Checkout',
      '<form class="sheet"><header class="top"><strong>Checkout</strong><a href="/cart">Back</a></header><div class="f"><p id="s" role="status">Pay now, collect in 5 minutes.</p><label>Name<input name="name" autocomplete="name" required></label><label>Phone<input name="phone" type="tel" autocomplete="tel" required></label><label>Note (optional)<input name="note"></label></div><footer><button class="btn pay">Pay</button></footer></form>',
    ),
  },
};
const mac = {
  css: `*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d2433;background:#f6f7fb}header{padding:16px 24px;background:#1d2433;color:#fff}main{max-width:760px;margin:0 auto;padding:24px}section{margin-bottom:20px;padding:20px;background:#fff;border-radius:12px}h2{margin:0 0 10px;font-size:18px}
    button{height:38px;padding:0 16px;border:0;border-radius:8px;background:#3557d6;color:#fff;font:inherit}input{height:38px;padding:0 10px;border:1px solid #c5cad8;border-radius:8px;font:inherit}iframe{width:100%;height:110px;border:0}li{margin-bottom:8px}`,
  js: `var $=function(s){return document.querySelector(s)};
    $("#pf").onsubmit=function(e){e.preventDefault();fetch("/api/profile",{method:"POST",body:new FormData(e.target)}).then(function(){$("#ps").textContent="Saved."})};
    var l=$("#ad");["Main Street 1","Harbour Road 22"].forEach(function(a){var i=document.createElement("li");i.innerHTML="<span>"+a+'</span> <button type="button">Delete</button>';i.lastChild.setAttribute("aria-label","Delete "+a);i.lastChild.onclick=function(){confirm("Delete "+a+"?");i.remove();localStorage.setItem("gone-"+a,1);fetch("/api/addresses",{method:"POST",body:a})};localStorage.getItem("gone-"+a)||l.append(i)});
    customElements.define("gift-card",class extends HTMLElement{connectedCallback(){var r=this.attachShadow({mode:"open"}),b=Number(localStorage.getItem("gift")||20);r.innerHTML='<p>Balance: <b>€'+b+'</b></p><button type="button">Add €10</button> <button type="button">Use €10</button>';var q=r.querySelectorAll("button"),w=function(){r.querySelector("b").textContent="€"+b};q[0].onclick=function(){b+=10;localStorage.setItem("gift",b);fetch("/api/gift",{method:"POST",body:"10"});w()};q[1].onclick=function(){this.card.use(10);w()}}});
    var d=new Date("2026-12-31 6:00 PM");$("#dl").textContent="Your next delivery: "+d.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"});
    $("#of").textContent="Loading today's offer…";fetch("/api/offer").then(function(r){return r.json()}).then(function(o){$("#of").textContent=o.offer.title});`,
  pages: {
    '/': page(
      'account',
      'My account',
      `<header><strong>Corner Coffee: my account</strong></header><main>
      <section><h2>Today's offer</h2><p id="of"></p></section>
      <section><h2>Profile</h2><form id="pf"><label>Name <input name="name" value="Kim Berg" autocomplete="name" required></label> <button>Save profile</button> <span id="ps" role="status"></span></form></section>
      <section><h2>Addresses</h2><ul id="ad"></ul></section>
      <section><h2>Gift card</h2><gift-card></gift-card></section>
      <section><h2>Deliveries</h2><p id="dl"></p></section>
      <section><h2>Newsletter</h2><iframe title="Newsletter" src="/newsletter"></iframe></section></main>`,
      'width=device-width, initial-scale=1',
    ),
    '/newsletter': `<!doctype html><meta charset="utf-8"><title>Newsletter</title><body style="margin:0;font:16px system-ui"><form><label>Email <input name="email" type="email" autocomplete="email" required></label> <button>Subscribe</button></form><p role="status"></p><script>document.querySelector("form").onsubmit=function(e){e.preventDefault();var a={mail:this.email.value};document.querySelector("p").textContent="Thanks, we will write to "+a.email+"."}</script>`,
  },
};
const {css, js, pages} = {phone, mac}[site];
const files = {
  '/app.css': ['text/css', styles(css)],
  '/app.js': ['text/javascript', bundle(js)],
};
createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const send = (type, body, status = 200) => {
    res.writeHead(status, {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
    });
    res.end(body);
  };
  if (pages[path]) return send('text/html', pages[path]);
  if (files[path]) return send(...files[path]);
  if (path === '/order' || path === '/api/addresses' || path === '/api/gift')
    return send('application/json', '{"ok":true}');
  if (path === '/api/profile')
    return send('application/json', '{"error":"database is read-only"}', 500);
  if (path === '/api/offer')
    return send(
      'application/json',
      '{"offers":[{"title":"Two buns for one"}]}',
    );
  send('text/plain', 'Not found', 404);
}).listen(port);
