import {createClient} from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
const CFG=window.APP_CONFIG||{};
const sb=window.__TEST_SB||createClient(CFG.SUPABASE_URL,CFG.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true}});
const $=s=>document.querySelector(s);
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=n=>{n=Number(n||0);return n>=1e7?"Rs. "+(+(n/1e7).toFixed(2))+" Cr":"Rs. "+(+(n/1e5).toFixed(1))+" lakh"};
const foreign=c=>!!(c&&String(c).trim()&&String(c).trim().toLowerCase()!=="pakistan");
const unwrap=r=>{if(r&&r.error)throw r.error;return r?r.data:null};
const st={user:null,name:"",menu:false,route:"home",rooms:null,rid:null,tab:"live",R:null,teams:[],players:[],auction:null,history:[],members:[],profiles:{},rules:[],steps:[],tmpl:[],
 authMode:"login",msg:"",pf:"",psq:"",pst:"all",pshow:120,tsec:0,pending:false,ch:null,poll:null,tick:null};

/* ---------------- small helpers ---------------- */
function toast(m,bad){const t=$("#toast");if(!t)return;const d=document.createElement("div");if(bad)d.className="bad";d.textContent=m;t.appendChild(d);setTimeout(()=>d.remove(),bad?4500:2800)}
const guard=fn=>async(...a)=>{try{return await fn(...a)}catch(e){toast((e&&e.message)||String(e),1)}};
async function pageAll(table,rid,cols="*",order="id"){let out=[],from=0;for(;;){const r=await sb.from(table).select(cols).eq("room_id",rid).order(order).range(from,from+999);const d=unwrap(r)||[];out=out.concat(d);if(d.length<1000)break;from+=1000}return out}
const me=()=>st.members.find(m=>m.user_id===(st.user&&st.user.id));
const isHost=()=>{const m=me();return !!m&&m.role==="host"};
const myTeam=()=>{const m=me();return m&&m.team_id?st.teams.find(t=>t.id===m.team_id):null};
const tname=id=>(st.teams.find(t=>t.id===id)||{}).name||"";
const pname=uid=>(st.profiles[uid]||"Player");
const P=id=>st.players.find(p=>p.id===id);
const stepFor=p=>{let s=250000;for(const r of st.steps)if(Number(r.min_price)<=p)s=Number(r.step);return s};
const minBid=()=>{const a=st.auction;if(!a||a.state!=="live")return 0;return a.bid_team_id?Number(a.current_bid)+stepFor(Number(a.current_bid)):Number(a.current_bid)};
const link=()=>location.origin+location.pathname+"#/join/"+(st.R?st.R.code:"");

/* ---------------- boot + routing ---------------- */
async function boot(){
 if(!CFG.SUPABASE_URL||/YOUR-/.test(CFG.SUPABASE_URL)){$("#app").innerHTML=`<div class="wrap"><div class="card narrow"><h2>Almost there</h2><p>Open <b>config.js</b> and paste your Supabase URL and anon key, then redeploy.</p></div></div>`;return}
 const {data}=await sb.auth.getSession();st.user=data&&data.session?data.session.user:null;
 sb.auth.onAuthStateChange((_e,s)=>{const u=s?s.user:null;if((u&&u.id)!==(st.user&&st.user.id)){st.user=u;route()}});
 addEventListener("hashchange",route);route();
}
async function route(){
 const h=location.hash.replace(/^#\/?/,"").split("/");stopRoom();st.menu=false;
 if(!st.user){if(h[0]==="join"&&h[1])sessionStorage.setItem("pj",h[1]);st.route="auth";return paint(true)}
 try{const pn=localStorage.getItem("pendingName");if(pn){await sb.rpc("set_display_name",{p_name:pn});localStorage.removeItem("pendingName")}}catch(e){}
 const pj=sessionStorage.getItem("pj");if(pj){sessionStorage.removeItem("pj");h[0]="join";h[1]=pj}
 if(h[0]==="join"&&h[1]){try{const r=unwrap(await sb.rpc("join_room",{p_code:h[1]}));location.hash="#/room/"+r.id}catch(e){toast(e.message,1);location.hash="#/"}return}
 if(h[0]==="room"&&h[1]){st.route="room";st.rid=h[1];st.tab=h[2]||"live";return enterRoom(h[1])}
 if(h[0]==="new"){st.route="new";await loadTemplate();return paint(true)}
 st.route="home";await loadHome();
}
async function loadHome(){
 try{const me_=unwrap(await sb.from("profiles").select("display_name").eq("user_id",st.user.id).maybeSingle());st.name=me_?me_.display_name:"";
  st.rooms=unwrap(await sb.from("room_members").select("role,team_id,rooms(id,code,name,host,locked)").eq("user_id",st.user.id))||[]}catch(e){toast(e.message,1);st.rooms=[]}
 paint(true);
}
async function loadTemplate(){try{st.tmpl=unwrap(await sb.from("template_teams").select("name").order("pos"))||[]}catch(e){st.tmpl=[]}}

/* ---------------- one room ---------------- */
function stopRoom(){if(st.ch){try{sb.removeChannel(st.ch)}catch(e){}st.ch=null}clearInterval(st.poll);clearInterval(st.tick);st.poll=st.tick=null}
async function enterRoom(id){
 try{
  const R=unwrap(await sb.from("rooms").select("*").eq("id",id).maybeSingle());if(!R)throw new Error("Auction not found, or you are not a member");st.R=R;
  const [teams,players,history,members,steps,rules]=await Promise.all([pageAll("teams",id,"*","name"),pageAll("players",id,"*","id"),pageAll("history",id,"*","player_id"),pageAll("room_members",id,"*","user_id"),pageAll("bid_rules",id,"*","min_price"),pageAll("rules",id,"*","key")]);
  st.teams=teams;st.players=players;st.history=history;st.members=members;st.steps=steps;st.rules=rules;
  st.auction=unwrap(await sb.from("auction").select("*").eq("room_id",id).maybeSingle());await loadProfiles();
 }catch(e){toast(e.message,1);location.hash="#/";return}
 st.ch=sb.channel("room-"+id);
 for(const t of ["players","teams","auction","history","room_members"])st.ch.on("postgres_changes",{event:"*",schema:"public",table:t,filter:"room_id=eq."+id},p=>change(t,p));
 st.ch.on("postgres_changes",{event:"*",schema:"public",table:"rooms",filter:"id=eq."+id},p=>change("rooms",p));
 st.ch.subscribe();
 let n=0;st.poll=setInterval(()=>{if(!document.hidden)quick(++n%3===0)},5000);
 st.tick=setInterval(()=>{const e=document.getElementById("cd");if(e){const left=Math.max(0,Math.round((Number(e.dataset.end)-Date.now())/1000));e.textContent="⏱ "+left+"s"}},500);
 paint(true);
}
async function loadProfiles(){const ids=[...new Set(st.members.map(m=>m.user_id))];if(!ids.length)return;try{const d=unwrap(await sb.from("profiles").select("user_id,display_name").in("user_id",ids))||[];d.forEach(x=>st.profiles[x.user_id]=x.display_name)}catch(e){}}
function change(t,p){
 const keys={players:"id",teams:"id",history:"player_id",room_members:"user_id"};
 if(t==="auction"){st.auction=p.eventType==="DELETE"?null:p.new}
 else if(t==="rooms"){if(p.new)st.R=p.new}
 else{const L=st[t==="room_members"?"members":t],k=keys[t];
  if(p.eventType==="DELETE"){const i=L.findIndex(x=>x[k]===p.old[k]);if(i>=0)L.splice(i,1)}
  else{const i=L.findIndex(x=>x[k]===p.new[k]);if(i>=0)L[i]={...L[i],...p.new};else L.push(p.new)}
  if(t==="room_members")loadProfiles().then(()=>paint())}
 paint();
}
// safety net: realtime can miss events on weak networks, so re-read the small tables every few seconds
async function quick(full){
 if(!st.rid)return;const id=st.rid;
 try{st.auction=unwrap(await sb.from("auction").select("*").eq("room_id",id).maybeSingle());
  st.teams=await pageAll("teams",id,"*","name");st.history=await pageAll("history",id,"*","player_id");
  const m=await pageAll("room_members",id,"*","user_id");if(JSON.stringify(m)!==JSON.stringify(st.members)){st.members=m;await loadProfiles()}
  if(full||!st.players.length){st.players=await pageAll("players",id,"*","id")}
  else{const snap=await pageAll("players",id,"id,status,team_id,sold_price","id");const map=new Map(snap.map(x=>[x.id,x]));st.players=st.players.map(p=>map.has(p.id)?{...p,...map.get(p.id)}:p)}
 }catch(e){}
 paint();
}

/* ---------------- views ---------------- */
function topbar(){return `<header class="top"><a class="brand" href="#/">🏏 ${esc(CFG.APP_NAME||"Auction Rooms")}</a><div class="sp"></div>${st.user?`<button class="ghost" data-a="menu">👤 ${esc(st.name||"Me")}</button>`:""}</header>${st.menu?`<div class="wrap"><div class="card"><div class="row"><button data-a="rename">✏️ Change my name</button><button data-a="logout">Log out</button><button class="danger" data-a="delacc">Delete my account</button></div></div></div>`:""}`}
function view(){
 if(st.route==="auth")return topbar()+authView();
 if(st.route==="new")return topbar()+newView();
 if(st.route==="room"&&st.R)return topbar()+roomView();
 return topbar()+homeView();
}
function authView(){
 const login=st.authMode==="login",pj=sessionStorage.getItem("pj");
 return `<div class="wrap"><div class="card narrow"><h2>${login?"Log in":"Create your account"}</h2>${pj?`<p class="info">You were invited to an auction (code <b>${esc(pj)}</b>). ${login?"Log in":"Sign up"} to join it.</p>`:""}
 ${login?"":`<input id="aName" placeholder="Your name" maxlength="30" style="margin-bottom:8px">`}
 <input id="aEmail" type="email" placeholder="Email" autocomplete="email" style="margin-bottom:8px"><input id="aPass" type="password" placeholder="Password (min 6 characters)" autocomplete="${login?"current-password":"new-password"}" style="margin-bottom:10px">
 <button class="primary" data-a="auth" style="width:100%">${login?"Log in":"Sign up"}</button>
 <p class="muted">${login?"New here?":"Already have an account?"} <a href="#" data-a="authMode">${login?"Create an account":"Log in"}</a></p>${st.msg?`<p class="info">${esc(st.msg)}</p>`:""}</div></div>`;
}
function homeView(){
 const L=st.rooms;
 return `<div class="wrap"><h2>Hello ${esc(st.name||"there")} 👋</h2>
 <div class="grid"><div class="card"><h3>➕ Host an auction</h3><p class="muted">Create your own auction and invite your friends.</p><button class="primary" data-a="goNew">Create auction</button></div>
 <div class="card"><h3>🔑 Join with a code</h3><div class="row"><input id="jcode" placeholder="e.g. N85HV8" maxlength="6" style="text-transform:uppercase"><button data-a="join">Join</button></div></div></div>
 <h3>My auctions</h3>${L===null?`<p class="muted">Loading…</p>`:L.length?`<div class="grid">${L.map(x=>x.rooms?`<div class="card"><div class="row"><b style="flex:1">${esc(x.rooms.name)}</b><span class="chip ${x.role}">${esc(x.role)}</span></div><p class="muted">Code <b class="gold">${esc(x.rooms.code)}</b>${x.rooms.locked?" · 🔒 locked":""}</p><button class="primary" data-a="open" data-id="${x.rooms.id}">Open</button></div>`:"").join("")}</div>`:`<p class="muted">You are not in any auction yet. Create one or join with a code.</p>`}</div>`;
}
function newView(){
 const names=(st.tmpl.length?st.tmpl.map(t=>t.name):["Team 1","Team 2","Team 3","Team 4"]).join("\n");
 return `<div class="wrap"><div class="card" style="max-width:560px;margin:0 auto"><h2>Create an auction</h2>
 <label class="muted">Auction name</label><input id="nName" maxlength="60" placeholder="e.g. Friends PSL Mock 2027" style="margin:4px 0 10px">
 <label class="muted">Teams (one per line, 2 to 16)</label><textarea id="nTeams" style="margin:4px 0 10px">${esc(names)}</textarea>
 <div class="row" style="margin-bottom:10px"><div style="flex:1"><label class="muted">Purse per team (Crore)</label><input id="nPurse" type="number" value="50" min="1" step="1"></div><div style="flex:1"><label class="muted">Max squad size</label><input id="nSquad" type="number" value="20" min="1" max="40"></div></div>
 <label class="row" style="margin-bottom:12px"><input id="nTmpl" type="checkbox" checked style="width:auto;flex:none"> <span>Copy the 903-player PSL sample list</span></label>
 <div class="row"><button class="primary" data-a="create">Create auction</button><button data-a="goHome">Cancel</button></div></div></div>`;
}
function roomView(){
 const h=isHost(),m=me();
 const tabs=[["live","🔴 Live"],["teams","🏆 Teams"],["players","👥 Players"],["results","📜 Results"],["members","⚙️ "+(h?"Manage":"Members")]];
 return `<div class="wrap"><div class="row" style="margin-bottom:6px"><button class="ghost" data-a="goHome">←</button><h2 style="margin:0;flex:1">${esc(st.R.name)}</h2>${m?`<span class="chip ${m.role}">${esc(m.role)}</span>`:""}${st.R.locked?`<span class="chip">🔒 locked</span>`:""}</div>
 <div class="tabs">${tabs.map(([k,l])=>`<button data-a="tab" data-k="${k}" class="${st.tab===k?"on":""}">${l}</button>`).join("")}</div>
 ${st.tab==="teams"?teamsTab():st.tab==="players"?playersTab():st.tab==="results"?resultsTab():st.tab==="members"?membersTab():liveTab()}</div>`;
}
function stateChip(a){const s=a?a.state:"idle";const map={live:["LIVE","s-live"],sold:["SOLD","s-sold"],unsold:["UNSOLD","s-unsold"],paused:["PAUSED","s-idle"]};const x=map[s]||["WAITING","s-idle"];return `<span class="state ${x[1]}">${x[0]}</span>`}
function liveTab(){
 const a=st.auction,h=isHost(),t=myTeam(),pl=a&&a.player_id?P(a.player_id):null,live=a&&a.state==="live";
 const lead=a&&a.bid_team_id?tname(a.bid_team_id):"";
 let out=`<div class="card">${stateChip(a)}${live&&a.timer_end?` <b id="cd" data-end="${a.timer_end}" class="gold">⏱</b>`:""}`;
 if(pl){out+=`<div class="name" style="margin-top:8px">${esc(pl.name)} ${foreign(pl.country)?"✈️":""}</div><div class="muted">${esc(pl.role||"")} · ${esc(pl.country||"")} · base ${fmt(pl.base_price)}</div>
  <div style="margin-top:10px" class="muted">${a.state==="sold"?"Sold for":a.state==="unsold"?"No sale":"Current bid"}</div><div class="big">${fmt(a.state==="unsold"?pl.base_price:a.current_bid)}</div>
  <div class="muted">${lead?`Leading: <b>${esc(lead)}</b>`:(live?"No bid yet – be the first!":"")}</div>`}
 else out+=`<p class="muted" style="margin-top:8px">Waiting for the host to start the next player…</p>`;
 out+=`</div>`;
 if(t&&!h||t&&h){const left=Number(t.purse)-Number(t.spent),mb=minBid(),mine=a&&a.bid_team_id===t.id,vals=live?[mb,mb+stepFor(mb),mb+3*stepFor(mb)]:[];
  out+=`<div class="card"><div class="row"><b style="flex:1">${esc(t.name)}</b><span class="muted">Purse left <b class="gold">${fmt(left)}</b> · Squad ${t.squad_count}/${t.max_squad}</span></div>
  ${live?`<div class="bids">${vals.map(v=>`<button data-a="bid" data-v="${v}" ${mine||v>left?"disabled":""}>${fmt(v)}</button>`).join("")}</div>${mine?`<p class="info" style="margin-top:8px">You hold the highest bid.</p>`:""}`:`<p class="muted">Bid buttons appear when a player goes live.</p>`}</div>`}
 else if(!h){const free=st.teams.filter(x=>!x.owner);
  out+=`<div class="card"><h3>Choose your team</h3>${free.length?`<div class="row">${free.map(x=>`<button data-a="claim" data-id="${x.id}">${esc(x.name)}</button>`).join("")}</div>`:`<p class="muted">All teams have owners. You can watch the auction live.</p>`}</div>`}
 if(h)out+=hostBox(a,live);
 const recent=[...st.history].sort((x,y)=>String(y.at).localeCompare(String(x.at))).slice(0,5);
 if(recent.length)out+=`<div class="card"><h3>Latest</h3>${recent.map(x=>`<div class="line"><span style="flex:1">${esc(x.name)}</span>${x.status==="Sold"?`<span>→ <b>${esc(x.team||"")}</b> · <span class="gold">${fmt(x.price)}</span></span>`:`<span class="muted">Unsold</span>`}</div>`).join("")}</div>`;
 return out;
}
function hostBox(a,live){
 const idle=!a||!["live","paused"].includes(a.state),q=st.pf.toLowerCase();
 const res=q.length>=2?st.players.filter(p=>["Available","Upcoming","Unsold"].includes(p.status)&&p.name.toLowerCase().includes(q)).slice(0,8):[];
 return `<div class="card"><h3>🎛 Host controls</h3>
 ${live?`<div class="row"><button class="primary" data-a="sold">✅ Sold</button><button class="danger" data-a="unsold">❌ Unsold</button><button data-a="skip">⏭ Skip</button><button data-a="undo">↩ Undo last bid</button></div>`
 :`<div class="row" style="margin-bottom:8px"><input id="pick" value="${esc(st.pf)}" placeholder="Search a player to start…" autocomplete="off"><input id="tsec" type="number" min="0" value="${st.tsec}" style="max-width:110px" title="Timer in seconds (0 = no timer)"></div><small>Timer seconds (0 = no timer)</small>
 <div id="pickres">${pickList(res)}</div><p class="muted" style="margin-top:8px">Or open the <a href="#" data-a="tab" data-k="players">Players</a> tab and press Start next to a player.</p>`}</div>`;
}
function pickList(res){return res.length?res.map(p=>`<div class="line"><span style="flex:1">${esc(p.name)} ${foreign(p.country)?"✈️":""} <small>${esc(p.role||"")} · ${fmt(p.base_price)}</small></span><button class="primary" data-a="start" data-id="${p.id}">Start</button></div>`).join(""):""}
function teamsTab(){
 const h=isHost(),m=me(),noTeam=m&&!m.team_id;
 return st.teams.map(t=>{const ps=st.players.filter(p=>p.team_id===t.id&&p.status==="Sold"),mine=m&&m.team_id===t.id,own=t.owner?pname(t.owner):"";
  const memb=st.members.filter(x=>!x.team_id);
  return `<div class="card"><div class="row"><b style="flex:1;font-size:1.1em">${esc(t.name)}</b>${mine?`<span class="chip bidder">your team</span>`:""}</div>
  <div class="muted">Owner: ${own?`<b>${esc(own)}</b>`:"— free —"} · Purse left <b class="gold">${fmt(Number(t.purse)-Number(t.spent))}</b> · Squad ${t.squad_count}/${t.max_squad}</div>
  <div class="row" style="margin-top:8px">${!t.owner&&noTeam?`<button class="primary" data-a="claim" data-id="${t.id}">Claim this team</button>`:""}${mine?`<button data-a="release">Release team</button>`:""}
  ${h&&t.owner&&!mine?`<button data-a="unassign" data-id="${t.id}">Remove owner</button>`:""}${h&&!t.owner&&memb.length?`<select id="as-${t.id}" style="max-width:200px">${memb.map(x=>`<option value="${x.user_id}">${esc(pname(x.user_id))}</option>`).join("")}</select><button data-a="assign" data-id="${t.id}">Assign</button>`:""}</div>
  <details style="margin-top:8px"><summary>Squad (${ps.length})</summary>${ps.length?ps.map(p=>`<div class="pl"><span>${esc(p.name)} ${foreign(p.country)?"✈️":""}</span><span class="gold">${fmt(p.sold_price)}</span></div>`).join(""):`<p class="muted">No players yet.</p>`}</details></div>`}).join("");
}
function playersTab(){
 const h=isHost(),idle=!st.auction||!["live","paused"].includes(st.auction.state);
 return `<div class="card"><div class="row"><input id="psq" value="${esc(st.psq)}" placeholder="Search players…"><select id="pst">${[["all","All"],["Available","Available"],["Sold","Sold"],["Unsold","Unsold"]].map(([v,l])=>`<option value="${v}" ${st.pst===v?"selected":""}>${l}</option>`).join("")}</select></div>
 <div id="plist">${playerRows(h,idle)}</div></div>`;
}
function playerRows(h,idle){
 const q=st.psq.toLowerCase(),L=st.players.filter(p=>(st.pst==="all"||p.status===st.pst)&&(!q||p.name.toLowerCase().includes(q)||String(p.role||"").toLowerCase().includes(q)||String(p.country||"").toLowerCase().includes(q)));
 return `<small>${L.length} players</small>`+L.slice(0,st.pshow).map(p=>`<div class="line"><span style="flex:1">${esc(p.name)} ${foreign(p.country)?"✈️":""}<br><small>${esc(p.role||"")} · ${esc(p.country||"")} · base ${fmt(p.base_price)}</small></span>
  <span style="text-align:right">${p.status==="Sold"?`<b>${esc(tname(p.team_id))}</b><br><span class="gold">${fmt(p.sold_price)}</span>`:`<span class="chip">${esc(p.status)}</span>`}</span>${h&&idle&&["Available","Upcoming","Unsold"].includes(p.status)?`<button class="primary" data-a="start" data-id="${p.id}">Start</button>`:""}</div>`).join("")+(L.length>st.pshow?`<button data-a="more" style="margin-top:8px;width:100%">Show more (${L.length-st.pshow} left)</button>`:"");
}
function resultsTab(){
 const sold=st.history.filter(x=>x.status==="Sold"),spent=sold.reduce((s,x)=>s+Number(x.price||0),0),top=[...sold].sort((a,b)=>b.price-a.price).slice(0,5);
 const L=[...st.history].sort((x,y)=>String(y.at).localeCompare(String(x.at)));
 return `<div class="card"><div class="row"><div style="flex:1"><div class="muted">Players sold</div><div class="big">${sold.length}</div></div><div style="flex:1"><div class="muted">Total spent</div><div class="big">${fmt(spent)}</div></div></div></div>
 ${top.length?`<div class="card"><h3>💰 Most expensive</h3>${top.map(x=>`<div class="line"><span style="flex:1">${esc(x.name)}</span><span>${esc(x.team||"")} · <b class="gold">${fmt(x.price)}</b></span></div>`).join("")}</div>`:""}
 <div class="card"><h3>All results</h3>${L.length?L.map(x=>`<div class="line"><span style="flex:1">${esc(x.name)}</span>${x.status==="Sold"?`<span>${esc(x.team||"")} · <span class="gold">${fmt(x.price)}</span></span>`:`<span class="muted">Unsold</span>`}</div>`).join(""):`<p class="muted">Nothing yet.</p>`}</div>`;
}
function membersTab(){
 const h=isHost(),rv=k=>{const r=st.rules.find(x=>x.key===k);return r?r.val:""};
 return `<div class="card"><h3>📨 Invite friends</h3><div class="code">${esc(st.R.code)}</div><p class="muted">Friends tap the link, sign up or log in, and they are in.</p>
 <div class="row"><button class="primary" data-a="share">Share invite</button><button data-a="copy">Copy link</button></div></div>
 <div class="card"><h3>👥 Members (${st.members.length})</h3>${st.members.map(x=>`<div class="line"><span style="flex:1"><b>${esc(pname(x.user_id))}</b> ${x.user_id===st.user.id?"(you)":""}<br><small>${x.team_id?esc(tname(x.team_id)):"no team"}</small></span><span class="chip ${x.role}">${x.role}</span>${h&&x.role!=="host"?`<button class="danger" data-a="kick" data-id="${x.user_id}">Remove</button>`:""}</div>`).join("")}</div>
 ${h?`<div class="card"><h3>📏 Rules</h3><div class="grid"><div><label class="muted">Max foreign players</label><input id="r-foreign_max" type="number" value="${rv("foreign_max")}"></div><div><label class="muted">Min squad size</label><input id="r-min_squad" type="number" value="${rv("min_squad")}"></div><div><label class="muted">Reserve per empty slot (Rs.)</label><input id="r-reserve_per_slot" type="number" value="${rv("reserve_per_slot")}"></div><div><label class="muted">Cool-down between bids (sec)</label><input id="r-cooldown_sec" type="number" value="${rv("cooldown_sec")}"></div><div><label class="muted">Timer reset on late bid (sec)</label><input id="r-timer_reset_sec" type="number" value="${rv("timer_reset_sec")}"></div></div><div class="row" style="margin-top:10px"><button class="primary" data-a="rules">Save rules</button></div></div>
 <div class="card"><h3>⚠️ Danger zone</h3><div class="row"><button class="danger" data-a="reset">Reset the whole auction</button><button class="danger" data-a="delroom">Delete this auction</button></div></div>`:""}`;
}

/* ---------------- drawing (keeps typing from being wiped) ---------------- */
function paint(force){
 const app=$("#app");if(!app)return;let h;try{h=view()}catch(e){console.error(e);h=`<div class="wrap"><div class="card"><h3>Something went wrong</h3><p>${esc(e.message)}</p></div></div>`}
 if(!force&&app.dataset.h===h)return;
 const ae=document.activeElement;if(!force&&ae&&app.contains(ae)&&/INPUT|TEXTAREA|SELECT/.test(ae.tagName)){st.pending=true;return}
 app.dataset.h=h;app.innerHTML=h;st.pending=false;
}
addEventListener("focusout",()=>setTimeout(()=>{if(st.pending)paint()},200));
document.addEventListener("input",e=>{
 if(e.target.id==="pick"){st.pf=e.target.value;const q=st.pf.toLowerCase(),res=q.length>=2?st.players.filter(p=>["Available","Upcoming","Unsold"].includes(p.status)&&p.name.toLowerCase().includes(q)).slice(0,8):[],el=$("#pickres");if(el)el.innerHTML=pickList(res)}
 if(e.target.id==="tsec")st.tsec=Math.max(0,parseInt(e.target.value)||0);
 if(e.target.id==="psq"){st.psq=e.target.value;st.pshow=120;const el=$("#plist");if(el)el.innerHTML=playerRows(isHost(),!st.auction||!["live","paused"].includes(st.auction.state))}
});
document.addEventListener("change",e=>{if(e.target.id==="pst"){st.pst=e.target.value;st.pshow=120;paint(true)}});

/* ---------------- actions ---------------- */
const rpc=async(n,a)=>unwrap(await sb.rpc(n,a));
const refresh=()=>quick(false);
const A={
 menu(){st.menu=!st.menu;paint(true)},
 async logout(){await sb.auth.signOut();st.user=null;st.rooms=null;st.menu=false;location.hash="#/";route()},
 async rename(){const n=prompt("Your name",st.name||"");if(!n)return;await rpc("set_display_name",{p_name:n});st.name=n.trim();toast("Saved");paint(true)},
 async delacc(){if(prompt("This permanently deletes your account and the auctions you host.\nType DELETE to confirm")!=="DELETE")return;await rpc("delete_my_account");await sb.auth.signOut();st.user=null;location.hash="#/";route()},
 authMode(){st.authMode=st.authMode==="login"?"signup":"login";st.msg="";paint(true)},
 async auth(){const email=($("#aEmail").value||"").trim(),pass=$("#aPass").value||"";if(!email||pass.length<6)return toast("Enter your email and a password of at least 6 characters",1);
  if(st.authMode==="signup"){const name=(($("#aName")||{}).value||"").trim();if(name)localStorage.setItem("pendingName",name);
   const {data,error}=await sb.auth.signUp({email,password:pass});if(error)throw error;
   if(!data.session){st.msg="Account created. Check your email, tap the confirmation link, then log in.";st.authMode="login";paint(true)}}
  else{const {error}=await sb.auth.signInWithPassword({email,password:pass});if(error)throw error}},
 goHome(){location.hash="#/"},goNew(){location.hash="#/new"},open(d){location.hash="#/room/"+d.id},
 tab(d){st.tab=d.k;st.pshow=120;paint(true)},more(){st.pshow+=200;paint(true)},
 async join(){const c=($("#jcode").value||"").trim();if(c.length<4)return toast("Type the invite code",1);location.hash="#/join/"+c.toUpperCase()},
 async create(){const name=($("#nName").value||"").trim(),teams=($("#nTeams").value||"").split("\n").map(x=>x.trim()).filter(Boolean),purse=Math.round(Number($("#nPurse").value||0)*1e7),sq=parseInt($("#nSquad").value||"0");
  const r=await rpc("create_room",{p_name:name,p_use_template:$("#nTmpl").checked,p_team_names:teams,p_purse:purse,p_max_squad:sq});toast("Auction created! Code "+r.code);location.hash="#/room/"+r.id},
 async share(){const text="Join my auction "+st.R.name+" – code "+st.R.code;if(navigator.share)try{await navigator.share({title:st.R.name,text,url:link()})}catch(e){}else{await A.copy()}},
 async copy(){try{await navigator.clipboard.writeText(link());toast("Invite link copied")}catch(e){prompt("Copy this link",link())}},
 async claim(d){await rpc("claim_team",{p_team:d.id});toast("Team claimed");await refresh()},
 async release(){await rpc("release_team",{p_room:st.rid});await refresh()},
 async assign(d){const u=($("#as-"+d.id)||{}).value;await rpc("assign_team",{p_team:d.id,p_user:u});await refresh()},
 async unassign(d){await rpc("assign_team",{p_team:d.id,p_user:null});await refresh()},
 async kick(d){if(!confirm("Remove this member?"))return;await rpc("remove_member",{p_room:st.rid,p_user:d.id});await refresh()},
 async start(d){await rpc("start_player",{p_room:st.rid,p_player:d.id,p_timer_sec:st.tsec||0});st.pf="";st.tab="live";await refresh();paint(true)},
 async bid(d){await rpc("place_bid",{p_room:st.rid,p_bid:Number(d.v)});await refresh()},
 async sold(){const r=await rpc("mark_sold",{p_room:st.rid});toast("Sold to "+r.team+" for "+fmt(r.price));await refresh()},
 async unsold(){await rpc("mark_unsold",{p_room:st.rid});await refresh()},
 async skip(){if(!confirm("Skip this player?"))return;await rpc("skip_player",{p_room:st.rid});await refresh()},
 async undo(){await rpc("undo_last_bid",{p_room:st.rid});await refresh()},
 async rules(){for(const k of ["foreign_max","min_squad","reserve_per_slot","cooldown_sec","timer_reset_sec"]){const v=$("#r-"+k).value;if(v==="")continue;await rpc("set_room_rule",{p_room:st.rid,p_key:k,p_val:Number(v)})}toast("Rules saved");await loadRules()},
 async reset(){if(prompt("This puts every player back and sets all team money to zero.\nType RESET to confirm")!=="RESET")return;await rpc("reset_room",{p_room:st.rid});toast("Auction reset");await refresh()},
 async delroom(){if(prompt("Delete this auction for everyone?\nType DELETE to confirm")!=="DELETE")return;await rpc("delete_room",{p_room:st.rid});toast("Auction deleted");location.hash="#/"}
};
async function loadRules(){st.rules=await pageAll("rules",st.rid,"*","key");paint(true)}
document.addEventListener("click",e=>{const el=e.target.closest("[data-a]");if(!el)return;const f=A[el.dataset.a];if(!f)return;e.preventDefault();guard(f)(el.dataset)});
document.addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.target.id==="aEmail"||e.target.id==="aPass"))guard(A.auth)()});
window.__APP={st,A,paint,route,boot};
boot();
