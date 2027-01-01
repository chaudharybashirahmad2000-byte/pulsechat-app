const http=require("http"),fs=require("fs"),path=require("path"),{WebSocketServer}=require("ws");
const PORT=process.env.PORT||3000,idx=path.join(__dirname,"public","index.html"),history={};
const cleanNum=(n)=>String(n||"").replace(/\D/g,"").slice(0,18);
const makeDmKey=(a,b)=>"dm:"+[cleanNum(a),cleanNum(b)].filter(Boolean).sort().join("__");
const cleanGroup=(g)=>"grp:"+String(g||"").toLowerCase().replace(/[^a-z0-9-_]/g,"").slice(0,28);

function localAiReply(prompt){
  const q=String(prompt||"").trim();
  const l=q.toLowerCase();
  if(!q)return"Ask me anything — study help, drafting messages, or planning your next step.";
  if(l.includes("bece")||l.includes("math")||l.includes("science"))return"Break that topic into 3 short steps: (1) write the formula or rule, (2) solve one simple example, (3) test yourself without notes.";
  if(l.includes("apk")||l.includes("render"))return"Keep your Render URL on HTTPS, test audio/video calls on two devices, and add persistent storage before wide APK sharing.";
  return"Pulse AI note: For \""+q.slice(0,140)+"\", start with the simplest working version, verify it on two devices, then refine.";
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
const roomCount=(r)=>[...wss.clients].filter(c=>c.readyState===1&&c.room===r).length;

wss.on("connection",ws=>{
  ws.room="ai";
  ws.on("message",b=>{
    let m;try{m=JSON.parse(b.toString());}catch{return;}
    if(m.type==="join"){
      ws.phone=cleanNum(m.phone);
      if(m.mode==="dm"&&ws.phone&&cleanNum(m.target))ws.room=makeDmKey(ws.phone,m.target);
      else if(m.mode==="group"&&cleanGroup(m.room))ws.room=cleanGroup(m.room);
      else ws.room="ai";
      ws.user=String(m.user||ws.phone||"Guest").trim().slice(0,24)||"Guest";
      ws.send(JSON.stringify({type:"history",room:ws.room,online:roomCount(ws.room),messages:history[ws.room]||[]}));
      sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)});
    }else if(m.type==="typing"){
      sendRoom(ws.room,{type:"typing",room:ws.room,user:String(m.user||ws.phone||"Someone").slice(0,24)},ws);
    }else if(m.type==="signal"){
      sendRoom(ws.room,{type:"signal",from:ws.phone||ws.user||"peer",data:m.data},ws);
    }else if(m.type==="message"){
      const r=ws.room,t=String(m.text||"").trim();if(!t)return;
      const entry={id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),sender:String(m.sender||ws.phone||"Guest").trim().slice(0,24)||"Guest",phone:ws.phone||"",text:t.slice(0,2000),quote:m.quote||null,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),rx:{}};
      history[r]=history[r]||[];history[r].push(entry);if(history[r].length>200)history[r].shift();
      sendRoom(r,{type:"message",room:r,entry});
    }else if(m.type==="react"){
      const r=ws.room,it=(history[r]||[]).find(x=>x.id===m.id);if(!it)return;
      it.rx[m.emoji]=(it.rx[m.emoji]||0)+1;
      sendRoom(r,{type:"reaction",room:r,id:m.id,rx:it.rx});
    }
  });
  ws.on("close",()=>sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)}));
});
server.listen(PORT,"0.0.0.0",()=>console.log("PulseChat http://localhost:"+PORT));