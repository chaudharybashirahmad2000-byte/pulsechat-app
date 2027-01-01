const http=require("http"),fs=require("fs"),path=require("path"),{WebSocketServer}=require("ws");
const PORT=process.env.PORT||3000;
const idx=path.join(__dirname,"public","index.html");
const dataDir=path.join(__dirname,"data");
const storeFile=path.join(dataDir,"pulsechat-store.json");
const cleanNum=(n)=>String(n||"").replace(/\D/g,"").slice(0,18);
const makeDmKey=(a,b)=>"dm:"+[cleanNum(a),cleanNum(b)].filter(Boolean).sort().join("__");
const cleanGroup=(g)=>"grp:"+String(g||"").toLowerCase().replace(/[^a-z0-9-_]/g,"").slice(0,28);

let store={history:{},statuses:{}};
try{
  fs.mkdirSync(dataDir,{recursive:true});
  if(fs.existsSync(storeFile)){
    const parsed=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    if(parsed&&typeof parsed==="object"){
      store.history=parsed.history||{};
      store.statuses=parsed.statuses||{};
    }
  }
}catch{}

let saveTimer=null;
function flushStore(){
  try{
    fs.mkdirSync(dataDir,{recursive:true});
    const tmp=storeFile+".tmp";
    fs.writeFileSync(tmp,JSON.stringify(store),"utf8");
    fs.renameSync(tmp,storeFile);
  }catch{}
}
function scheduleSave(){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(flushStore,400);
}

function personalAiReply(prompt,userName){
  const q=String(prompt||"").trim(),l=q.toLowerCase(),who=userName||"there";
  if(!q)return"Hey "+who+"! Ask me anything.";
  if(l.includes("hello")||l.includes("hi")||l.includes("hey"))return"Hey "+who+"! How can I help you today?";
  if(l.includes("call")||l.includes("video"))return"Open any DM or group chat and tap the phone or video icon in the top bar to start a call.";
  if(l.includes("status"))return"Go to Updates on the left, type your status, pick a colour, and tap Post Status.";
  return"Here's a quick answer for "+who+": "+q.slice(0,220);
}

const server=http.createServer(async(req,res)=>{
  if(req.url==="/health"){res.writeHead(200);return res.end("ok");}
  if(req.url==="/api/ai"&&req.method==="POST"){
    let body="";req.on("data",c=>body+=c);
    req.on("end",async()=>{
      let prompt="",user="there";
      try{const p=JSON.parse(body||"{}");prompt=p.prompt||"";user=p.user||"there";}catch{}
      const apiUrl=process.env.AI_API_URL,apiKey=process.env.AI_API_KEY;
      if(apiUrl&&apiKey){
        try{
          const r=await fetch(apiUrl,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+apiKey},body:JSON.stringify({model:process.env.AI_MODEL||"gpt-4o-mini",messages:[{role:"system",content:"You are Pulse AI, a helpful personal chatbot inside PulseChat."},{role:"user",content:prompt}]})});
          const j=await r.json();
          const reply=j?.choices?.[0]?.message?.content||personalAiReply(prompt,user);
          res.writeHead(200,{"Content-Type":"application/json"});return res.end(JSON.stringify({reply}));
        }catch{}
      }
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify({reply:personalAiReply(prompt,user)}));
    });
    return;
  }
  fs.readFile(idx,(e,d)=>{if(e){res.writeHead(500);return res.end("Error");}res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end(d);});
});

const wss=new WebSocketServer({server,maxPayload:524288});
const sendRoom=(r,p,skipWs=null)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c!==skipWs&&c.readyState===1&&c.room===r)c.send(raw);});};
const sendToPhone=(phone,p)=>{const d=cleanNum(phone);if(!d)return;const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1&&c.phone===d)c.send(raw);});};
const broadcastAll=(p)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1)c.send(raw);});};
const roomCount=(r)=>[...wss.clients].filter(c=>c.readyState===1&&c.room===r).length;

const heartbeat=setInterval(()=>{
  wss.clients.forEach(ws=>{
    if(ws.isAlive===false)return ws.terminate();
    ws.isAlive=false;ws.ping();
  });
},30000);
wss.on("close",()=>clearInterval(heartbeat));

wss.on("connection",ws=>{
  ws.isAlive=true;ws.on("pong",()=>{ws.isAlive=true;});
  ws.room="ai";ws.phone="";
  ws.send(JSON.stringify({type:"statuses",items:Object.values(store.statuses).slice(-100)}));
  ws.on("message",b=>{
    let m;try{m=JSON.parse(b.toString());}catch{return;}
    if(m.type==="register"){
      ws.phone=cleanNum(m.phone);
      ws.user=String(m.user||ws.phone||"Guest").trim().slice(0,24)||"Guest";
    }else if(m.type==="join"){
      ws.phone=cleanNum(m.phone)||ws.phone;
      ws.user=String(m.user||ws.phone||"Guest").trim().slice(0,24)||"Guest";
      if(m.mode==="dm"&&ws.phone&&cleanNum(m.target))ws.room=makeDmKey(ws.phone,m.target);
      else if(m.mode==="group"&&cleanGroup(m.room))ws.room=cleanGroup(m.room);
      else ws.room="ai";
      ws.send(JSON.stringify({type:"history",room:ws.room,online:roomCount(ws.room),messages:store.history[ws.room]||[]}));
      sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)});
    }else if(m.type==="status_post"){
      const phone=cleanNum(m.phone)||ws.phone||("anon_"+Date.now().toString(36));
      const text=String(m.text||"").trim().slice(0,240);
      if(!text)return;
      store.statuses[phone]={id:phone,phone,name:String(m.name||phone).trim().slice(0,24)||"Guest",text,bg:String(m.bg||"#005c4b"),time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})};
      scheduleSave();
      broadcastAll({type:"statuses",items:Object.values(store.statuses).slice(-100)});
    }else if(m.type==="status_delete"){
      const id=String(m.id||"").trim();
      if(id&&store.statuses[id]){
        delete store.statuses[id];
        scheduleSave();
        broadcastAll({type:"statuses",items:Object.values(store.statuses).slice(-100)});
      }
    }else if(m.type==="clear_room"){
      const r=ws.room;
      if(r&&r!=="ai"){
        delete store.history[r];
        scheduleSave();
        sendRoom(r,{type:"history",room:r,online:roomCount(r),messages:[]});
      }
    }else if(m.type==="typing"){
      sendRoom(ws.room,{type:"typing",room:ws.room,user:String(m.user||ws.phone||"Someone").slice(0,24)},ws);
    }else if(m.type==="signal"){
      sendRoom(ws.room,{type:"signal",from:ws.phone||ws.user||"peer",data:m.data},ws);
      if(m.targetPhone)sendToPhone(m.targetPhone,{type:"incoming_call",fromPhone:ws.phone,fromName:ws.user,video:!!m.video});
    }else if(m.type==="message"){
      const t=String(m.text||"").trim();if(!t)return;
      const senderPhone=cleanNum(m.senderPhone||ws.phone);
      const targetPhone=cleanNum(m.targetPhone);
      const r=(m.mode==="dm"&&senderPhone&&targetPhone)?makeDmKey(senderPhone,targetPhone):ws.room;
      const entry={id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),sender:String(m.sender||senderPhone||"Guest").trim().slice(0,24)||"Guest",phone:senderPhone,avatar:typeof m.avatar==="string"?m.avatar.slice(0,180000):"",text:t.slice(0,2000),quote:m.quote||null,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),rx:{}};
      store.history[r]=store.history[r]||[];
      store.history[r].push(entry);
      if(store.history[r].length>2000)store.history[r].shift();
      scheduleSave();
      sendRoom(r,{type:"message",room:r,entry});
      if(m.mode==="dm"&&targetPhone&&targetPhone!==senderPhone){
        sendToPhone(targetPhone,{type:"incoming_dm",room:r,fromPhone:senderPhone,fromName:entry.sender,entry});
      }
    }else if(m.type==="react"){
      const r=ws.room,it=(store.history[r]||[]).find(x=>x.id===m.id);if(!it)return;
      it.rx[m.emoji]=(it.rx[m.emoji]||0)+1;
      scheduleSave();
      sendRoom(r,{type:"reaction",room:r,id:m.id,rx:it.rx});
    }
  });
  ws.on("close",()=>sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)}));
});
process.on("SIGTERM",()=>{flushStore();process.exit(0);});
process.on("SIGINT",()=>{flushStore();process.exit(0);});
server.listen(PORT,"0.0.0.0",()=>console.log("PulseChat http://localhost:"+PORT));