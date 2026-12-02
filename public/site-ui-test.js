const {JSDOM}=require('jsdom'),fs=require('fs');
const code=fs.readFileSync('/mnt/user-data/outputs/auction-rooms-v2/site/app.js','utf8').replace(/^import \{createClient\}[^\n]*\n/,'const createClient=()=>{throw new Error("no real client in test")};\n');
const html=fs.readFileSync('/mnt/user-data/outputs/auction-rooms-v2/site/index.html','utf8').replace(/<script[\s\S]*?<\/script>/g,'');
const dom=new JSDOM(html,{url:'https://auction.test/',runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window;
// ---------------- fake Supabase (in memory) ----------------
const db={rooms:[],room_members:[],teams:[],players:[],auction:[],history:[],bid_rules:[],rules:[],profiles:[{user_id:'u1',display_name:'Ali'},{user_id:'u2',display_name:'Sara'}],
 template_teams:['Karachi Kings','Lahore Qalandars','Islamabad United'].map((name,i)=>({pos:i+1,name})),
 template_players:[{ref:'P1',name:'Babar Azam',country:'Pakistan',role:'Batter',base_price:42000000},{ref:'P2',name:'Steve Smith',country:'Australia',role:'Batter',base_price:22000000},{ref:'P3',name:'Haris Rauf',country:'Pakistan',role:'Bowler',base_price:11000000}]};
let uid=null,authCb=null,seq=0;const calls=[];
function qb(table){const f={fl:[],ord:null,rg:null,cols:'*',one:false};
 const b={select(c){f.cols=c;return b},eq(k,v){f.fl.push(r=>r[k]===v);return b},in(k,a){f.fl.push(r=>a.includes(r[k]));return b},order(k){f.ord=k;return b},range(a,z){f.rg=[a,z];return b},maybeSingle(){f.one=true;return b},then(res,rej){return Promise.resolve(run()).then(res,rej)}};
 function run(){let rows=(db[table]||[]).filter(r=>f.fl.every(x=>x(r)));if(f.ord)rows=[...rows].sort((x,y)=>String(x[f.ord]).localeCompare(String(y[f.ord])));
  if(table==='room_members'&&/rooms\(/.test(f.cols))rows=rows.map(r=>({...r,rooms:db.rooms.find(x=>x.id===r.room_id)}));if(f.rg)rows=rows.slice(f.rg[0],f.rg[1]+1);return {data:f.one?(rows[0]||null):rows,error:null}}
 return b}
const E=m=>({data:null,error:{message:m}}),OK=d=>({data:d===undefined?null:d,error:null});
const rpcs={
 set_display_name:a=>{const p=db.profiles.find(x=>x.user_id===uid);if(p)p.display_name=a.p_name;return OK()},
 create_room:a=>{const id='r'+(++seq),code='ABC12'+seq;db.rooms.push({id,code,name:a.p_name,host:uid,locked:false});db.room_members.push({room_id:id,user_id:uid,role:'host',team_id:null});
  a.p_team_names.forEach((n,i)=>db.teams.push({id:'t'+seq+'_'+i,room_id:id,name:n,purse:a.p_purse,max_squad:a.p_max_squad,spent:0,squad_count:0,owner:null}));
  if(a.p_use_template)db.template_players.forEach((p,i)=>db.players.push({id:'p'+seq+'_'+i,room_id:id,...p,status:'Available',team_id:null,sold_price:null}));
  [[0,250000],[11000000,500000],[22000000,1000000],[42000000,1500000]].forEach(([m,s])=>db.bid_rules.push({room_id:id,min_price:m,step:s}));
  [['foreign_max',7],['min_squad',15],['reserve_per_slot',6000000],['cooldown_sec',2],['timer_reset_sec',10]].forEach(([k,v])=>db.rules.push({room_id:id,key:k,val:v}));
  db.auction.push({room_id:id,player_id:null,state:'idle',current_bid:0,bid_team_id:null,timer_end:null});return OK({id,code})},
 join_room:a=>{const r=db.rooms.find(x=>x.code===String(a.p_code).toUpperCase());if(!r)return E('No auction found with that code');if(!db.room_members.some(m=>m.room_id===r.id&&m.user_id===uid))db.room_members.push({room_id:r.id,user_id:uid,role:'viewer',team_id:null});return OK({id:r.id,name:r.name,role:'viewer'})},
 claim_team:a=>{const t=db.teams.find(x=>x.id===a.p_team);if(t.owner)return E('That team already has an owner');t.owner=uid;const m=db.room_members.find(x=>x.room_id===t.room_id&&x.user_id===uid);m.team_id=t.id;if(m.role!=='host')m.role='bidder';return OK()},
 start_player:a=>{const p=db.players.find(x=>x.id===a.p_player);p.status='Live';Object.assign(db.auction.find(x=>x.room_id===a.p_room),{player_id:p.id,state:'live',current_bid:p.base_price,bid_team_id:null});return OK()},
 place_bid:a=>{const au=db.auction.find(x=>x.room_id===a.p_room),m=db.room_members.find(x=>x.room_id===a.p_room&&x.user_id===uid);if(!m.team_id)return E('Pick a team first');Object.assign(au,{current_bid:a.p_bid,bid_team_id:m.team_id});return OK({ok:true})},
 mark_sold:a=>{const au=db.auction.find(x=>x.room_id===a.p_room),p=db.players.find(x=>x.id===au.player_id),t=db.teams.find(x=>x.id===au.bid_team_id);t.spent+=au.current_bid;t.squad_count++;Object.assign(p,{status:'Sold',team_id:t.id,sold_price:au.current_bid});db.history.push({room_id:a.p_room,player_id:p.id,name:p.name,team:t.name,price:au.current_bid,status:'Sold',at:new Date().toISOString()});au.state='sold';return OK({team:t.name,price:au.current_bid})},
 set_room_rule:a=>{const r=db.rules.find(x=>x.room_id===a.p_room&&x.key===a.p_key);r.val=a.p_val;return OK()}};
w.__TEST_SB={from:t=>qb(t),rpc:async(n,a)=>{calls.push([n,a]);return rpcs[n]?rpcs[n](a):E('rpc '+n+' not faked')},
 auth:{getSession:async()=>({data:{session:uid?{user:{id:uid}}:null}}),onAuthStateChange:cb=>{authCb=cb},signInWithPassword:async()=>{uid='u1';authCb&&authCb('SIGNED_IN',{user:{id:uid}});return OK({})},signUp:async()=>OK({session:null}),signOut:async()=>{uid=null;authCb&&authCb('SIGNED_OUT',null);return OK()}},
 channel:()=>({on(){return this},subscribe(){return this}}),removeChannel(){}};
w.APP_CONFIG={SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'k',APP_NAME:'Auction Rooms'};
w.prompt=()=>null;w.confirm=()=>true;
w.eval(code);
// ---------------- the walkthrough ----------------
const $=s=>w.document.querySelector(s),$$=s=>[...w.document.querySelectorAll(s)],W=ms=>new Promise(r=>setTimeout(r,ms)),txt=()=>w.document.getElementById('app').textContent.replace(/\s+/g,' ');
const fire=(el,type)=>el.dispatchEvent(new w.Event(type,{bubbles:true}));let pass=0,fail=0;
const chk=(l,c,x='')=>{console.log((c?'PASS  ':'FAIL  ')+l+(x?'   ['+x+']':''));if(!c){console.log('      screen: '+txt().slice(0,260));console.log('      last calls: '+calls.slice(-4).map(c=>c[0]).join(', ')+' | hash '+w.location.hash)}c?pass++:fail++};
const click=sel=>{const e=typeof sel==='string'?$(sel):sel;if(!e)throw new Error('missing '+sel);e.click()};
(async()=>{
 await W(50);chk('logged out: login screen shows',/Log in/.test(txt())&&$('#aEmail'));
 $('#aEmail').value='ali@x.com';$('#aPass').value='secret1';click('[data-a=auth]');await W(80);
 chk('after login: home screen with greeting',/Hello Ali/.test(txt())&&/Host an auction/.test(txt()));
 click('[data-a=goNew]');await W(60);
 chk('new-auction form pre-filled with the template teams',$('#nTeams').value.split('\n').length===3&&/Karachi Kings/.test($('#nTeams').value),$('#nTeams').value.replace(/\n/g,', '));
 $('#nName').value='Friends Cup';click('[data-a=create]');await W(120);
 const cr=calls.find(c=>c[0]==='create_room');chk('create_room called with the right values',cr&&cr[1].p_name==='Friends Cup'&&cr[1].p_purse===500000000&&cr[1].p_team_names.length===3&&cr[1].p_use_template===true,JSON.stringify({purse:cr[1].p_purse,teams:cr[1].p_team_names.length}));
 chk('room opens, host badge and Live tab',location_hash().startsWith('#/room/')&&/Friends Cup/.test(txt())&&/Host controls/.test(txt()));
 function location_hash(){return w.location.hash}
 click('[data-k=teams]');await W(40);chk('Teams tab lists the 3 teams',$$('.card b').filter(b=>/Karachi Kings|Lahore Qalandars|Islamabad United/.test(b.textContent)).length>=3);
 click($$('[data-a=claim]')[0]);await W(80);
 chk('claim_team called and host now owns a team',calls.some(c=>c[0]==='claim_team')&&/your team/.test(txt()));
 click('[data-k=players]');await W(40);chk('Players tab lists the 3 template players',/Babar Azam/.test(txt())&&/Steve Smith/.test(txt())&&/Haris Rauf/.test(txt()));
 $('#psq').value='smith';fire($('#psq'),'input');await W(20);chk('search filters the list (1 player)',/1 players/.test($('#plist').textContent)&&!/Babar/.test($('#plist').textContent));
 $('#psq').value='';fire($('#psq'),'input');
 $('#pst').value='Available';fire($('#pst'),'change');await W(30);
 click($$('[data-a=start]').find(b=>true));await W(100);
 const sp=calls.find(c=>c[0]==='start_player');chk('Start pressed: start_player called',!!sp,sp&&JSON.stringify(sp[1]));
 chk('Live tab shows LIVE player and 3 bid buttons',/LIVE/.test(txt())&&$$('.bids button').length===3,$$('.bids button').map(b=>b.textContent).join(' | '));
 const first=$$('.bids button')[0].textContent;chk('first bid button = the base price (no bids yet)',/lakh|Cr/.test(first),first);
 click($$('.bids button')[1]);await W(100);
 const bd=calls.find(c=>c[0]==='place_bid');chk('place_bid called with a number',bd&&typeof bd[1].p_bid==='number',bd&&bd[1].p_bid);
 chk('after bidding: "You hold the highest bid", buttons disabled',/You hold the highest bid/.test(txt())&&$$('.bids button').every(b=>b.disabled));
 click('[data-a=sold]');await W(100);chk('Sold pressed: mark_sold called and SOLD shown',calls.some(c=>c[0]==='mark_sold')&&/SOLD/.test(txt()));
 click('[data-k=results]');await W(40);chk('Results tab: 1 player sold with the team name',/Players sold\s*1/.test(txt())&&/Total spent/.test(txt()));
 click('[data-k=members]');await W(40);chk('Manage tab shows the invite code and rules form',/ABC121/.test(txt())&&$('#r-foreign_max')&&$('#r-foreign_max').value==='7',$('.code')&&$('.code').textContent);
 $('#r-foreign_max').value='3';click('[data-a=rules]');await W(120);
 {const rr=calls.filter(c=>c[0]==='set_room_rule');chk('Save rules: set_room_rule sent for all 5 rules',rr.length===5&&rr.find(c=>c[1].p_key==='foreign_max')[1].p_val===3,rr.map(c=>c[1].p_key+'='+c[1].p_val).join(', '))}
 // ---- a friend opens the invite link
 click('[data-a=menu]');await W(20);click('[data-a=logout]');await W(100);
 chk('logout returns to the login screen',/Log in/.test(txt()));
 w.location.hash='#/join/ABC121';await W(60);chk('invite link while logged out: login screen mentions the code',/ABC121/.test(txt()));
 $('#aEmail').value='sara@x.com';$('#aPass').value='secret2';uid=null;
 // the fake signs in as u1; switch to the friend before the app routes
 w.__TEST_SB.auth.signInWithPassword=async()=>{uid='u2';authCb&&authCb('SIGNED_IN',{user:{id:uid}});return OK({})};
 click('[data-a=auth]');await W(200);
 chk('friend is taken into the room via join_room',calls.some(c=>c[0]==='join_room'&&c[1].p_code==='ABC121')&&/Friends Cup/.test(txt()));
 chk('friend is a viewer and is offered the free teams',/viewer/.test(txt())&&/Choose your team/.test(txt())&&$$('[data-a=claim]').length===2,$$('[data-a=claim]').map(b=>b.textContent).join(', '));
 chk('friend sees NO host controls',!/Host controls/.test(txt()));
 click($$('[data-a=claim]')[0]);await W(100);chk('friend claims a team and gets the bid area',/Purse left/.test(txt())&&/Bid buttons appear/.test(txt()));
 console.log('\n'+pass+' passed, '+fail+' failed');process.exit(fail?1:0);
})().catch(e=>{console.log('TEST CRASH',e.message);process.exit(2)});
