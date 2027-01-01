const http=require("http"),fs=require("fs"),path=require("path"),{WebSocketServer}=require("ws");
const PORT=process.env.PORT||3000,idx=path.join(__dirname,"public","index.html"),history={};
const cleanNum=(n)=>String(n||"").replace(/\D/g,"").slice(0,18);
const makeDmKey=(a,b)=>"dm:"+[cleanNum(a),cleanNum(b)].filter(Boolean).sort().join("__");
const cleanGroup=(g)=>"grp:"+String(g||"").toLowerCase().replace(/[^a-z0-9-_]/g,"").slice(0,28);

function localAiReply(prompt){
  const q=String(prompt||"").trim(),l=q.toLowerCase();
  if(!q)return"Ask me anything — study notes, message drafts, or app ideas.";
  if(l.includes("bece")||l.includes("math")||l.includes("science"))return"Try 3 steps: (1) state the rule or formula, (2) solve one clear example, (3) check your answer.";
  if(l.includes("apk")||l.includes("a32")||l.includes("render"))return"Test DMs with both devices registered on their own numbers, verify HTTPS/WSS, and add FCM push before wide APK release.";
  return"Pulse AI: For \""+q.slice(0,140)+"\", test with two distinct numbers first and watch the incoming banner.";
}

const server=http.createServer(async(req,res)=>{
  if(req.url==="/health"){res.writeHead(200);return res.end("ok");}
  if(req.url==="/api/ai"&&req.method==="POST"){
    let body="";req.on("data",c=>body+=c);
    req.on("end",async()=>{
      let prompt="";try{prompt=JSON.parse(body||"{}").prompt||"";}catch{}
      const apiUrl=process.env.AI_API_URL,apiKey=process.env.AI_API_KEY;
      if(apiUrl&&apiKey){
        try{
          const r=await fetch(apiUrl,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+apiKey},body:JSON.stringify({model:process.env.AI_MODEL||"gpt-4o-mini",messages:[{role:"user",content:prompt}]})});
          const j=await r.json();
          const reply=j?.choices?.[0]?.message?.content||localAiReply(prompt);
          res.writeHead(200,{"Content-Type":"application/json"});return res.end(JSON.stringify({reply}));
        }catch{}
      }
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify({reply:localAiReply(prompt)}));
    });
    return;
  }
  fs.readFile(idx,(e,d)=>{if(e){res.writeHead(500);return res.end("Error");}res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end(d);});
});

const wss=new WebSocketServer({server});
const sendRoom=(r,p,skipWs=null)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c!==skipWs&&c.readyState===1&&c.room===r)c.send(raw);});};
const sendToPhone=(phone,p)=>{const d=cleanNum(phone);if(!d)return;const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1&&c.phone===d)c.send(raw);});};
const roomCount=(r)=>[...wss.clients].filter(c=>c.readyState===1&&c.room===r).length;

wss.on("connection",ws=>{
  ws.room="ai";ws.phone="";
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