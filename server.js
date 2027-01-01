const http=require("http"),fs=require("fs"),path=require("path"),{WebSocketServer}=require("ws");
const PORT=process.env.PORT||3000,idx=path.join(__dirname,"public","index.html"),history={};
const server=http.createServer((req,res)=>{
  if(req.url==="/health"){res.writeHead(200);return res.end("ok");}
  fs.readFile(idx,(e,d)=>{if(e){res.writeHead(500);return res.end("Error");}res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end(d);});
});
const wss=new WebSocketServer({server});
const sendRoom=(r,p)=>{const raw=JSON.stringify(p);wss.clients.forEach(c=>{if(c.readyState===1&&c.room===r)c.send(raw);});};
const roomCount=(r)=>[...wss.clients].filter(c=>c.readyState===1&&c.room===r).length;
wss.on("connection",ws=>{
  ws.room="global";
  ws.on("message",b=>{
    let m;try{m=JSON.parse(b.toString());}catch{return;}
    if(m.type==="join"){
      ws.room=String(m.room||"global").toLowerCase().replace(/[^a-z0-9-_]/g,"").slice(0,32)||"global";
      ws.user=String(m.user||"Guest").trim().slice(0,24)||"Guest";
      ws.send(JSON.stringify({type:"history",room:ws.room,online:roomCount(ws.room),messages:history[ws.room]||[]}));
      sendRoom(ws.room,{type:"presence",room:ws.room,online:roomCount(ws.room)});
    }else if(m.type==="typing"){
      sendRoom(ws.room,{type:"typing",room:ws.room,user:String(m.user||"Someone").slice(0,24)});
    }else if(m.type==="message"){
      const r=ws.room,t=String(m.text||"").trim();if(!t)return;
      const entry={id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),sender:String(m.sender||"Guest").trim().slice(0,24)||"Guest",text:t.slice(0,2000),quote:m.quote||null,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),rx:{}};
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