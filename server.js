const http=require("http"),fs=require("fs"),path=require("path"),{WebSocketServer}=require("ws");
const PORT=process.env.PORT||3000,idx=path.join(__dirname,"public","index.html"),history={},statuses={};
const cleanNum=(n)=>String(n||"").replace(/\D/g,"").slice(0,18);
const makeDmKey=(a,b)=>"dm:"+[cleanNum(a),cleanNum(b)].filter(Boolean).sort().join("__");
const cleanGroup=(g)=>"grp:"+String(g||"").toLowerCase().replace(/[^a-z0-9-_]/g,"").slice(0,28);

function personalAiReply(prompt,userName){
  const q=String(prompt||"").trim(),l=q.toLowerCase(),who=userName||"there";
  if(!q)return"Hey "+who+"! Ask me anything — study help, drafting messages, ideas, or quick explanations.";
  if(l.includes("hello")||l.includes("hi")||l.includes("hey"))return"Hey "+who+"! I'm Pulse AI, your personal assistant right inside PulseChat. What are we working on today?";
  if(l.includes("bece")||l.includes("exam")||l.includes("math")||l.includes("science"))return"Quick study plan for "+who+": 1) Write the key rule or formula, 2) Work through one concrete example, 3) Test yourself from memory for 2 minutes.";
  if(l.includes("status")||l.includes("group")||l.includes("call"))return"Tip: Switch to Updates to post a Status, use Make/Join for a Group, or open a DM and tap Audio/Video to call.";
  if(l.includes("apk")||l.includes("render"))return"For your APK: keep the WebView pointed at https://pulsechat-app-zrft.onrender.com, enable Alerts, and add a database before public release.";
  return"Here's a quick take on \""+q.slice(0,160)+"\": start with the simplest step, verify it on two devices, and tell me if you want a draft, checklist, or breakdown.";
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

const wss=new WebSocketServer({server});
const sendRoom=(r,p,skipWs=null)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c!==skipWs&&c.readyState===1&&c.room===r)c.send(raw);});};
const sendToPhone=(phone,p)=>{const d=cleanNum(phone);if(!d)return;const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1&&c.phone===d)c.send(raw);});};
const broadcastAll=(p)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1)c.send(raw);});};
const roomCount=(r)=>[...wss.clients].filter(c=>c.readyState===1&&c.room===r).length;

wss.on("connection",ws=>{
  ws.room="ai";ws.phone="";
  ws.send(JSON.stringify({type:"statuses",items:Object.values(statuses).slice(-40)}));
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
      ws.send(JSON.stringify({type:"history",room:ws.room,online:roomCount(ws.room),messages:history[ws.room]||[]}));
      sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)});
    }else if(m.type==="status_post"){
      const phone=cleanNum(m.phone)||ws.phone||("anon_"+Date.now().toString(36));
      const item={id:phone,phone,name:String(m.name||phone).trim().slice(0,24)||"Guest",text:String(m.text||"").trim().slice(0,240),bg:String(m.bg||"#0b5345"),time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})};
      if(!item.text)return;
      statuses[phone]=item;
      broadcastAll({type:"statuses",items:Object.values(statuses).slice(-40)});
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
      const entry={id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),sender:String(m.sender||senderPhone||"Guest").trim().slice(0,24)||"Guest",phone:senderPhone,text:t.slice(0,2000),quote:m.quote||null,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),rx:{}};
      history[r]=history[r]||[];history[r].push(entry);if(history[r].length>200)history[r].shift();
      sendRoom(r,{type:"message",room:r,entry});
      if(m.mode==="dm"&&targetPhone&&targetPhone!==senderPhone){
        sendToPhone(targetPhone,{type:"incoming_dm",room:r,fromPhone:senderPhone,fromName:entry.sender,entry});
      }
    }else if(m.type==="react"){
      const r=ws.room,it=(history[r]||[]).find(x=>x.id===m.id);if(!it)return;
      it.rx[m.emoji]=(it.rx[m.emoji]||0)+1;
      sendRoom(r,{type:"reaction",room:r,id:m.id,rx:it.rx});
    }
  });
  ws.on("close",()=>sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)}));
});
server.listen(PORT,"0.0.0.0",()=>console.log("PulseChat http://localhost:"+PORT));