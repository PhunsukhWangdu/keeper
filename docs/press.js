// Keeper's three print plates, rendered at the caller's resolution.
function drawPress(c, spread=1, progress=1, angle=0) {
  const ink='#1c1b19',red='#ff4723',paper='#fffef9'
  const height=138*spread, top=312-height, mid=312, bottom=312+height
  const a=.96,b=-.309+angle,d=.59,e=.515
  const origin=46, W=506,H=306
  const to=(x,y,z)=>[origin+a*x+d*y,z+b*x+e*y]
  function poly(pts,col,stroke,w=1.6){
    c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath()
    if(col){c.fillStyle=col;c.fill()}
    if(stroke){c.lineWidth=w;c.strokeStyle=stroke;c.stroke()}
  }
  function line(x,y,X,Y,col=ink,w=1.5){
    c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.strokeStyle=col;c.lineWidth=w;c.stroke()
  }
  function rect(x,y,w,h,col){c.fillStyle=col;c.fillRect(x,y,w,h)}
  function dot(x,y,r,col){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill()}
  function type(str,x,y,size,color,weight=700,family='Menlo'){
    c.fillStyle=color;c.font=weight+' '+size+'px "'+family+'",monospace';c.fillText(str,x,y)
  }
  function holes(y,col,border){
    for(let i=0;i<11;i++){
      dot(17,y+i*26,5,border);dot(17,y+i*26,3.8,col)
    }
  }
  function block(x,y,widths,colors){
    for(let i=0;i<widths.length;i++){rect(x,y,widths[i],7,colors[i%colors.length]);x+=widths[i]+9}
  }
  function plate(z,face,left,right,thick,paint){
    const corners=[[0,0],[W,0],[W,H],[0,H]].map(([x,y])=>to(x,y,z))
    const depth=corners.map(([x,y])=>[x,y+thick])
    for(let i of [2,3])poly([corners[i],corners[(i+1)%4],depth[(i+1)%4],depth[i]],i===2?right:left,ink)
    for(let t=3;t<thick-1;t+=3){
      line(corners[3][0],corners[3][1]+t,corners[2][0],corners[2][1]+t,'#161613ad',1)
      line(corners[0][0],corners[0][1]+t,corners[3][0],corners[3][1]+t,'#161613ad',.95)
    }
    poly(corners,face,ink,1.75)
    c.save();c.transform(a,b,d,e,origin,z)
    c.beginPath();c.rect(0,0,W,H);c.clip();paint();c.restore()
  }
  c.save();c.lineJoin='round';c.textBaseline='alphabetic';c.textAlign='left'
  const s=bottom+40
  c.save()
  c.translate(3,0);c.shadowColor='#29140845';c.shadowOffsetY=8;c.shadowBlur=38
  poly([[0,0],[W,0],[W,H],[0,H]].map(([x,y])=>to(x,y,s)),'#ded8ce')
  c.restore()
  c.save();c.transform(a,b,d,e,origin+7,s+5)
  for(let i=-H;i<W;i+=5)line(Math.max(0,i),Math.max(0,-i),Math.min(W,i+H),Math.min(H,W-i),'#827c73',.75)
  c.restore()
  plate(bottom,'#21211f','#393834','#4f4d47',15,()=>{
    holes(23,'#aaa69e','#000');line(34,0,34,H,'#888680')
    for(let j=0;j<3;j++)block(70,93+j*24,[63,125,55,26,80],['#53514b','#60605c'])
    type('scheduling.py',54,190,19,paper)
    type('L.01',418,190,18,paper)
    line(53,202,480,202,'#716f67')
    rect(53,221,425,51,'#3c3b36')
    type('def is_ready(job, finished):',71,254,20.5,paper)
    rect(54,221,6,51,red)
  })
  plate(mid,red,'#e13917','#e13917',9,()=>{
    holes(23,'#462d23','#220d09');line(34,0,34,H,ink,1.5)
    for(let j=0;j<10;j++)line(55,20+j*12,486,20+j*12,'#c43519',1)
    c.save();c.beginPath();c.rect(54,164,424,54);c.clip()
    for(let i=-12;i<79;i++)line(54+i*7,163,12+i*7,221,'#24201a',2)
    c.restore()
    type('is_ready',54,276,50,ink,700,'Helvetica Neue')
    for(let i=0;i<4;i++) {let x=351+i*34;poly([[x,242],[x+12,242],[x+29,260],[x+12,278],[x,278],[x+17,260]],ink)}
  })
  for(const [x,y] of [[0,0],[W,H],[0,H]]){
    const [X,Y]=to(x,y,0);c.setLineDash([4,6])
    line(X,Y+top+10,X,Y+mid,ink,1.15)
    line(X,Y+mid+12,X,Y+bottom,ink,1.15);c.setLineDash([])
  }
  plate(top,paper,'#d7d3ca','#e8e4da',10,()=>{
    holes(23,'#524c46',ink);line(34,0,34,H,'#88847c')
    type('dashboard.py',54,45,23,ink)
    type('L.05',406,44,18,ink)
    line(54,63,480,63,ink,2)
    const tones=['#34322e','#acaaa1','#74726b']
    block(56,87,[47,106,42,92],tones)
    block(56,114,[36,58,87,43,111],tones)
    block(86,141,[56,111,44,45],tones)
    rect(49,165,438,56,'#ffdbcf')
    type('− is_ready(job, finished)',64,202,24,'#9c220b')
    line(92,193,440,193,'#fa411a',3.5)
    block(87,243,[77,28,61,101],tones)
    block(87,267,[49,60,107],tones)
    for(let j=0;j<20;j++)rect(406+j*4,248,j%4?1.4:3,32,ink)
  })
  const p=to(465,193,top),q=to(455,246,bottom)
  c.save();c.beginPath();c.moveTo(...p)
  c.bezierCurveTo(p[0]+56,p[1]-21,730,p[1]-22,730,p[1]+44)
  c.lineTo(730,q[1]-83)
  c.bezierCurveTo(730,q[1]-43,702,q[1]-21,...q)
  c.strokeStyle='#1b1715';c.lineWidth=12;c.stroke()
  c.strokeStyle=red;c.lineWidth=8;c.stroke()
  c.strokeStyle='#ffae89';c.lineWidth=1.8;c.stroke()
  c.setLineDash([8,19]);c.lineDashOffset=-progress*100;c.strokeStyle='#fff7dc';c.lineWidth=3.6;c.stroke();c.restore()
  for(const [x,y] of [p,q]){
    dot(x,y,15,ink);dot(x,y,12,red);dot(x,y,5,paper)
  }
  c.restore()
}
