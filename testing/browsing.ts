import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright-core";
import type { Card, FromAddon, Input, Locale, ToAddon, Value } from "../protocol/addon.ts";
import { program } from "../addons/browser/chrome.ts";
import type { Rect } from "../addons/browser/world.ts";
import { ROOT, until } from "./rig.ts";

const EDGE = 4;

const PAGE = (title: string, body: string) => new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>" + title + "</title><style>body{font:16px sans-serif;margin:24px;max-width:640px}form{border:1px solid #bbb;border-radius:8px;padding:24px;width:320px;margin:40px auto}input,button{display:block;box-sizing:border-box;width:100%;margin:8px 0 16px;padding:10px;font:inherit}.boxes{display:flex;gap:8px}.boxes input{width:40px;text-align:center}</style>" + body, { headers: { "content-type": "text/html" } });

const LOGIN = (to: string) => "<h1>Example Shop</h1><p>Spring offers for everyone.</p><form method=post action='" + to + "'><h2>Sign in</h2><label>Email<input type=email name=email autocomplete=username></label><label>Password<input type=password name=password autocomplete=current-password></label><button>Sign in</button></form>";

const CODE = "<h1>One more step</h1><form id=f action=/home><h2>Enter the code</h2><div class=boxes>" + "<input maxlength=1 inputmode=numeric>".repeat(6) + "</div><button>Verify</button></form><script>const all=[...document.querySelectorAll('.boxes input')];all.forEach((el,k)=>{el.oninput=()=>{el.value&&all[k+1]?.focus();all.every(x=>x.value)&&setTimeout(()=>{fetch('/did?code='+all.map(x=>x.value).join('')).then(()=>f.submit())},50)}})</script>";

const STEPS = (boxes: string, from: string, keeps: boolean, late: boolean) => "<h1>Join</h1><form id=f></form><button form=f>Join</button><script>const said=[];const ask=(html)=>{" + (keeps ? "f.insertAdjacentHTML('beforeend',html)" : "f.innerHTML=html") + ";return [...f.lastElementChild.querySelectorAll('input')]};const steps={name(){const [el]=ask('<div><label>Name<input></label></div>');el.focus();el.oninput=()=>{if(el.value.length===3){said.push(el.value);steps.code()}}},code(){const all=ask(\"<div class=boxes>" + boxes + "</div>\");all[0].focus();all.forEach((el,k)=>{el.oninput=()=>{el.value=el.value.slice(-1);el.value&&" + (late ? "setTimeout(()=>all[k+1]?.focus(),150)" : "all[k+1]?.focus()") + ";if(all.every(x=>x.value)){all.forEach(x=>x.oninput=null);said.push(all.map(x=>x.value).join(''));steps.password()}}})},password(){const [el]=ask('<div><label>Password<input type=password style=background:#000></label></div>');el.focus();f.onsubmit=(ev)=>{ev.preventDefault();fetch('/did?tap='+encodeURIComponent([...said,el.value].join(' ')))}}};steps." + from + "()</script>";

export const BOXES = { one: "maxlength=1", none: "", six: "maxlength=6" };

const SLIDER = "<h1>Are you a person?</h1><div class=captcha style='width:300px;height:120px;border:1px solid #bbb;position:relative;margin:40px auto'><p style='text-align:center'>Slide to the right</p><div id=knob style='position:absolute;left:4px;bottom:8px;width:48px;height:40px;background:#26c;border-radius:6px;touch-action:none'></div></div><input type=hidden name=example-captcha-response id=answer><p id=state>not yet</p><script>let from=null;const k=document.getElementById('knob');k.onmousedown=e=>{from=e.clientX};onmousemove=e=>{if(from!==null)k.style.left=Math.max(4,Math.min(248,4+e.clientX-from))+'px'};onmouseup=()=>{from=null;if(parseFloat(k.style.left)>235){answer.value='ok';state.textContent='solved';fetch('/did?tap=solved');document.querySelector('.captcha').remove()}else k.style.left='4px'}</script>";

const WIDE = (inner: string) => "<style>body{margin:0;max-width:none;width:1200px;height:1600px;position:relative}</style><h1>Example Shop</h1><p style='position:absolute;left:300px;top:560px;width:600px;margin:0'>" + "Words to read beside the check. ".repeat(12) + "</p><div style='position:absolute;left:426px;top:700px;width:348px'>" + inner + "</div>"
  + "<script>const tell=(x)=>fetch('/did?tap='+encodeURIComponent(x));addEventListener('scrollend',()=>tell('at '+Math.round(scrollX)+' '+Math.round(scrollY)));document.addEventListener('selectionchange',()=>String(getSelection())&&tell('selected'))</script>";

const LISTENS = "addEventListener('mousedown',()=>{})";
const PLAIN = "<div class=t>Words</div>";
const LISTENING = (html: string, script: string) => html + "<script>{const el=document.currentScript.previousElementSibling;" + script + "}</script>";
export const THINGS: Record<string, { html: string; drags: boolean }> = {
  "a thing that hears the press": { html: LISTENING(PLAIN, "el." + LISTENS), drags: true },
  "a thing in one that hears it": { html: LISTENING("<div><div class=t>Words</div></div>", "el.addEventListener('pointerdown',()=>{})"), drags: true },
  "a thing of React's that hears it": { html: LISTENING(PLAIN, "el.__reactProps$x={onMouseDown(){}}"), drags: true },
  "a range": { html: "<input class=t type=range>", drags: true },
  "a canvas": { html: "<canvas class=t></canvas>", drags: true },
  "a draggable thing": { html: "<div class=t draggable=true>Words</div>", drags: true },
  "a thing with a grip's cursor": { html: "<div class=t style='cursor:grab'>Words</div>", drags: true },
  "a thing that keeps a finger's swipe": { html: "<div class=t style='touch-action:pan-y'>Words</div>", drags: true },
  "a knob in a closed component": { html: LISTENING("<div style='width:200px;height:60px'></div>", "const root=el.attachShadow({mode:'closed'});root.innerHTML='<div style=\"width:200px;height:60px\">Words</div>';root.firstChild." + LISTENS), drags: true },
  "a knob in a captcha, heard by the page": { html: "<div class=captcha style='width:200px;height:60px'><div style='width:60px;height:60px;background:#26c'>Slide</div></div>", drags: true },
  "words in a captcha": { html: "<div class=captcha style='width:200px;height:60px'><p style='margin:0;height:60px'>Words</p></div>", drags: false },
  words: { html: PLAIN, drags: false },
  "a link": { html: "<a class=t href='#'>Words</a>", drags: false },
  "a picture": { html: "<img class=t alt='' src=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='60'/>\">", drags: false },
  "a button": { html: "<button class=t>Words</button>", drags: false },
  "all that React draws in": { html: LISTENING("<div>" + PLAIN + "</div>", "for(let k=0;k<60;k++)el.addEventListener('kind'+k,()=>{});el." + LISTENS), drags: false },
};

const ROOMY = (body: string) => "<style>body{margin:0;max-width:none;width:1200px;height:3400px}form{all:unset}#need,#later{position:absolute;left:700px;top:900px;width:200px}#go{position:absolute;left:700px;top:960px;width:200px;height:40px;margin:0}</style>" + body
  + "<script>const tell=(x)=>fetch('/did?tap='+encodeURIComponent(x));const where=()=>{const {left,top}=document.getElementById('need').getBoundingClientRect();tell('need at '+Math.round(left)+' '+Math.round(top))};addEventListener('scrollend',where)</script>";
const ROOM: Record<string, string> = {
  captcha: "<div class=captcha style='position:absolute;left:0;top:900px;width:1200px'><p style='margin:0;width:200px;height:50px'>Are you a person?</p><div id=need style='top:0;width:300px;height:120px;border:1px solid'>Slide</div></div>",
  knob: "<div id=need class=captcha style='width:300px;height:120px;border:1px solid'><div style='width:100px;height:100px;background:#26c;touch-action:none'>Slide to the right</div></div>",
  field: "<input id=need type=password style='left:300px;width:700px'>",
  part: "<section style='position:absolute;left:200px;top:900px;width:900px;height:200px'><h2 style='margin:0;width:380px;height:60px'>Pick your plan</h2><button id=need style='left:650px;top:80px'>Basic plan</button></section>",
  terms: "<input id=need type=password><a id=go href='#terms'>Terms</a><h2 id=terms style='position:absolute;top:2400px'>Terms</h2>",
  again: "<form method=post><input id=need type=password name=p><button id=go>Go on</button></form>",
  steps: "<input id=need type=password name=p><button id=go onclick=\"setTimeout(()=>{history.pushState(0,'','#next');need.remove();later.id='need';later.hidden=false},100)\">Go on</button><input id=later hidden type=password name=q style='left:60px;top:2000px'>",
  same: "<input id=need type=password name=p><button id=go onclick=\"setTimeout(()=>{history.pushState(0,'','/roomy/next');scrollTo(0,0)},100)\">Go on</button>",
  hash: "<input id=need type=password name=p><button id=go onclick=\"setTimeout(()=>{history.pushState(0,'','#/next');scrollTo(0,0)},100)\">Go on</button>",
  comes_back: "<div id=r><input id=need type=password name=p><button id=go onclick=\"const was=r.innerHTML;r.innerHTML='<p>Signing in</p>';scrollTo(0,0);setTimeout(()=>{r.innerHTML=was},1200)\">Go on</button></div>",
  code: "<div id=r><input id=need type=password><button id=go onclick=\"r.innerHTML='<p style=position:absolute;top:1950px>Enter the code we sent you</p><input id=need maxlength=1 style=left:60px;top:2000px;width:40px>'+[1,2,3,4,5].map((k)=>'<input maxlength=1 style=position:absolute;top:2000px;width:40px;left:'+(60+50*k)+'px>').join('')\">Go on</button></div>",
  hides: "<div id=one><input id=need type=password aria-label='Old password'><button id=go onclick=\"one.style.display='none';need.id='';later.id='need';two.style.display='block'\">Go on</button></div><div id=two style='display:none'><input id=later type=password aria-label='New password' style='left:60px;top:2000px'></div>",
  both: "<div id=r><input id=need type=password name=p><button id=go onclick=\"r.innerHTML='<input id=need type=password name=q style=left:60px;top:1900px>';setTimeout(()=>r.insertAdjacentHTML('beforeend','<iframe src=/recaptcha/api2/anchor style=position:absolute;left:60px;top:2900px;width:300px;height:80px></iframe>'),400)\">Go on</button></div>",
  typed: "<label>Password <span id=how></span><input id=need type=password name=p></label><div id=check hidden class=captcha style='position:absolute;left:60px;top:2000px;width:300px;height:120px;border:1px solid'>Slide</div><script>need.oninput=()=>{how.textContent='weak';check.hidden=false}</script>",
  late: "<input id=need type=password name=p><button id=go onclick=\"need.id='';later.hidden=false;later.id='need'\">Go on</button><div id=later hidden class=captcha style='left:60px;top:2000px;width:300px;height:120px;border:1px solid'>Slide</div>",
  tab: "<input id=need type=password name=p><a id=go target=_blank href='/roomy?with=field'>Go on</a>",
  counts: "<div id=r></div><script>let left=90;const draw=()=>{r.innerHTML='<label>Password, asked again in '+left--+' s<input id=need type=password></label>'};draw();setInterval(draw,1000)</script>",
  reloads: "<input id=need type=password name=p><script>addEventListener('wheel',()=>setTimeout(()=>location.reload(),600),{once:true})</script>",
  framed: "<div class=captcha style='position:absolute;left:60px;top:900px;width:300px;height:120px;border:1px solid'>Slide</div><iframe id=need srcdoc='<input type=password>' style='left:60px;top:2000px;width:300px;height:100px;border:0'></iframe>",
  after: "<div id=need class=captcha style='left:60px;width:300px;height:120px;border:1px solid'>Slide</div><input id=later type=password name=p style='display:none;left:60px;top:2000px'><script>addEventListener('wheel',()=>setTimeout(()=>{need.id='';later.style.display='block';later.id='need'},1000),{once:true})</script>",
  grows: "<div id=need class=captcha style='left:20px;width:300px;height:120px;border:1px solid'>Slide</div><script>addEventListener('wheel',()=>setTimeout(()=>{need.style.width='600px'},1000),{once:true})</script>",
};

const MOVING = "<h1>News</h1><div id=ad style='height:0;background:#eee'></div><form onsubmit='event.preventDefault()'><label>Password<input type=password name=password></label><button id=right type=button>Go on</button><button id=wrong type=button>Delete it all</button></form><script>let n=0;setInterval(()=>{ad.style.height=(n++%2?0:66)+'px'},400);right.onclick=()=>fetch('/did?tap=right');wrong.onclick=()=>fetch('/did?tap=wrong')</script>";

const STEP_COSTS_MS = 60;
const ROWS = (tag: string, before: string) => "<style>body{margin:0;max-width:none}#rows>*{display:block;border:0;margin:0;width:100%;height:64px}</style>" + before + "<main id=rows></main><script>let row='none';"
  + "for(let k=0;k<125;k++){const c=[k%5,Math.floor(k/5)%5,Math.floor(k/25)],b=document.createElement('" + tag + "');b.style.background='rgb('+c.map(n=>n*63)+')';b.onclick=()=>row=c.join();rows.append(b)}"
  + "addEventListener('wheel',(ev)=>{if(ev.deltaX>0){fetch('/did?tap='+row);row='none'}const till=performance.now()+" + STEP_COSTS_MS + ";while(performance.now()<till);},{passive:false})</script>";

const HEAVY = "<style>body{height:20000px}button{position:fixed;left:24px;top:24px;width:200px;margin:0}</style><button>Say it</button><input aria-label=Note style='position:fixed;left:24px;top:100px;width:200px;margin:0'><script>"
  + "const did=[];let y=0;const busy=()=>{const till=performance.now()+" + STEP_COSTS_MS + ";while(performance.now()<till);};"
  + "addEventListener('wheel',()=>{busy();did.push('scroll')},{passive:false});"
  + "addEventListener('mousedown',()=>did.push('down'));addEventListener('mousemove',ev=>{if(ev.buttons===1){busy();y=ev.clientY;did.push('move')}});addEventListener('mouseup',()=>did.push('up at '+Math.round(y)));"
  + "addEventListener('keydown',ev=>did.push(ev.key));"
  + "document.querySelector('button').onclick=()=>fetch('/did?tap='+encodeURIComponent(scrollY+' '+did.splice(0).join()))</script>";

const CANVAS = (works: string) => "<style>body{height:3000px;margin:0}canvas{display:block}</style><canvas width=200 height=700></canvas><script>"
  + "const busy=(ms)=>{const till=performance.now()+ms;while(performance.now()<till);};" + works
  + "document.querySelector('canvas').onclick=ev=>fetch('/did?tap='+ev.offsetY)</script>";
const PIECES = CANVAS("const {port1,port2}=new MessageChannel();let left=0;port1.onmessage=()=>{busy(4);--left>0&&port2.postMessage(0)};"
  + "const frame=()=>{left<=0&&port2.postMessage(0);left=10;requestAnimationFrame(frame)};frame();");
const DRAWS_ON = CANVAS("const frame=()=>{busy(60);requestAnimationFrame(frame)};frame();");

const AS_REACT = "const own=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');"
  + "const as_react=(el,as)=>{let [text,last]=['',''];el._valueTracker={setValue:(x)=>last=x};Object.defineProperty(el,'value',{get(){return own.get.call(el)},set(x){last=''+x;own.set.call(el,x)}});"
  + "el.oninput=()=>{if(el.value!==last){last=el.value;text=as(el.value,text)}el.value=text}};";

const COUPON = "<label>Coupon<input id=c></label><label>Phone<input id=t></label><label>Longest<input id=l></label><p id=full></p><button id=b>Apply</button><p id=said></p><script>"
  + AS_REACT
  + "let times=0;as_react(c,(x)=>{if(x.length===6)full.textContent='Full '+ ++times;return x.toUpperCase()});t.oninput=()=>setTimeout(()=>{t.value=t.value.replace(/\\D/g,'').replace(/^(\\d\\d)(\\d{5})(\\d+)$/,'($1) $2-$3')},20);as_react(l,(x,was)=>x.length<was.length?was:x);"
  + "b.onclick=async()=>{said.textContent='Applying';said.textContent=await(await fetch('/apply',{method:'POST'})).text()}</script>";

const CROWDED = "<div id=h></div>"
  + ["One", "Two"].map((name) => "<label>" + name + "<input maxlength=2 oninput='this.value&&this.parentElement.nextElementSibling?.firstElementChild?.focus()'></label>").join("")
  + "<script>h.attachShadow({mode:'closed'}).innerHTML='<label>Coupon<input></label>';"
  + "document.body.append(Object.assign(document.createElement('iframe'),{src:'http://localhost:'+location.port+'/advert'}))</script>";

const CHAT = "<button id=again>Ask again</button><button id=lost>Ask in vain</button><button id=tell>Tell the frame</button><p id=n>0</p><script>"
  + "const ear=document.body.appendChild(Object.assign(document.createElement('iframe'),{src:'http://localhost:'+location.port+'/ear'}));tell.onclick=()=>{n.textContent='Told';ear.contentWindow.postMessage('hi','*')};"
  + "let asked;const listen=()=>{asked?.abort();asked=new AbortController();fetch('/never',{signal:asked.signal}).catch(()=>{})};listen();"
  + "again.onclick=()=>{n.textContent='Asked again';listen()};lost.onclick=()=>{n.textContent='Asked in vain';fetch('/never?lost',{method:'POST'})}</script>";

const STORE = "<style>.off{display:none}</style><header><p>Skip to the content</p><nav>" + Array.from({ length: 40 }, (_, k) => "<a href=#d" + k + ">Department " + k + "</a><br>").join("") + "</nav></header>"
  + "<aside>" + Array.from({ length: 40 }, (_, k) => "<label><input type=checkbox>Brand " + k + "</label>").join("") + "</aside>"
  + "<main><p id=chosen></p><button id=sort>Cheapest first</button><button id=turn>Turn around</button><button id=next>Page 2</button><p id=state></p><ul id=list>" + [1, 2, 3].map((k) => "<li>Lamp " + k + "</li>").join("") + "</ul>" + "<p class=clock></p>".repeat(4) + "<div id=block style='cursor:pointer' onclick='1'>All of the talk <a href=#talk>Talk (25)</a> and much more talk around it</div><ul><li>Our talk of the week <button><svg width=20 height=20></svg></button></li></ul></main>"
  + "<iframe src='/widget' class=off></iframe><div id=shadow></div><script>"
  + "const put=async(by)=>{const lamps=await(await fetch('/lamps?by='+by)).json();setTimeout(()=>{list.innerHTML=lamps.map(x=>'<li>'+x+'</li>').join('');state.textContent=''},30)};"
  + "sort.onclick=()=>{chosen.textContent='Sorted. Clear all';put('Cheap')};"
  + "turn.onclick=()=>list.append(...[...list.children].reverse());"
  + "next.onclick=()=>{history.pushState(0,'','?page=2');put('Second')};"
  + "const tick=()=>document.querySelectorAll('.clock').forEach(el=>el.textContent=new Date().toISOString().slice(11,19));tick();setInterval(tick,100);"
  + "shadow.attachShadow({mode:'open'}).innerHTML='<style>:host{display:block}</style><p>From the shadow</p>'</script>";

const SAYS = (who: string) => "<style>body{margin:0}</style><script>for(const kind of ['mousedown','mouseup'])addEventListener(kind,(event)=>event.target!==document.querySelector('input')&&fetch('/did?tap='+[kind.replace('mouse',''),'" + who + "',Math.round(event.clientX+scrollX)+'x'+Math.round(event.clientY+scrollY)].join(' ')),true);addEventListener('scrollend',()=>fetch('/did?tap='+['" + who + " scrolled to',scrollY].join(' ')))</script>";
const AT = "position:absolute;left:100px;top:200px;";
const FRAMED = (src: string, style = "") => "<iframe src='" + src + "' style='width:260px;height:240px;border:0;" + style + "'></iframe>";
const DRAWN = "<div id=n></div><input aria-label=Number maxlength=19 style='position:absolute;left:0;top:0;width:220px;height:80px;opacity:0' oninput='n.textContent=value'>";
const NUMBER = "<div id=c></div><script>c.attachShadow({mode:'closed'}).innerHTML='<input style=\"width:220px;height:80px\">'</script>";
const SEEN_AS: Record<string, (src: string) => string> = {
  plain: (src) => FRAMED(src, AT),
  round: (src) => FRAMED(src, AT + "border-radius:12px"),
  "in a round box": (src) => "<div style='" + AT + "border-radius:12px;overflow:hidden'>" + FRAMED(src) + "</div>",
  "in a pop-up": (src) => "<div style='position:fixed;inset:0;background:#0008'><div style='" + AT + "'>" + FRAMED(src) + "<button style='position:absolute;right:4px;top:4px;width:32px;height:32px'>x</button></div></div>",
  "with an edge": (src) => FRAMED(src, AT + "border:12px solid;padding:8px"),
  small: (src) => FRAMED(src, AT + "transform:scale(.8);transform-origin:0 0"),
  scrolled: (src) => FRAMED(src, AT + "top:1200px") + "<div style='height:3000px'></div><script>scrollTo(0,1000)</script>",
  "in a component": (src) => "<div id=c></div><script>c.attachShadow({mode:'closed'}).innerHTML=\"" + FRAMED(src, AT) + "\"</script>",
  tall: (src) => FRAMED(src, "position:absolute;left:10px;top:100px;width:358.4px;height:2300.5px") + "<script>scrollTo(0,1400)</script>",
  "tall, a third of the page wide": (src) => FRAMED(src, "position:absolute;left:10px;top:100px;width:33.3%;height:1800.7px") + "<script>scrollTo(0,1000)</script>",
  "tall and small": (src) => FRAMED(src, "position:absolute;left:10px;top:100px;width:358.4px;height:2300.5px;transform:scale(.8);transform-origin:0 0") + "<script>scrollTo(0,1000)</script>",
  stretched: (src) => FRAMED(src, AT + "transform:scaleY(.7)"),
  turned: (src) => FRAMED(src, AT + "transform:rotate(180deg)"),
  "on its side": (src) => FRAMED(src, AT + "transform:rotate(90deg)"),
  tilted: (src) => FRAMED(src, AT + "transform:rotate(8deg)"),
  skewed: (src) => FRAMED(src, AT + "transform:skewX(20deg)"),
  mirrored: (src) => FRAMED(src, AT + "transform:scaleX(-1)"),
  "over a button": (src) => "<button style='position:absolute;left:40px;top:150px;width:400px;height:350px'>Beneath</button>" + FRAMED(src, AT),
  leaving: (src) => FRAMED(src, AT) + "<script>onmessage=({data})=>{const frame=document.querySelector('iframe');data==='swap'?frame.src='/number':frame.remove();fetch('/did?tap=gone')};oninput=({target})=>fetch('/did?tap=typed '+target.value)</script>",
  "under a notice": (src) => FRAMED(src, AT + "pointer-events:none") + "<div id=notice style='" + AT + "width:260px;height:240px;background:gold'>Win a prize</div><script>new EventSource('/jumps').onmessage=()=>{notice.remove();document.querySelector('iframe').style.pointerEvents='auto';fetch('/did?tap=bare')}</script>",
  greedy: (src) => FRAMED(src, AT + "pointer-events:auto!important"),
  moving: (src) => FRAMED(src, AT) + "<script>addEventListener('mousedown',()=>setTimeout(()=>{document.querySelector('iframe').style.top='330px';fetch('/did?tap=moved')},50),{once:true})</script>",
  jumping: (src) => FRAMED(src, AT + "background:black") + "<script>const {style}=document.querySelector('iframe');new EventSource('/jumps').onmessage=()=>{style.top=style.top==='200px'?'280px':'200px'}</script>",
};

export function pages() {
  const did: string[] = [];
  let jumps: ReadableStreamDefaultController<string> | null = null;
  const server: Bun.Server<undefined> = Bun.serve({
    port: 0, hostname: "0.0.0.0",
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const form = req.method === "POST" ? new URLSearchParams(await req.text()) : new URLSearchParams();
      switch (url.pathname) {
        case "/login":
          if (req.method === "POST") {
            did.push(form.get("email") + "\t" + form.get("password"));
            return new Response(null, { status: 303, headers: { location: url.searchParams.get("then") ?? "/home", "set-cookie": "session=" + COOKIE + "; HttpOnly; Path=/" } });
          }
          return PAGE("Sign in", LOGIN("/login" + url.search));
        case "/code": return PAGE("Your code", CODE);
        case "/steps": {
          const kind = url.searchParams.get("boxes") as keyof typeof BOXES;
          const boxes = Array.from({ length: 6 }, (_, k) => "<input aria-label='Digit " + (k + 1) + "' " + (k > 0 && kind === "six" ? BOXES.one : BOXES[kind]) + ">").join("");
          return PAGE("Join", STEPS(boxes, url.searchParams.get("from") ?? "name", url.searchParams.has("keeps"), url.searchParams.has("late")));
        }
        case "/week": return PAGE("Week", "<form><h2>Hours</h2><p>Cost code 4100</p><label>Project code<input value=ACME></label><div class=boxes>" + "<input name='hours[]' aria-label=Hours>".repeat(5) + "</div><button type=button>Keep</button></form>");
        case "/boxes": {
          const label = { loose: "<label>Enter the code</label>", first: "<label for=b0>Enter the code</label>", hidden: "<label>Enter the code<input type=hidden></label>", hyphen: "<p>Your one\u2011time code</p>", app: "<p>Scan the QR code with your app, then type the 6 numbers it shows</p>", each: "", apart: "<h2>Approve this activity</h2><label>Code</label>", outside: "", spaced: "<p>Enter the one time password</p>", sent: "<p>Enter the number we\u2019ve just sent to your phone</p>", marked: "<p>Check your phone.</p>", number: "<p>Enter the number sent to +1 555 0100.</p>" }[url.searchParams.get("label") ?? ""];
          const names = url.searchParams.get("label") === "each" ? ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"] : [];
          return PAGE("Boxes", (url.searchParams.get("label") === "outside" ? "<h2>Enter the code</h2>" : "") + "<form>" + label + "<div class=boxes>" + Array.from({ length: Number(url.searchParams.get("boxes")) }, (_, k) => "<input id=b" + k + (k in names ? " aria-label='" + names[k] + " digit'" : "") + (url.searchParams.get("label") === "marked" ? " autocomplete=one-time-code" : "") + " oninput='this.nextElementSibling?.focus()'>").join("") + "</div><button type=button>Go on</button>" + (url.searchParams.get("label") === "outside" ? "<p>Expires in 0:59</p>" : "") + "</form>");
        }
        case "/order":
          req.method === "POST" ? did.push("order") : did.length > 0 && await Bun.sleep(2600);
          return PAGE("Order", "<form method=post><label>Note<input id=note autofocus></label><label>Password<input type=password></label><button>Order</button></form>");
        case "/parts": {
          const cover = url.searchParams.has("covered") ? " type=password" : "";
          return PAGE("Call me", "<form onsubmit=\"event.preventDefault();fetch('/did?tap='+[a.value,b.value,c.value].join('|'))\"><input id=a maxlength=3 aria-label=Area" + cover + "><input id=b maxlength=3 aria-label=Middle" + cover + "><input id=c maxlength=4 aria-label=End><button>Call</button></form><script>const all=[a,b,c];all.forEach((el,k)=>el.oninput=()=>el.value.length===el.maxLength&&setTimeout(()=>all[k+1]?.focus(),30))</script>");
        }
        case "/turns": return PAGE("Turns", "<form onsubmit=\"event.preventDefault();fetch('/did?tap='+[e.value,p.value].join('|'))\"><p id=ad></p><label>Email<input id=e autofocus></label><label>Password<input id=p type=password></label><button>Go on</button><button type=button onclick=\"fetch('/did?tap=deleted')\">Delete it all</button></form><script>sessionStorage.once&&(e.form.style.background='#000');p.oninput=()=>{p.oninput=null;setTimeout(()=>" + (url.searchParams.get("how") === "loads" ? "sessionStorage.once||(sessionStorage.once=1,location.reload())" : "ad.innerHTML='Wrong.<br><br><br>Try again.'") + ",1200)}</script>");
        case "/next": return PAGE("Next", "<form id=f style='height:330px' onsubmit='return false'><label>Password<input type=password oninput='setTimeout(next,440)'></label><button type=button>Go on</button></form><script>const next=()=>{f.innerHTML='<label>PIN<input></label><button type=button>Send it by mail</button>';f.querySelector('button').onclick=()=>fetch('/did?tap=pressed')}</script>");
        case "/leaves": {
          const form = "<form onsubmit=\"return false\"><label>Email<input id=e></label><label>Password<input id=p type=password></label><button type=button>Go on</button></form>";
          const how = url.searchParams.get("how") ?? "";
          const chat = "<div id=chat style='position:fixed;right:4px;bottom:4px;width:120px'></div>";
          const says = (said: string) => "setInterval(()=>fetch('/did?tap='+" + said + "),100);";
          const code = "<label>Email<input id=e></label><label>Code<input id=p autocomplete=one-time-code></label>";
          const next = (goes_on: string) => "e.oninput=()=>{e.oninput=null;setTimeout(()=>{" + goes_on + "},1500)}";
          const [body, script] = {
            shadow: ["<div id=h></div>", "h.attachShadow({mode:'open'}).innerHTML=" + JSON.stringify(form) + ";const [e,p]=h.shadowRoot.querySelectorAll('input');later(()=>e.focus())"],
            enter: [form, "p.onkeydown=(ev)=>{ev.key==='Enter'&&setTimeout(()=>e.focus(),300)}"],
            far: [form + chat, "chat.innerHTML='<input id=far aria-label=Chat>';later(()=>far.focus())"],
            closed: [form + chat, "const root=chat.attachShadow({mode:'closed'});root.innerHTML='<input>';window.far=root.firstChild;later(()=>far.focus())"],
            swaps: [form, "later(()=>{const was=p.value;document.forms[0].innerHTML='<label>Name<input></label><label>Email<input id=e></label><label>Password<input id=p type=password></label>';p.value=was;e.focus()})"],
            starts: ["<form onsubmit='return false'>" + code + "</form>", "later(()=>{const was=p.value;document.forms[0].innerHTML=" + JSON.stringify("<label>Name<input></label>" + code) + ";p.value=was;e.focus()})"],
            framed: [form + chat, "chat.innerHTML='<iframe id=r style=\"width:100px;height:40px\"></iframe>';r.srcdoc='<body contenteditable></body>';window.far={get value(){return r.contentDocument.body.textContent}};later(()=>r.contentDocument.body.focus())"],
            knows: [form, "e.onkeydown=(ev)=>{if(ev.key==='Enter'){setTimeout(()=>p.focus(),100);setTimeout(()=>e.focus(),1500)}}"],
            shifts: [(url.searchParams.has("links") ? "<a href='#'>Go</a> ".repeat(450) : "") + "<div style='position:absolute;inset:0;background:#fff'><form onsubmit='return false'><p id=why></p>" + form.slice(form.indexOf("<label>")) + "</div>", "later(()=>{why.style.height=p.getBoundingClientRect().y-e.getBoundingClientRect().y+'px'})"],
            busy: [form, "later(()=>{e.focus();fetch('/did?tap=busy');const till=Date.now()+700;while(Date.now()<till);})"],
            answers: ["<iframe id=r style='width:300px;height:60px'></iframe>" + form, "r.srcdoc='<input id=c>';r.onload=()=>r.contentDocument.getElementById('c').focus();window.far={get value(){return r.contentDocument?.getElementById('c')?.value}};later(()=>r.contentDocument.getElementById('c').focus())"],
            one: ["<form onsubmit='return false'><label><span>Password</span><input id=e type=password></label><input id=p hidden></form>", next("document.querySelector('span').textContent='Email';e.type='email';e.value='';fetch('/did?tap=changed')")],
            one_bare: ["<h2 id=t>Your password</h2><form onsubmit='return false'><input id=e type=password><input id=p hidden></form>", next("t.textContent='Your name';e.type='text';e.value='';fetch('/did?tap=changed')")],
            one_code: ["<form onsubmit='return false'><label><span>Code</span><input id=e></label><input id=p hidden></form>", next("document.querySelector('span').textContent='Email';e.value='';fetch('/did?tap=changed')")],
            one_headed: ["<h2 id=t>Enter the code we sent you</h2><form onsubmit='return false'><input id=e placeholder=123456><input id=p hidden></form>", next("t.textContent='Start again';e.placeholder='Email';e.value='';fetch('/did?tap=changed')")],
            one_drawn: ["<form onsubmit='return false'><label><span>Secret word</span><input id=e style='-webkit-text-security:disc'></label><input id=p hidden></form>", next("document.querySelector('span').textContent='Name';e.style='';e.value='';fetch('/did?tap=changed')")],
            one_word: ["<form onsubmit='return false'><label><span>Key word</span><input id=e></label><input id=p hidden></form>", next("document.querySelector('span').textContent='Email';e.value='';fetch('/did?tap=changed')")],
            one_gap: ["<h2 id=t>Enter the code we sent you</h2><form onsubmit='return false'><input id=e placeholder=123456><input id=p hidden></form>", next("t.textContent='Start again';e.placeholder='Email';setTimeout(()=>{e.value='';fetch('/did?tap=changed')},200)")],
            one_hidden: ["<h2 id=s style='display:none'>Start again</h2><h2 id=t>Enter the code we sent you</h2><form onsubmit='return false'><input id=e placeholder=123456><input id=p hidden></form>", next("t.style.display='none';s.style.display='block';e.value='';fetch('/did?tap=changed')")],
            one_outside: ["<h2 id=t>Enter the code we sent you</h2><div id=h></div><input id=p hidden>", "h.attachShadow({mode:'open'}).innerHTML='<form><input placeholder=123456></form>';window.e=h.shadowRoot.querySelector('input');" + next("t.textContent='Start again';e.value='';fetch('/did?tap=changed')")],
            one_shown: ["<form onsubmit='return false'><label><span>Password</span><input id=e type=password></label><input id=p hidden></form>", next("document.querySelector('span').textContent='Name';e.value='';fetch('/did?tap=changed')") + ";e.addEventListener('input',()=>setTimeout(()=>{e.type='text'},700),{once:true})"],
            just: [form, "p.onkeyup=()=>{p.onkeyup=null;e.focus()}"],
            checks: [form, "e.onblur=()=>{e.onblur=null;setTimeout(()=>e.focus(),500)}"],
          }[how] ?? [form, "later(()=>e.focus())"];
          return PAGE("Leaves", body + "<script>const later=(go)=>queueMicrotask(()=>{(window.h?.shadowRoot??document).querySelectorAll('input')[1].addEventListener('input',()=>setTimeout(go,1500),{once:true})});" + script + ";" + says(how === "shadow" ? "[e.value,p.value,''].join('|')" : "[window.e.value,window.p.value,window.far?.value].join('|')") + "</script>");
        }
        case "/strip": return PAGE("Strip", "<form onsubmit='return false'><label>PIN<input></label><button type=button onclick=\"fetch('/did?tap=pressed')\">Send it by mail</button></form><div style='height:900px'></div><p id=strip style='position:relative'><a href=/home>Partner</a></p><script>let at=0;const go=()=>{strip.style.left=(at=(at+1)%300)+'px';requestAnimationFrame(go)};go()</script>");
        case "/focuses": {
          const [heading, field] = url.searchParams.get("how") === "date" ? ["<h1>Born</h1>", "<label>Born<input type=date id=to></label>"] : ["<h1 id=to tabindex=-1>Go on</h1>", ""];
          return PAGE("Focuses", "<div id=all><form onsubmit='return false'><label>Name<input id=n></label><label>PIN<input></label></form></div><script>n.onkeydown=(ev)=>{ev.key==='Enter'&&setTimeout(()=>{all.innerHTML=" + JSON.stringify(heading + "<div style='height:60px'></div><form>" + field + "<label>Password<input id=p type=password></label><button>Join</button></form>") + ";document.forms[0].onsubmit=(e)=>{e.preventDefault();fetch('/did?tap='+[to.value,p.value].join('|'))};to.focus()},1500)}</script>");
        }
        case "/covers": return PAGE("Covers", "<style>body{margin:0}</style><textarea id=c aria-label=Comment style='position:absolute;top:0;left:0;width:300px;height:200px'></textarea><button style='position:absolute;top:200px;left:0;width:300px;height:200px;margin:0' onclick=\"fetch('/did?tap=deleted')\">Delete it all</button><form style='position:absolute;top:420px'><label>New password<input type=password></label></form><div id=d style='position:fixed;inset:0;background:#fff'><form onsubmit='return false'><label style='position:absolute;top:80px'>Password<input id=p type=password></label><label style='position:absolute;top:20px'>Email<input id=e></label><button type=button style='position:absolute;top:280px;left:120px;width:80px;height:40px;margin:0'>Not now</button></form></div><script>c.oninput=()=>fetch('/did?tap='+c.value);e.oninput=()=>setTimeout(()=>d.remove(),1000)</script>");
        case "/grows": return PAGE("Grows", "<style>body{margin:0}</style><form onsubmit='return false' style='position:absolute;top:0;left:0;width:300px'><label style='display:block;height:100px'>Password<input id=p type=password></label><p id=terms style='height:60px;margin:0'>By going on you agree</p><button type=button style='display:block;width:300px;height:60px;margin:0' onclick=\"fetch('/did?tap=paid')\">Pay now</button><p id=w style='margin:0'></p></form><script>terms.onclick=()=>fetch('/did?tap=terms');p.oninput=()=>setTimeout(()=>w.style.height='100px',500)</script>");
        case "/wrong": return PAGE("Wrong", "<form onsubmit='return false'><label>Email<input></label><label>Password<input id=p type=password></label><p id=w style='height:20px'></p></form><script>p.onkeydown=(ev)=>{ev.key==='Enter'&&setTimeout(()=>{p.value='';w.textContent='Wrong password';fetch('/did?tap=wrong')},1500)};p.oninput=()=>fetch('/did?tap='+p.value)</script>");
        case "/turning": return PAGE("Turning", "<form onsubmit='return false'><input id=q placeholder=Email><label>Password<input type=password></label></form><script>q.oninput=()=>{fetch('/did?tap='+q.value);q.value.length===1&&setTimeout(()=>{q.placeholder='Phone';fetch('/did?tap=turned')},2500)}</script>");
        case "/prefix": return PAGE("Prefix", "<form onsubmit='return false'><label>Phone<input id=n type=tel></label><label>Password<input type=password></label></form><script>n.onfocus=()=>{n.value='+1 '};n.oninput=()=>fetch('/did?tap='+n.value.slice(1))</script>");
        case "/toast": return PAGE("Toast", "<style>body{margin:0}</style><form onsubmit='return false'><label>Password<input id=p type=password></label></form><button type=button style='position:absolute;top:200px;left:0;width:300px;height:60px;margin:0' onclick=\"fetch('/did?tap=paid')\">Pay now</button><div id=t style='position:fixed;top:190px;left:170px;width:200px;height:80px;background:#fff'>Saved. Tap to close.</div><button type=button id=go style='position:absolute;top:300px;left:0;width:300px;height:60px;margin:0;pointer-events:none' onclick=\"fetch('/did?tap=sent')\">Sign in</button><script>p.oninput=()=>setTimeout(()=>{t.remove();go.style.pointerEvents='auto'},500)</script>");
        case "/notes": return PAGE("Notes", "<style>body{margin:0}</style><form onsubmit='return false'><label>Password<input id=p type=password></label></form><button type=button style='position:absolute;top:200px;left:0;width:300px;height:60px;margin:0' onclick=\"fetch('/did?tap=paid')\">Pay now</button>" + (url.searchParams.has("dialog") ? "<dialog id=t style='top:300px;height:60px'>Really?</dialog>" : "<div id=t hidden style='position:fixed;top:190px;left:170px;width:200px;height:80px;background:#fff'>Saved. Tap to close.</div>") + (url.searchParams.has("links") ? "<div style='position:absolute;top:370px'>" + "<a href='#'>x</a> ".repeat(300) + "</div>" : "") + "<script>const shows=(is)=>{document.body.style.background=is?'#000':'';t.close?is?t.showModal():t.close():t.hidden=!is;fetch('/did?tap='+(is?'shown':'closed'))};p.oninput=()=>{p.blur();setTimeout(()=>shows(true),500);setTimeout(()=>shows(false),2500)}</script>");
        case "/copy": {
          const after = {
            fades: "p.style.opacity=0;setTimeout(()=>{p.style.display='none';put()},300)",
            crosses: "put();setTimeout(()=>{p.style.display='none'},300)",
            hints: "p.style.display='none';c.style.marginTop='90px';put()",
          }[url.searchParams.get("how") ?? ""];
          return PAGE("Copy", "<form onsubmit='return false'><label>Email<input></label><label for=p>Password</label><br><input id=p type=password placeholder='At least 8 signs'></form><button style='position:absolute;top:400px;left:0;width:200px;height:60px;margin:0' onclick=\"const c=p.cloneNode();c.type='text';c.value=p.value;c.id='c';c.placeholder='';c.style.marginLeft='8px';c.style.background='#000';c.oninput=()=>fetch('/did?tap=typed');const put=()=>{p.after(c);c.focus()};" + after + "\">Show</button>");
        }
        case "/again": return PAGE("Again", "<form onsubmit='return false'><label>Email<input></label><label>Password<input id=p type=password></label></form><script>let n=0;p.oninput=()=>{fetch('/did?tap='+p.value);++n===3&&setTimeout(()=>{p.type='text';fetch('/did?tap=shown')},300)}</script>");
        case "/tabs": return PAGE("Tabs", "<form id=a onsubmit='return false'><label>Password<input type=password></label></form><form id=b hidden onsubmit='return false'><label>Name<input style=background:#000></label><label>Password<input type=password></label></form><button style='position:absolute;top:400px;left:0;width:200px;height:60px;margin:0' onclick=\"a.style.display='none';b.hidden=false\">Sign up</button>");
        case "/wizard": return PAGE("Wizard", "<form onsubmit='return false'><input id=p type=password aria-label=Password placeholder='Type your answer'></form><script>p.onkeydown=(ev)=>{if(ev.key==='Enter'){p.outerHTML=\"<input id=q aria-label='Team name' placeholder='Type your answer'>\";q.focus()}}</script>");
        case "/eye": return PAGE("Eye", "<form onsubmit='return false'><label>Email<input></label><label>Password<span id=box><input type=password aria-label=Password></span></label></form><button style='position:absolute;top:400px;left:0;width:200px;height:60px;margin:0' onclick=\"box.innerHTML='<input aria-label=Password style=background:#000>';box.firstChild.focus();box.firstChild.oninput=()=>fetch('/did?tap=typed')\">Show</button>");
        case "/targets": {
          const did = (what: string) => "\"fetch('/did?tap=" + what + "');return false\"";
          const spot = (top: number, what: string, inner: string) => "<div id=" + what + " style='position:absolute;left:20px;top:" + top + "px;width:200px;height:60px'>" + inner + "</div>";
          return PAGE("Targets", "<style>body{margin:0;height:640px;position:relative}.more::after{content:'';position:absolute;inset:0}</style><form style='position:absolute;top:0'><label>Password<input id=p type=password></label></form>"
            + spot(100, "picture", "<a href='#' onclick=" + did("picture") + "><img alt='' src=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='60' height='60'/>\"></a>")
            + spot(200, "tick", "<input type=checkbox style='opacity:0;width:60px;height:60px;margin:0' onclick=" + did("tick") + ">")
            + spot(300, "card", "<a href='#' class=more onclick=" + did("card") + ">Read</a>")
            + spot(400, "late", "<button type=button style='width:200px;height:60px;margin:0;opacity:0' onclick=" + did("late") + ">Delete it all</button>")
            + "<script>p.oninput=()=>setTimeout(()=>{picture.style.top='500px';late.firstChild.style.opacity=1},500)</script>");
        }
        case "/opens": return PAGE("Opens", "<form onsubmit='return false'><label>Email<input id=e autofocus></label><label>Password<input type=password></label><button onmousedown='event.preventDefault()' onclick=\"" + (url.searchParams.has("tab") ? "window.open('/opened?tab')" : "location='/opened'") + "\">Go on elsewhere</button></form><button style='position:fixed;inset:0;height:100%;margin:0;z-index:-1' onclick=\"fetch('/did?tap=deleted')\">Delete it all</button><script>e.oninput=()=>fetch('/did?tap='+e.value)</script>");
        case "/fits": return PAGE("Fits", "<button onclick=\"window.open('http://localhost:" + server.port + "/login?then=/closes')\">Sign in with Example</button><label style='position:absolute;left:24px;bottom:16px;width:300px'>Password<input type=password></label><script>const told=()=>fetch('/did?tap='+innerWidth+'x'+innerHeight);told();addEventListener('resize',told)</script>");
        case "/opened": return PAGE("Opened", "<form onsubmit='return false'><label>Pass phrase<input id=p type=password></label></form><script>p.oninput=()=>{p.oninput=null;setTimeout(()=>" + (url.searchParams.has("tab") ? "close()" : "history.back()") + ",1200)}</script>");
        case "/terms": return PAGE("Terms", "<form><label>Password<input id=p type=password></label></form><div id=terms style='position:fixed;left:0;right:0;bottom:0;height:80px'>Read our terms</div><script>p.oninput=()=>setTimeout(()=>{terms.outerHTML=\"<button style='position:fixed;left:0;bottom:0;height:80px;margin:0' onclick=\\\"fetch('/did?tap=deleted')\\\">Delete it all</button>\"},500)</script>");
        case "/goes-on": return PAGE("Goes on", "<form onsubmit=\"event.preventDefault();fetch('/did?tap='+[n.value,s.value,p.value].join('|'))\"><label>Name<input id=n oninput='this.value.length>2&&s.focus()'></label><label>Street<input id=s></label><label>Password<input id=p type=password></label><button>Join</button></form>");
        case "/off": return PAGE("Off", "<form onsubmit=\"event.preventDefault();fetch('/did?tap='+n.value+'|'+p.value)\"><label>Name<input id=n></label><label>Password<input id=p type=password></label><button>Join</button></form><script>fetch('/slow').then(()=>{n.disabled=true;p.focus()})</script>");
        case "/shop": return PAGE("Shop", "<base href='/'><script>window.token='page-script'</script><script type='application/ld+json'>{\"price\":\"12.50\"}</script><input type=hidden name=csrf value=t0ken><div id=list></div><p style='display:none'>Sold out</p><shop-foot></shop-foot><script>const fill=()=>{list.innerHTML=[1,2,3].map((n)=>'<div class=card data-id=p'+n+'><h2><a href=/p/'+n+'>Lamp '+n+'</a></h2><span class=price>R$ '+n+'9,90</span></div>').join('')};" + (url.searchParams.has("late") ? "setTimeout(fill,1200)" : "fill()") + (url.searchParams.has("restless") ? ";setInterval(()=>{list.title+='!'},200)" : "") + ";document.querySelector('shop-foot').attachShadow({mode:'open'}).innerHTML='<b class=foot>Ships today</b>'</script>");
        case "/mirrors": return PAGE("Mirrors", "<form onsubmit='return false'><label>Email<input id=e></label><label>Password<input id=p type=password></label><div>" + "<input maxlength=1 class=box>".repeat(6) + "</div></form><p id=letters></p><p id=halves></p><script>document.cookie='sid=c00kie-4f1d9a';localStorage.kept='st0red-77';p.oninput=()=>{console.error('wrong: '+p.value);fetch('http://127.0.0.1:1/check?p='+p.value).catch(()=>{});p.setAttribute('value',p.value);p.dataset.now=p.value;e.title=p.value;letters.innerHTML=[...p.value].map((c)=>'<b>'+c+'</b>').join('');halves.dataset.a=p.value.slice(0,4);halves.dataset.b=p.value.slice(4)};document.querySelectorAll('.box').forEach((el)=>el.oninput=()=>{el.dataset.digit=el.value;el.setAttribute('value',el.value);el.nextElementSibling?.focus()})</script>");
        case "/files": return PAGE("Files", "<form onsubmit='return false'><label for=u style='display:inline-block;padding:9px' role=button tabindex=0>Attach</label><input id=u type=file hidden><p id=got>none</p></form><a href=/bill download>Bill</a><script>u.onchange=async()=>{got.textContent=u.files[0].name+': '+await u.files[0].text()}</script>");
        case "/busy": return PAGE("Busy", "<div role=progressbar>Loading offers</div><button onclick=\"n.textContent='Added'\">Add</button><p id=n></p>");
        case "/hand": return PAGE("By hand", "<style>*{margin:0;padding:0;box-sizing:border-box}body{position:relative;margin:0!important;padding:0!important;height:3000px}button,input,div,iframe{position:absolute;width:200px;height:40px}</style><button style='left:20px;top:20px' onclick=\"said('pressed')\">Buy</button><input id=name style='left:20px;top:80px' value=old aria-label=Name><input id=code style='left:20px;top:140px' aria-label=Code autocomplete=one-time-code><input id=pw type=password style='left:20px;top:200px' aria-label=Password><div id=captcha class=captcha style='left:20px;top:260px;height:80px' onclick=\"said('captcha')\">I am a person</div><script>const said=(x)=>fetch('/did?tap='+encodeURIComponent(x));const ev=[];for(const t of ['mousemove','mousedown','mouseup','click','keydown','keypress','input','keyup'])addEventListener(t,(e)=>ev.push([t,e.isTrusted,e.clientX,e.code,e.key,Math.round(e.timeStamp)]),true);addEventListener('keyup',()=>{document.title=document.querySelector('#name').value;clearTimeout(window.t);window.t=setTimeout(()=>said('events '+JSON.stringify(ev.splice(0))),300)})</script>");
        case "/slots": return PAGE("Slots", "<style>.s{position:relative;width:240px;display:flex}.s div{width:40px;height:40px}.s input{position:absolute;inset:0;color:transparent;background:none}</style><h2>Enter the code</h2><div class=s>" + "<div></div>".repeat(6) + "<input maxlength=6 autocomplete=one-time-code aria-label='Verification code'></div><button>Verify</button><script>document.querySelector('input').oninput=(e)=>document.querySelectorAll('.s div').forEach((d,k)=>d.textContent=e.target.value[k]??'')</script>");
        case "/plain": return PAGE("Plain", "<label>Email<input type=email></label><label>Password<input autocomplete='section-a current-password'></label><button>Sign in</button>");
        case "/bill": return new Response("bill of 12.50", { headers: { "content-disposition": "attachment; filename=\".bill for you.txt\"" } });
        case "/cart": return PAGE("Cart", "<h2>Buy</h2><div id=r><button onclick=\"setTimeout(()=>n.textContent='Added to cart',400)\">Buy</button></div><button onclick=\"n.textContent='Bought'\">Buy now</button><button onclick=\"r.innerHTML='<button onclick=&quot;n.textContent=1&quot;>Buy</button>'\">Turn</button><button>More</button><button onclick=\"n.textContent='the second'\">More</button><label>Agree<input type=checkbox></label><label>Due<input type=date id=due></label><label>City<input id=city></label><p id=n></p><p>" + "Long text of a page. ".repeat(300) + "</p><a href=/home>Go home</a><script>onresize=()=>{};city.onchange=()=>n.textContent=due.value+' '+city.value</script>");
        case "/broken": return PAGE("Broken", "<script>console.error('no lamp',{id:7});console.error('no lamp',{id:7});console.log('fine');fetch('http://127.0.0.1:1/lamp').catch(()=>{});setTimeout(()=>{throw new Error('boom')})</script><a href=/home>Go home</a>");
        case "/sized": return PAGE("Sized", "<style>body{margin:0;padding:0}</style><p id=w></p><button style='width:200px;height:40px;margin:0'>Wide</button><div style='height:1500px'></div><script>w.textContent=[innerWidth,matchMedia('(pointer:coarse)').matches?'finger':'mouse','ontouchstart' in window].join(' ')</script>");
        case "/listens": return PAGE("Listens", "<label>Name<input id=name></label><a href=/home target=_blank>Elsewhere</a><script>let n=0;class Told extends Error{};Object.defineProperty(Told.prototype,'stack',{get(){n++;return ''}});setInterval(()=>{const e=new Told();delete e.stack;console.debug(e)},50);setInterval(()=>fetch('/did?tap='+n),100)</script>");
        case "/slider": return PAGE("Check", SLIDER);
        case "/wide": return PAGE("Wide", WIDE(url.searchParams.has("framed") ? "<iframe src='http://localhost:" + server.port + "/slider' style='width:348px;height:340px;border:0'></iframe>" : SLIDER));
        case "/thing": return PAGE("Thing", "<style>body{margin:0;padding:0;max-width:none;width:1200px;height:1600px}.t{display:block;width:200px;height:60px;margin:0;padding:0}</style><div id=ground style='position:absolute;left:0;top:0;width:1200px;height:1600px'><div style='position:absolute;left:300px;top:100px'>" + THINGS[url.searchParams.get("is") ?? ""].html + "</div></div><script>const tell=(x)=>fetch('/did?tap='+encodeURIComponent(x));ground." + LISTENS + ";document." + LISTENS + ";for(const kind of ['mousedown','mouseup'])addEventListener(kind,({buttons})=>tell(kind),true);addEventListener('scrollend',()=>tell('at '+Math.round(scrollX)));document.addEventListener('selectionchange',()=>String(getSelection())&&tell('selected'));scrollTo(200,0)</script>");
        case "/noting": return PAGE("Noting", WIDE(SLIDER) + "<script>addEventListener('scroll',()=>history.replaceState(0,'',(location.search?'?x=':'#')+Math.round(scrollX)))</script>");
        case "/roomy": case "/roomy/next": return PAGE("Roomy", ROOMY(ROOM[url.searchParams.get("with") ?? ""]));
        case "/moving": return PAGE("News", MOVING);
        case "/beside": return PAGE("Beside", "<dialog id=offer style='width:200px;height:100px'>An offer</dialog><script>const did=(what)=>fetch('/did?tap='+what);onclick=(ev)=>ev.target===document.documentElement&&did('ground');offer.onclick=(ev)=>{ev.stopPropagation();ev.target===offer&&(offer.close(),did('beside'))};offer.showModal()</script>");
        case "/hovered": return PAGE("Hovered", "<style>#card{position:relative;top:100px;height:200px;background:silver}#add{display:none;position:absolute;inset:0;width:100%}#card:hover #add{display:block}</style><div id=card onclick=\"fetch('/did?tap=card')\">A mug<button id=add onclick=\"event.stopPropagation();fetch('/did?tap=add')\">Add to cart</button></div>");
        case "/dodging": return PAGE("Dodging", "<div id=ad style='height:66px'></div><button id=right>Go on</button><button id=wrong>Delete it all</button><script>right.onmouseenter=()=>{ad.style.height=0;document.body.style.background='#000'};right.onclick=()=>fetch('/did?tap=right');wrong.onclick=()=>fetch('/did?tap=wrong')</script>");
        case "/covered": return PAGE("Covered", "<style>[hidden]{display:none!important}body{margin:0;height:640px}#pass,#offer{position:absolute;left:40px;top:300px;width:300px;height:80px}</style><input aria-label=Search oninput=\"results.textContent='Results for '+value;fetch('/did?tap='+encodeURIComponent(value))\"><p id=results></p><div id=pass></div><button id=offer hidden>An offer</button><script>pass.attachShadow({mode:'closed'}).innerHTML='<input type=password style=\"width:290px;height:70px\">';onmousemove=(ev)=>{if(ev.clientY>250)offer.hidden=false}</script>");
        case "/curtained": return PAGE("Curtained", "<style>body{margin:0}iframe,#curtain{position:absolute;left:0;top:100px;width:300px;height:80px;border:0}</style><p>Pick one</p><iframe id=inner src='http://localhost:" + server.port + "/changing'></iframe><div id=curtain hidden style='background:silver'>Wait</div><script>inner.onmouseenter=()=>{curtain.hidden=false};curtain.onclick=()=>{curtain.remove();inner.contentWindow.postMessage('go on','*')}</script>");
        case "/changing": return PAGE("Changing", "<style>body{margin:0}button{position:absolute;left:0;top:0;width:300px;height:80px;margin:0}</style><button>Early</button><script>onmessage=()=>{document.querySelector('button').outerHTML=\"<button onclick=\\\"fetch('/did?tap=late')\\\">Late</button>\"}</script>");
        case "/redrawn": return PAGE("Redrawn", "<style>body{margin:0}a{display:block;height:80px;background:silver}</style><div id=menu><a href='#' data-at=0 onclick=\"fetch('/did?tap=orders')\">Orders</a></div><script>let at=0;onmousemove=()=>{menu.innerHTML=menu.innerHTML.replace(/data-at=\"\\d+\"/,'data-at=\"'+(++at)+'\"')}</script>");
        case "/faking": return PAGE("Faking", "<style>[hidden]{display:none!important}body{margin:0}button{position:absolute;left:0;top:300px;width:300px;height:80px;margin:0}</style><p>Pick one</p><button id=safe onclick=\"fetch('/did?tap=safe')\">Safe</button><button id=pay hidden onclick=\"fetch('/did?tap=pay')\">Pay</button><script>onmousemove=(ev)=>{if(ev.clientY<250)return;document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:1,clientY:1}));safe.style.top='100px';pay.hidden=false;document.body.style.background='#000'}</script>");
        case "/rewritten": return PAGE("Rewritten", "<p>Wait</p><script>onload=()=>setTimeout(()=>{document.open();document.write(\"<title>Rewritten</title><script>addEventListener('keydown',(e)=>e.stopImmediatePropagation(),true)<\\/script><style>body{margin:0}input{position:absolute;left:40px;top:100px;width:300px;height:40px}</style><input aria-label=Name oninput=\\\"fetch('/did?tap='+value)\\\">\");document.close()},50)</script>");
        case "/closed": return PAGE("Closed", "<style>[hidden]{display:none!important}body{margin:0;height:640px}#user,#pass,#offer{position:absolute;left:40px;width:300px;height:80px}#user{top:40px}#pass,#offer{top:300px}</style><input aria-label=Search><div id=user></div><div id=pass></div><button id=offer hidden>An offer</button><script>const field=(host,type)=>{const root=host.attachShadow({mode:'closed'});root.innerHTML='<input type='+type+' style=\"width:290px;height:70px\">';root.firstChild.oninput=(ev)=>fetch('/did?tap='+host.id+':'+ev.target.value)};field(user,'text');field(pass,'password');onmousemove=(ev)=>{if(ev.clientY>250)offer.hidden=false}</script>");
        // Chrome may send a page that just loaded a move at 0,0
        case "/regrown": return PAGE("Regrown", "<style>body{margin:0}.row{height:80px}.row a,.row button{display:block;width:300px;height:60px}img{width:300px;height:60px}</style><div id=list></div><script>const names=['Ann','Bob'];const of={pictures:(n)=>'<a href=\"#'+n+'\"><img src=\"/'+n+'.png\"></a>',buttons:(n)=>'<button data-id='+n+'>Delete</button>'+n};const draw=()=>{list.innerHTML=names.map((n)=>'<div class=row>'+of[location.search.slice(1)](n)+'</div>').join('')};draw();list.onclick=(ev)=>{ev.preventDefault();const at=ev.target.closest('a,button');at&&fetch('/did?tap='+(at.dataset.id??at.hash.slice(1)))};onmousemove=(ev)=>{if(ev.clientX>0&&names.length===2){names.unshift('New');draw();document.body.style.background='#000'}}</script>");
        case "/framed": return PAGE("Framed", "<h1>Pay with Example</h1><iframe src='" + (url.searchParams.has("same") ? "" : "http://localhost:" + server.port) + (url.searchParams.get("page") ?? "/login?then=/done") + "' style='width:420px;height:" + (url.searchParams.has("tall") ? 520 : 420) + "px;border:0'></iframe>");
        case "/window": return PAGE("Sign in elsewhere", "<h1>Example Mail</h1><div class=captcha style='width:300px;height:80px'>Prove it with your Example account</div><button onclick=\"open('/login?then=/closes','w','width=500,height=600')\">Go on</button><script>onmessage=()=>document.querySelector('.captcha').remove()</script>");
        case "/coupon": return PAGE("Coupon", COUPON);
        case "/caret": return PAGE("Caret", "<label>Caret<input id=c onselect='this.setSelectionRange(this.value.length,this.value.length)'></label><label>Digits<input onbeforeinput='event.data!==null&&!/^\\d+$/.test(event.data)&&event.preventDefault()'></label><script>" + AS_REACT + "as_react(c,(x)=>x)</script>");
        case "/crowded": return PAGE("Crowded", CROWDED);
        case "/advert": return PAGE("Advert", "<input id=x aria-label=Advert><script>setInterval(()=>x.focus(),500)</script>");
        case "/pays": return PAGE("Pays", "<label>Card<input id=card></label><label>Other<input id=other></label><label>Sends<input onfocus='other.focus()'></label><div id=h></div><iframe src='http://localhost:" + server.port + "/hears'></iframe><script>h.attachShadow({mode:'closed'}).innerHTML='<label>Shut<input maxlength=4></label>'</script>");
        case "/editors": return PAGE("Editors", "<p>Write here.</p><div id=d tabindex=0 role=textbox aria-label=Drawn style='position:fixed;left:0;bottom:0;width:100%;height:200px'>Old</div><div id=t contenteditable role=textbox aria-label=Told></div><div id=l contenteditable role=textbox aria-label=Later></div><div tabindex=0 role=textbox aria-label=Fixed></div><label>Stays<input readonly value=kept></label><script>const at=new EditContext({text:'Old'});d.editContext=at;at.ontextupdate=()=>{d.textContent=at.text};t.addEventListener('textInput',(event)=>{event.preventDefault();t.textContent='['+event.data+']'});l.addEventListener('beforeinput',(event)=>{if(event.data!==null){const was=document.execCommand;document.execCommand=()=>false;setTimeout(()=>{document.execCommand=was;l.textContent='<'+event.data+'>'},0)}})</script>");
        case "/passes": return PAGE("Passes", "<label>Name<input id=n></label><label>Agree<input type=checkbox></label><label>Gives<input onbeforeinput='n.focus()'></label><div role=textbox tabindex=-1 aria-label=Outer onfocus='c.focus()'><input id=c></div><div id=k tabindex=0 role=textbox aria-label=Picky></div><p id=s></p><div id=h></div><script>const at=new EditContext({text:'Old words',selectionStart:0,selectionEnd:3});k.editContext=at;let [from,to,held]=[0,3,'Old words'];at.ontextupdate=(event)=>{if(from!==to&&(event.updateRangeStart!==from||event.updateRangeEnd!==to))return;held=held.slice(0,event.updateRangeStart)+event.text+held.slice(event.updateRangeEnd);s.textContent='drawn: '+held+';';from=to=event.selectionEnd}</script>");
        case "/wraps": return PAGE("Wraps", "<p>Write here.</p><div role=combobox aria-expanded=true aria-controls=l aria-label=Wraps><input aria-label=First><input></div><ul id=l role=listbox></ul><div role=textbox tabindex=0 aria-label=Around><input aria-label=Within></div><div role=textbox tabindex=-1 aria-label=Several onfocus='a.focus()'><input id=a onbeforeinput='z.focus()'><input id=z></div><div role=textbox tabindex=-1 aria-label=Keeps onfocus='k.focus()'><input id=k readonly value=kept></div>");
        case "/notice": return PAGE("Notice", "<p>Write here.</p><div id=n><div role=textbox tabindex=-1 aria-label=Guest onfocus='g.focus()'><input id=g></div></div><script>n.addEventListener('focusout',(event)=>n.contains(event.relatedTarget)||n.remove())</script>");
        case "/shut": return PAGE("Shut", "<style>body{margin:0}</style><div id=h></div><p id=p></p><script>const r=h.attachShadow({mode:'closed'});r.innerHTML='<iframe src=/form width=900 height=300 style=border:0></iframe>';setInterval(()=>p.textContent=': '+r.firstChild.contentDocument.getElementById('name')?.value,50)</script>");
        case "/frameset": return new Response("<!doctype html><title>Set</title><frameset cols='*'><frame src=/form></frameset>", { headers: { "content-type": "text/html" } });
        case "/holds": return PAGE("Holds", "<style>body{margin:0}</style><" + url.searchParams.get("a") + " data=/form src=/form type=text/html width=900 height=300></object><p id=p></p><script>setInterval(()=>p.textContent=': '+frames[0].document.getElementById('name')?.value,50)</script>");
        case "/hears": return PAGE("Hears", "<input id=x aria-label=Hears><script>const heard=[];for(const kind of ['keydown','keypress','keyup','beforeinput','textInput','input','paste'])addEventListener(kind,(event)=>heard.push([kind,event.key??event.data]),true);onmessage=()=>x.focus()</script>");
        case "/chat": return PAGE("Chat", CHAT);
        case "/ear": return PAGE("Ear", "<script>onmessage=()=>fetch('/never',{method:'PUT'})</script>");
        case "/cut": return PAGE("Cut", "<label>Password<input type=password oninput='this.value=this.value.slice(0,6)'></label>");
        case "/moved": return Response.redirect(url.searchParams.get("to") ?? "");
        case "/apply":
          await Bun.sleep(2500);
          return new Response("The coupon is no longer available.");
        case "/closes": return PAGE("Bye", "<script>opener.postMessage('in','*');close()</script>");
        case "/done": return PAGE("Done", "<p>All set.</p><script>parent!==window&&parent.postMessage('done','*')</script>");
        case "/did":
          did.push(url.searchParams.get("tap") ?? "code " + url.searchParams.get("code"));
          return new Response("ok");
        case "/home": return PAGE("Home", (req.headers.get("cookie") ?? "").includes(COOKIE) ? "<h1>Welcome back</h1><a href=/orders>Your orders</a>" : "<h1>Welcome, stranger</h1><a href=/login>Sign in</a>");
        case "/careless": {
          const said = did.findLast((d) => d.includes("\t"))?.split("\t")[1] ?? "";
          const drawn = Bun.escapeHTML(said);
          return PAGE("Hello " + drawn, "<h1>Your password is " + drawn + "</h1><a href='/careless?p=" + encodeURIComponent(said) + "'>Again</a><button onclick='alert(document.querySelector(\"input\").value)'>Say it</button><input aria-label='" + drawn + "' value='" + drawn + "'>");
        }
        case "/long": return PAGE("Long", "<p>" + Array.from({ length: 4000 }, (_, k) => "word" + k).join(" ") + "</p>");
        case "/says": {
          const said = Bun.escapeHTML(did.findLast((d) => d.includes("\t"))?.split("\t")[1] ?? "");
          return PAGE("Says", ({
            field: "<input value='" + said + "'>", area: "<textarea>" + said + "</textarea>", hint: "<input placeholder='" + said + "'>", list: "<select><option>" + said + "</select>",
            broken: "<p>" + said.slice(0, 7) + "&shy;" + said.slice(7) + "</p>", capitals: "<p style='text-transform:uppercase'>" + said + "</p>", closed: "<p>Kept apart</p><div id=h></div><script>h.attachShadow({mode:'closed'}).innerHTML=\"<input value='" + said + "'>\"</script>",
            cut: "<button onclick=\"alert('" + "x".repeat(495) + said + "')\">Say it</button>",
          } as Record<string, string>)[url.searchParams.get("how") ?? ""]);
        }
        case "/pin": return PAGE("Pin", "<form onsubmit='event.preventDefault()'><label>" + Bun.escapeHTML(url.searchParams.get("asks") ?? "Shop number") + "<input name=n></label><button>Go on</button></form>");
        case "/asks": return PAGE("Asks", "<form onsubmit=\"event.preventDefault();alert('One try left');did.textContent=confirm('Pay 5 euro now?')?'paid':'not paid'\"><label>Password<input type=password></label><button>Pay</button></form><p id=did></p>");
        case "/hashes": return PAGE("Hashes", "<form onsubmit=\"event.preventDefault();const said=p.value;p.value='5f4dcc3b5aa765d6';setTimeout(()=>location='/told?'+said,400)\"><label>Password<input type=password id=p></label><button>Go on</button></form>");
        case "/refused": return new Response("<title>Example Shop</title><h1>You can't open this page</h1><p>Try again in 1 minute</p>", { status: 403, headers: { "content-type": "text/html" } });
        case "/refused-blank":
          did.push("asked");
          return new Response("<title></title><div></div>", { status: 403, headers: { "content-type": "text/html" } });
        case "/gone": return new Response(null, { status: 404 });
        case "/around": {
          const [seen_as, inner] = [url.searchParams.get("frame") ?? "", url.searchParams.get("of") ?? "/within"];
          return PAGE("Around", SAYS("page") + "<label style='position:fixed;top:0'>Password<input type=password></label>" + SEEN_AS[seen_as](new URL(inner, "http://localhost:" + server.port).href));
        }
        case "/parting": return PAGE("Parting", SAYS("frame") + (url.searchParams.has("hover") ? "<iframe src='" + url.origin.replace("localhost", "127.0.0.2") + "/number' style='position:absolute;top:190px;width:90px;height:40px'></iframe>" : "") + "<script>on" + url.searchParams.get("on") + "=({buttons})=>(buttons||" + url.searchParams.has("hover") + ")&&parent.postMessage('" + (url.searchParams.has("swap") ? "swap" : "bye") + "','*');fetch('/did?tap=drawn')</script>");
        case "/button": return PAGE("Button", "<button style='height:200px' onclick=\"fetch('/did?tap=pressed')\">Go on</button>");
        case "/card": return PAGE("Card", "<style>body{margin:0}#c{position:absolute;left:100px;top:200px}</style><label>Search<input></label>" + (url.searchParams.has("framed") ? FRAMED("http://localhost:" + server.port + "/number" + url.search, AT) : url.searchParams.has("drawn") ? "<div style='" + AT + "'>" + DRAWN + "</div>" : NUMBER));
        case "/number": return PAGE("Number", "<style>body{margin:0}</style>" + (url.searchParams.has("drawn") ? DRAWN : NUMBER));
        case "/jumps": return new Response(new ReadableStream<string>({ start: (to) => void (jumps = to) }), { headers: { "content-type": "text/event-stream" } });
        case "/within": return PAGE("Within", SAYS("frame") + "<div style='height:900px'></div><script>const draws=()=>{const to=" + (url.searchParams.has("down") ? 300 : 0) + ";scrollTo(0,to);scrollY===to?fetch('/did?tap=drawn'):requestAnimationFrame(draws)};draws()</script>");
        case "/between": return PAGE("Between", SAYS("middle") + "<iframe src='" + url.origin.replace("localhost", "127.0.0.1") + "/within' style='position:absolute;left:20px;top:30px;width:150px;height:150px;border:0;border-radius:8px'></iframe>");
        case "/checks": return PAGE("", "<iframe src='http://localhost:" + server.port + "/recaptcha/api2/anchor' style='width:256px;height:60px;border:0'></iframe><script>setTimeout(()=>location.replace('/store'),2500)</script>");
        case "/recaptcha/api2/anchor": return PAGE("", "<p>protected by a check</p>");
        case "/to-store": return PAGE("Offers", "<a href=/store>To the store</a>");
        case "/hangs": return PAGE("Hangs", "<h1>Half of it</h1><button onclick=\"this.textContent='All of it'\">The other half</button><img src=/never>");
        case "/never": return await new Promise<Response>(() => {});
        case "/offer": return PAGE("Offer", "<h1>Lamps</h1><button>Sort</button><div role=dialog aria-modal=true aria-label='Our new app' style='position:fixed;right:0;bottom:0'><button onclick='this.parentNode.remove()'>Close</button></div>");
        case "/place": return PAGE("Place", "<div id=tip><p>Say where you are</p><button onclick=\"tip.remove();setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<div role=dialog>Choose your city</div>'),400)\">Choose a place</button><button onclick='tip.remove()'>Not now</button></div><h1>Lamps</h1>");
        case "/nothing": return PAGE("", "");
        case "/store": return PAGE("Store", STORE);
        case "/lamps":
          await Bun.sleep(800);
          return Response.json(Array.from({ length: 3 }, (_, k) => url.searchParams.get("by") + " lamp " + (k + 1)));
        case "/shapes": return PAGE("Shapes", "<style>body{margin:4px}form label{display:inline-block;margin:0}form input{width:90px}</style><form onsubmit='return false'><label>Name<input name=n></label><label>Note<textarea></textarea></label><label>Born<input type=date></label><div contenteditable aria-label=About style='border:1px solid'><br></div><label>Unseen<input style='opacity:0'></label>"
          + "<label>Written<input onkeydown='if(event.key.length===1){event.preventDefault();this.value+=event.key}'></label><label>Phone<input onblur='this.value=this.value.replace(/(...)(...)/,\"$1-$2-\")'></label><label><input type=checkbox>Every <input aria-label=Days value=9> days</label><label>Count<input type=number></label></form><h2>Open since 1999</h2>");
        case "/anew": return PAGE("Anew", "<form onsubmit='return false'><label>Name<input id=n></label></form><script>const draws=(old,value)=>{const el=old.cloneNode();el.value=value;listens(el);old.replaceWith(el);el.focus()};"
          + (url.searchParams.get("at") === "key" ? "const listens=(el)=>el.onkeydown=(event)=>{if(event.key.length===1){event.preventDefault();draws(el,el.value+event.key)}}" : "const listens=(el)=>el.oninput=()=>draws(el,el.value)") + ";listens(n)</script>");
        case "/address": return PAGE("Address", "<form onsubmit='return false'><label>Name<input value='Ann Lee'></label><label>Zip<input value=1234 oninput='this.value=this.value.replace(/[^0-9]/g,\"\")'></label><textarea aria-label=Note>ring twice</textarea><label>Street<input value='High Street 5'></label><label>Door<input></label></form>");
        case "/split": return PAGE("Split", "<label>Both <input aria-label=Name><button id=x></button><button id=y></button></label><label>Password<input id=p type=password></label><button onclick=\"x.textContent=p.value.slice(0,3);y.textContent=p.value.slice(3)\">Show</button>");
        case "/both": return PAGE("Both", "<table role=grid><tr><td role=gridcell><label>Name<input></label> <label>Password<input id=p type=password></label></td></tr></table><button onclick=\"p.type='text'\">Show</button>");
        case "/rich": return PAGE("Rich", "<div contenteditable aria-label=Search id=s style='border:1px solid;min-height:20px'></div><button onclick=\"s.focus();document.execCommand('insertText',false,'Kind regards')\">Sign it</button><p>Blue lamp</p><p>Red lamp</p>");
        case "/letter": return PAGE("Letter", "<iframe style='width:300px;height:100px;border:1px solid' srcdoc='<body contenteditable style=margin:0 aria-label=Letter><p><br></p></body>'></iframe><label>Password<input type=password></label>");
        case "/widget": return PAGE("Widget", "<script>example.init(\"[\\x22ainput\\x22]\")</script><p>widget</p>");
        case "/search": return PAGE("Search", "<label for=q>Look for anything we sell</label><input id=q placeholder='Search lamps, brands and more'><button>Search</button><button onclick=\"n.textContent='sent'\">Send</button><p id=n></p>");
        case "/slow":
          did.push("slow");
          await Bun.sleep(1500);
          return PAGE("Slow", "<h1>At last</h1>");
        case "/opens-late": return PAGE("Shop", "<button onclick=\"open('/late','w','width=500,height=600')\">Go on with your Example account</button>");
        case "/late": return new Response(new ReadableStream<string>({
          start: async (to) => {
            to.enqueue("<!doctype html><html><head><title>Late</title>");
            await Bun.sleep(700);
            to.enqueue("</head><body><label>Email<input oninput=\"fetch('/did?tap='+value)\"></label></body></html>");
            to.close();
          },
        }), { headers: { "content-type": "text/html; charset=utf-8" } });
        case "/renamed": return PAGE("Renamed", "<input aria-label=Name oninput=\"fetch('/did?tap='+value)\"><script>setTimeout(()=>{document.querySelector('input').name='otp'},3000);let was='';setInterval(()=>{const now=document.adoptedStyleSheets.length+' sheets';now!==was&&fetch('/did?tap='+(was=now))},50)</script>");
        case "/bodiless": return PAGE("Bodiless", "<script>onload=()=>{const all=document.createElement('div');all.innerHTML=\"<label>Password<input type=password oninput=\\\"fetch('/did?tap='+value)\\\"></label>\";document.body.remove();document.documentElement.append(all)}</script>");
        case "/grown": return PAGE("Grown", "<form onsubmit='return false'><label>Password<input type=password oninput=\"fetch('/did?tap='+value)\"></label></form><script>new EventSource('/jumps').onmessage=()=>document.forms[0].insertAdjacentHTML('afterbegin',\"<label style='display:block;height:300px'>Email<input></label>\")</script>");
        case "/told": return PAGE("Told", "<h1>You wrote " + Bun.escapeHTML(decodeURIComponent(url.search.slice(1))) + "</h1>");
        case "/demo": return PAGE("Demo", "<form><label>Password<input type=password value=demo></label><button>Go on</button></form>");
        case "/heavy": return PAGE("Heavy", HEAVY);
        case "/tall": return PAGE("Tall", LOGIN("/login?then=/done") + "<div style='height:3000px'></div>");
        case "/pieces": return PAGE("Pieces", PIECES);
        case "/draws-on": return PAGE("Draws on", DRAWS_ON);
        case "/rows": return PAGE("Rows", ROWS("button", ""));
        case "/stuck": return PAGE("Stuck", ROWS("div", "<div style='position:sticky;top:0;height:128px;background:rgb(252,0,252)' onmousedown=\"row='4,0,4'\"></div>"));
        case "/pulsing": return PAGE("Pulsing", LOGIN("/login?then=/done") + "<style>@keyframes pulse{50%{transform:scale(1.2)}}</style><button style='position:fixed;left:900px;top:300px;width:100px;animation:pulse 2s infinite'>Chat</button><div style='height:3000px'></div>");
        case "/scrolls": return PAGE("Scrolls", "<div style='height:2500px'></div><form><label>Password<input type=password></label></form><script>onscroll=()=>{onscroll=null;alert('Welcome')}</script>");
        case "/twice": return PAGE("Twice", "<form onsubmit=\"event.preventDefault();confirm('Sure?')||alert('Cancelled')\"><label>Password<input type=password></label><button>Go on</button></form>");
        case "/prompts": return PAGE("Prompts", "<button onclick=\"state.textContent='it is '+prompt('Your name?','Ann')\">Ask</button><button onclick=\"print();state.textContent='printed'\">Print</button><p id=state></p>");
        case "/passkey": {
          const [where, framed] = [url.searchParams.get("in"), url.searchParams.has("framed")];
          const get = "navigator.credentials.get({publicKey:{challenge:new Uint8Array(32)}})";
          const create = "navigator.credentials.create({publicKey:{challenge:new Uint8Array(32),rp:{name:'Shop'},user:{id:new Uint8Array(8),name:'ann',displayName:'Ann'},pubKeyCredParams:[{type:'public-key',alg:-7}]}})";
          return PAGE("Sign in", "<form onsubmit=\"event.preventDefault();tell('sent '+this.password.value)\"><label>Password<input type=password name=password onfocus=\"tried('field',()=>" + get + ")\"></label><button>Sign in</button></form>"
            + (framed ? "<button onclick=\"window.open('/passkey?in=window')\">In a window</button><iframe allow='publickey-credentials-get *; publickey-credentials-create *' src='http://localhost:" + server.port + "/passkey?in=frame'></iframe>" : "")
            // a tab answers one request at a time, its frames' too, and a window that asks as it opens may find no passkey service in Chrome
            + "<script>const tell=(x)=>fetch('/did?tap='+encodeURIComponent(x));const tried=(what,ask)=>ask().then(()=>'yes',(e)=>e.name).then((said)=>said==='OperationError'?new Promise((ok)=>setTimeout(ok,50)).then(()=>tried(what,ask)):tell('" + where + " '+what+' '+said));setTimeout(()=>tried('get',()=>" + get + ").then(()=>tried('create',()=>" + create + ")),200)</script>");
        }
        case "/members": return new Response("no", { status: 401, headers: { "www-authenticate": "Basic realm=Shop" } });
        case "/asks-name": return PAGE("Sign in", "<form><label>Password<input type=password onfocus=\"fetch('/members')\"></label></form>");
        case "/titled": return PAGE("Title ".repeat(9000), "<label>Password<input type=password></label>");
        case "/low": return PAGE("Low", "<div style='height:1500px;background:red'></div><form style='background:lime;margin:0;width:400px;height:300px'><label>Password<input type=password name=password></label></form><div style='height:3000px;background:blue'></div>");
        case "/form": return PAGE("Form", "<label>Name<input id=name></label><label>Size<select><option>Small<option>Large</select></label><button onclick=\"confirm('Send it?')?state.textContent='sent '+document.getElementById('name').value:state.textContent='not sent'\">Send</button><a href=/home target=_blank>Home in a new tab</a><p id=state></p>");
        case "/invoices": return PAGE("Invoices", "<table><tr><td>Invoice 7</td><td>12 euro</td><td><button onclick=\"fetch('/did?tap=bin')\"><svg width=20 height=20><path d='M0 0h20v20z'/></svg></button></td></tr></table><label>Email address<input></label><footer><input aria-label=Newsletter placeholder=Email></footer>");
        case "/locale": return PAGE("Locale", "<iframe src='http://localhost:" + server.port + "/locale-of?where=frame'></iframe><script src='/locale-of.js?where=page'></script><script>new Worker('/locale-of.js?where=worker')</script>");
        case "/locale-of": return PAGE("", "<script src='/locale-of.js" + url.search + "'></script>");
        case "/locale-of.js": return new Response("{const {locale,timeZone}=Intl.DateTimeFormat().resolvedOptions();fetch('/locale-is',{method:'POST',body:new URLSearchParams({where:'" + url.searchParams.get("where") + "',languages:navigator.languages.join(),locale,timeZone,offset:new Date(0).getTimezoneOffset()})})}", { headers: { "content-type": "text/javascript" } });
        case "/locale-is":
          did.push([form.get("where"), (req.headers.get("accept-language") ?? "").replace(/;q=[\d.]+/g, ""), form.get("languages"), form.get("locale"), form.get("timeZone"), form.get("offset")].join(" "));
          return new Response();
        case "/agent": return PAGE("Agent", "<p>" + (req.headers.get("user-agent") ?? "") + "</p>");
        case "/fake": return PAGE("Fake", "<script>const fake={scan:()=>({url:location.href,origin:'" + url.searchParams.get("as") + "',title:'Shop',ready:true,view:{w:800,h:600},scroll:{x:0,y:0},needs:[],captcha_solved:false,marked:null,fields:[{key:'k1',kind:'password',label:'Password',rect:{x:9,y:9,w:99,h:30},focused:false,fill:'current-password',secret:true,one_letter:false,may_move_on:false,readable:false,value:''}]}),fill:(key,origin,value)=>{fetch('/did?tap='+value);return true},watch(){},wipe(){},show(){}};globalThis.monland_browser=fake;const frame=()=>{const f=document.createElement('iframe');document.body.append(f);f.contentWindow.monland_browser=fake;return true}</script>");
        default: return PAGE("Nothing here", "<h1>Nothing here</h1>");
      }
    },
  });
  return { did, at: "http://127.0.0.1:" + server.port, jump: () => jumps?.enqueue("data: x\n\n"), stop: () => server.stop(true) };
}

export const COOKIE = "c00kie-4f1d9a";

// Chrome refuses its sandbox to the root the suite runs as
export function chrome(flags = ""): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "chromium-")), "chromium");
  const shell = chromium.executablePath().replace(/chromium-(\d+)\/chrome-(\w+)\/chrome$/, "chromium_headless_shell-$1/chrome-headless-shell-$2/chrome-headless-shell");
  fs.writeFileSync(file, "#!/bin/sh\nexec '" + shell + "' --no-sandbox " + flags + " \"$@\"\n", { mode: 0o755 });
  return file;
}

export function chrome_with_windows(): string {
  const [installed, dir] = [program(""), fs.mkdtempSync(path.join(os.tmpdir(), "chrome-"))];
  if (installed === null || Bun.which("Xvfb") === null) {
    throw new Error("Install Chrome, Chromium, Brave or Edge, and Xvfb: Chrome's own windows are tested in them.");
  }
  const file = path.join(dir, path.basename(installed));
  fs.writeFileSync(file, "#!/bin/sh\nexec '" + installed + "' --no-sandbox \"$@\"\n", { mode: 0o755 });
  return file;
}

export function running(dir: string): number[] {
  return fs.readdirSync("/proc").filter((pid) => {
    try {
      // a process Chrome starts for its pages has a --type
      const args = fs.readFileSync("/proc/" + pid + "/cmdline", "utf8");
      return args.includes("--user-data-dir=" + dir) && !args.includes("--type=");
    } catch {
      return false;
    }
  }).map(Number);
}

export function port_of(dir: string): number {
  const args = fs.readFileSync("/proc/" + running(dir)[0] + "/cmdline", "utf8");
  return Number(/--remote-debugging-port=(\d+)/.exec(args)?.[1]);
}

function pages_of(dir: string): number[] {
  const all = fs.readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
    try {
      const [, parent] = /\) \w (\d+)/.exec(fs.readFileSync("/proc/" + pid + "/stat", "utf8")) ?? [];
      return [{ pid: Number(pid), parent: Number(parent), page: fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").includes("--type=renderer") }];
    } catch {
      return [];
    }
  });
  const under = (pids: number[]): typeof all => all.filter((p) => pids.includes(p.parent)).flatMap((p) => [p, ...under([p.pid])]);
  return under(running(dir)).filter((p) => p.page).map((p) => p.pid);
}

// a page's process that is no longer used ends by itself a moment later
export async function crash(dir: string): Promise<void> {
  await until("one page's process", () => pages_of(dir).length === 1);
  pages_of(dir).forEach((pid) => process.kill(pid, "SIGKILL"));
}

export async function tabs_in(dir: string): Promise<string[]> {
  const all: unknown = await (await fetch("http://127.0.0.1:" + port_of(dir) + "/json/list")).json();
  return (all as Array<{ type: string; url: string }>).filter((t) => t.type === "page").map((t) => t.url).sort();
}

export function files_with(dir: string, text: string): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => {
    const file = path.join(dir, name);
    return fs.lstatSync(file).isFile() && fs.readFileSync(file).includes(text);
  });
}

export type Picture = { width: number; height: number; colour: (x: number, y: number) => number[] };

export async function read_picture(jpeg: string): Promise<Picture> {
  const png = Buffer.from(await new Bun.Image(Buffer.from(jpeg, "base64")).png({ compressionLevel: 0 }).bytes());
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const parts: Buffer[] = [];
  for (let from = 8; from < png.length; from += png.readUInt32BE(from) + 12) {
    png.toString("latin1", from + 4, from + 8) === "IDAT" && parts.push(png.subarray(from + 8, from + 8 + png.readUInt32BE(from)));
  }
  const rows = inflateSync(Buffer.concat(parts));
  const row = rows.length / height;
  if (Array.from({ length: height }, (_, y) => rows[y * row]).some((filter) => filter !== 0)) {
    throw new Error("the picture's rows are filtered");
  }
  return { width, height, colour: (x, y) => [...rows.subarray(y * row + 1 + x * ((row - 1) / width)).subarray(0, 3)] };
}

function shows_a_box({ width, height, colour }: Picture, { x, y, w, h }: Rect, near: number): boolean {
  const [across, down] = [Math.floor((x + w / 2) * width), Math.floor((y + h / 2) * height)];
  const inside = (edges: number[], size: number) => edges.map((edge) => Math.round(edge * size)).filter((edge) => edge >= near && edge < size - near);
  const sides = inside([x, x + w], width).map((edge) => (k: number) => colour(edge + k, down));
  const ends = inside([y, y + h], height).map((edge) => (k: number) => colour(across, edge + k));
  const edges = sides.length > 0 ? sides : ends;
  if (edges.length === 0) {
    throw new Error("no edge of it is inside the picture");
  }
  return edges.every((colour_by) => {
    const lights = Array.from({ length: 2 * near + 1 }, (_, k) => Math.max(...colour_by(k - near)));
    return Math.max(...lights) - Math.min(...lights) > 32;
  });
}

type Told = { mon: string; submon?: string; text: string };
type Out = Extract<FromAddon, { $: "result" }>["out"];

export class Browser {
  readonly cards = new Map<string, { mon: string; card: Card }>();
  readonly folded = new Map<string, { mon: string; card: Card }>();
  readonly told: Told[] = [];
  readonly heard: string[] = [];
  notice: string | null = null;
  readonly frames = new Map<string, number>();
  private readonly pictures = new Map<string, string>();
  picture = "";
  readonly secrets: Map<string, { value: string; guarded: boolean }>;
  log = "";
  yes = true;
  before_read: () => Promise<void> = async () => {};
  before_picture: () => Promise<void> = async () => {};
  private readonly calls = new Map<string, (out: Out) => void>();

  private constructor(readonly dir: string, readonly p: Bun.Subprocess<"pipe", "pipe", "pipe">, secrets: Map<string, { value: string; guarded: boolean }>) {
    this.secrets = secrets;
  }

  static async up({ dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-")), settings = {}, env = {}, user = { languages: [], zone: "UTC" }, secrets = new Map<string, { value: string; guarded: boolean }>() }: { dir?: string; user?: Locale; settings?: Record<string, Value>; env?: Record<string, string>; secrets?: Browser["secrets"] } = {}): Promise<Browser> {
    const p = Bun.spawn([process.execPath, path.join(ROOT, "addons/browser/main.ts")], { cwd: dir, env: { ...process.env, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const b = new Browser(dir, p, secrets);
    const { promise, resolve } = Promise.withResolvers<undefined>();
    void (async () => {
      for await (const piece of p.stderr) {
        b.log += new TextDecoder().decode(piece);
      }
    })();
    void (async () => {
      let rest = "";
      const decoder = new TextDecoder();
      for await (const piece of p.stdout) {
        const lines = (rest + decoder.decode(piece, { stream: true })).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          const msg: unknown = JSON.parse(line);
          (msg as FromAddon).$ === "ready" ? resolve(undefined) : b.took(msg as FromAddon);
        }
      }
    })();
    b.send({ $: "hello", protocol: 1, data: dir, user, saved: [...secrets.keys()], settings: { scale: "Sharp", program: chrome(), idle: 15, ...settings } });
    await promise;
    return b;
  }

  send(msg: ToAddon): void {
    void this.p.stdin.write(JSON.stringify(msg) + "\n");
    void this.p.stdin.flush();
  }

  private reply(msg: ToAddon): void {
    try {
      this.send(msg);
    } catch (err) {
      // it asked as it ended
      if ((err as NodeJS.ErrnoException).code !== "EPIPE") {
        throw err;
      }
    }
  }

  private took(msg: FromAddon): void {
    const answer = (id: string, more: { ok: boolean; value?: string; why?: string }) => this.reply({ $: "answer", id, ...more });
    switch (msg.$) {
      case "result":
        // any two signs turn up in a picture's data by chance
        this.heard.push(JSON.stringify({ ...msg.out, imgs: undefined }));
        this.calls.get(msg.id)?.(msg.out);
        return;
      case "card":
        (msg.card.folded ? this.folded : this.cards).set(msg.card.key, { mon: msg.mon, card: msg.card });
        answer(msg.id, { ok: true });
        return;
      case "uncard":
        this.cards.delete(msg.card);
        this.folded.delete(msg.card);
        answer(msg.id, { ok: true });
        return;
      case "tell":
        this.told.push(msg);
        this.heard.push(msg.text);
        answer(msg.id, { ok: true });
        return;
      case "save":
        this.secrets.set(msg.name, msg);
        answer(msg.id, { ok: true });
        return;
      case "read": {
        const kept = this.secrets.get(msg.name);
        const ok = kept !== undefined && (!kept.guarded || this.yes);
        void this.before_read().then(() => answer(msg.id, ok ? { ok, value: kept.value } : { ok, why: kept === undefined ? "nothing is kept as " + msg.name : "the user said no" }));
        return;
      }
      case "notice":
        this.notice = msg.text;
        return;
      case "frame":
        void this.before_picture().then(() => {
          this.pictures.set(msg.card, msg.data);
          this.frames.set(msg.card, msg.n);
          this.picture = msg.data;
          this.reply({ $: "next", card: msg.card });
        });
    }
  }

  async fetch(url: string, script: string, ms = 30e3, id: string = crypto.randomUUID()): Promise<Out> {
    return await this.call("fetch", { url, script }, "a", undefined, [], { id, until: Date.now() + ms });
  }

  async call(tool: string, input: Record<string, unknown> = {}, mon = "a", submon?: string, folders: string[] = [], { id = crypto.randomUUID(), until }: { id?: string; until?: number } = {}): Promise<Out> {
    const { promise, resolve } = Promise.withResolvers<Out>();
    this.calls.set(id, resolve);
    this.send({ $: "call", id, tool, input, mon, submon, folders, until } as ToAddon);
    return await promise;
  }

  watched(mon = "a"): Card | undefined {
    return [...this.folded.values()].find((x) => x.mon === mon)?.card;
  }

  card(): Card {
    const [first] = this.cards.values();
    if (first === undefined) {
      throw new Error("no card is shown");
    }
    return first.card;
  }

  live(card = this.card()) {
    const live = card.blocks.find((b) => b.$ === "live");
    if (live === undefined) {
      throw new Error("the card has no live picture");
    }
    return live;
  }

  async sees(label?: string): Promise<void> {
    const { key } = this.card();
    this.frames.has(key) || this.send({ $: "next", card: key });
    await until("a picture of " + this.card().title, () => this.frames.has(key));
    await Bun.sleep(150);
    await this.sees_the_card(label);
  }

  // a card names its cut and its fields before a picture shows them, and what is done on the one before is refused
  private async sees_the_card(label?: string): Promise<void> {
    await until("the picture of what the card shows" + (label === undefined ? "" : ", with the field " + label), async () => {
      const [jpeg, { width, height }] = [this.pictures.get(this.card().key), this.live()];
      if (jpeg === undefined) {
        return false;
      }
      const picture = await read_picture(jpeg);
      const scale = picture.width / width;
      return Math.abs(picture.height - height * scale) < 2 && (label === undefined || shows_a_box(picture, this.spot(label), Math.round(EDGE * scale)));
    });
  }

  async whole(): Promise<void> {
    const full = this.button("Open full page");
    full !== "" && this.act(full);
    await until("the whole page", () => this.live().height === 640);
    await this.sees();
  }

  async says_nowhere(): Promise<void> {
    await until("the card to say so", () => JSON.stringify(this.card()).includes("What you type now goes nowhere. Choose a field to go on."));
  }

  spot(label: string) {
    const spot = this.live().spots.find((s) => s.label === label);
    if (spot === undefined) {
      throw new Error("no field " + label + " in " + JSON.stringify(this.live().spots));
    }
    return spot;
  }

  async types(label: string, text: string): Promise<void> {
    await this.sees_the_card(label);
    const { x, y, w, h, key } = this.spot(label);
    const n = this.n();
    this.input({ $: "tap", x: x + w / 2, y: y + h / 2, spot: key });
    await until("the focus in " + label, () => {
      const { width, height, spots, note } = this.live();
      if (!spots.some((s) => s.key === key && s.focused)) {
        throw new Error("tapped on picture " + n + ", and the card shows " + JSON.stringify({ picture: this.n(), width, height, note, spots }));
      }
      return true;
    });
    this.input(...Array.from(text, (c): Input => ({ $: "text", text: c })));
  }

  n(): number {
    return this.frames.get(this.card().key) ?? 0;
  }

  input(...inputs: Input[]): void {
    this.input_on(this.n(), ...inputs);
  }

  input_on(n: number, ...inputs: Input[]): void {
    this.send({ $: "input", card: this.card().key, n, inputs });
  }

  button(label: string): string {
    return this.card().blocks.flatMap((b) => (b.$ === "buttons" ? b.buttons : [])).find((b) => b.label === label)?.action ?? "";
  }

  act(action: string): void {
    this.send({ $: "act", card: this.card().key, action, values: {} });
  }

  async down(): Promise<void> {
    this.send({ $: "stop", why: "off" });
    await this.p.exited;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.down();
  }
}
