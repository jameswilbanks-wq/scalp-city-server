// minimal PNG reader: 8-bit RGB/RGBA, not interlaced
const fs=require('fs'),zlib=require('zlib');
module.exports=function(file){const b=fs.readFileSync(file);let o=8,w,h,ct,idat=[];
 while(o<b.length){const n=b.readUInt32BE(o),t=b.toString('latin1',o+4,o+8),d=b.subarray(o+8,o+8+n);if(t==='IHDR'){w=d.readUInt32BE(0);h=d.readUInt32BE(4);if(d[8]!==8||d[12])throw new Error('unsupported');ct=d[9]}if(t==='IDAT')idat.push(d);o+=12+n}
 const ch=ct===6?4:3,raw=zlib.inflateSync(Buffer.concat(idat)),st=w*ch,px=Buffer.alloc(st*h);
 for(let y=0;y<h;y++){const f=raw[y*(st+1)],s=y*(st+1)+1;for(let x=0;x<st;x++){const a=x>=ch?px[y*st+x-ch]:0,u=y?px[(y-1)*st+x]:0,c=y&&x>=ch?px[(y-1)*st+x-ch]:0;let v=raw[s+x];if(f===1)v+=a;else if(f===2)v+=u;else if(f===3)v+=(a+u)>>1;else if(f===4){const p=a+u-c,pa=Math.abs(p-a),pb=Math.abs(p-u),pc=Math.abs(p-c);v+=pa<=pb&&pa<=pc?a:pb<=pc?u:c}px[y*st+x]=v&255}}
 return {w,h,get:(x,y)=>{const i=y*st+x*ch;return [px[i],px[i+1],px[i+2]]}};};
