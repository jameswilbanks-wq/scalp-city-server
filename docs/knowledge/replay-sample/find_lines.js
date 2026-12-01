const load=require('./png.js');
const hue=v=>{const mx=Math.max(...v),mn=Math.min(...v),d=mx-mn;let h=0;if(d){if(mx===v[0])h=60*(((v[1]-v[2])/d)%6);else if(mx===v[1])h=60*((v[2]-v[0])/d+2);else h=60*((v[0]-v[1])/d+4)}return [(h+360)%360,mx?d/mx:0]};
const COL={orange:h=>h>20&&h<55,magenta:h=>h>300&&h<350,teal:h=>h>170&&h<208,blue:h=>h>215&&h<250,green:h=>h>70&&h<165,pink:h=>h>=250&&h<=300};
const FR={ 'sep_15.png':{xm:(1188-995)/60, xd:(712-44)/10.5}, 'yt_later.png':{xm:(1265-498)/60, xd:(843-189)/13}, 'live_01.png':{xm:(1351-27)/150, xd:(883-154)/14.5} };
const file=process.argv[2],cal=FR[file]||FR['live_01.png'],img=load(file),bg=process.argv[2]==='sep_15.png'?[19,22,31]:[18,24,34];
const sub=p=>[p[0]-bg[0],p[1]-bg[1],p[2]-bg[2]],len=v=>Math.hypot(...v);
for(const [name,c] of Object.entries(COL)){
 let pts=[];
 const R=process.argv[2]==='sep_15.png'?[40,650,600,1283]:[200,815,0,1450];for(let y=R[0];y<Math.min(R[1],img.h);y++)for(let x=R[2];x<Math.min(R[3],img.w);x++){const v=sub(img.get(x,y)),l=len(v);if(l<22||l>135||Math.min(...v)<-4)continue;const [h,sat]=hue(v);if(sat>0.18&&c(h))pts.push([x,y])}
 const found=[];const angles=[];for(let a=-75;a<=75;a+=0.1)angles.push(a*Math.PI/180);
 for(let k=0;k<12&&pts.length>100;k++){let best={n:0};
  for(const a of angles){if(Math.abs(a)<0.8*Math.PI/180)continue;const s=Math.sin(a),co=Math.cos(a),bins=new Map();for(const [x,y] of pts){const r=Math.round((y*co-x*s)/1.6);bins.set(r,(bins.get(r)||0)+1)}for(const [r,n] of bins)if(n>best.n)best={n,a,r}}
  const s=Math.sin(best.a),co=Math.cos(best.a),on=pts.filter(([x,y])=>Math.abs((y*co-x*s)/1.6-best.r)<=1);
  // require a mostly continuous run along x, so scattered noise is not a line
  const xs=[...new Set(on.map(p=>p[0]))].sort((a,b)=>a-b);let run=[xs[0]],longest=[];for(let i=1;i<xs.length;i++){if(xs[i]-xs[i-1]>25){if(run.length>longest.length)longest=run;run=[]}run.push(xs[i])}if(run.length>longest.length)longest=run;
  if(best.n<90)break;
  const span=longest[longest.length-1]-longest[0],cover=longest.length/(span*Math.abs(co)+1);
  pts=pts.filter(([x,y])=>Math.abs((y*co-x*s)/1.6-best.r)>2);
  const steep=Math.abs(best.a)>55*Math.PI/180;
  if(span>=(steep?60:150)&&longest.length>=(steep?50:110)){
   // least-squares slope on the pixels of the longest run
   const set=new Set(longest),q=on.filter(p=>set.has(p[0]));const mx=q.reduce((a,p)=>a+p[0],0)/q.length,my=q.reduce((a,p)=>a+p[1],0)/q.length;let sxx=0,syy=0,sxy=0;for(const [x,y] of q){sxx+=(x-mx)**2;syy+=(y-my)**2;sxy+=(x-mx)*(y-my)}
   const ang=0.5*Math.atan2(2*sxy,sxx-syy),m=Math.tan(ang);
   found.push({x0:longest[0],x1:longest[longest.length-1],y0:Math.round(my+m*(longest[0]-mx)),slope:+(-m*cal.xm/cal.xd).toFixed(4),px:q.length})}
 }
 console.log(name.padEnd(8),found.sort((a,b)=>a.slope-b.slope).map(f=>`${f.slope>0?'+':''}${f.slope} [x${f.x0}-${f.x1}]`).join('  '));
}
