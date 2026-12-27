export type RGB = {r:number;g:number;b:number};
export type LCH = {l:number;c:number;h:number};
const linear=(n:number)=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;};
const encoded=(n:number)=>255*(n<=.0031308?12.92*n:1.055*Math.max(0,n)**(1/2.4)-.055);
export function rgbToOklch(rgb:RGB):LCH {
 const r=linear(rgb.r),g=linear(rgb.g),b=linear(rgb.b);
 const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
 const a=1.9779984951*l-2.428592205*m+.4505937099*s,bb=.0259040371*l+.7827717662*m-.808675766*s;
 return {l:.2104542553*l+.793617785*m-.0040720468*s,c:Math.hypot(a,bb),h:(Math.atan2(bb,a)*180/Math.PI+360)%360};
}
function raw({l,c,h}:LCH):RGB {
 const a=c*Math.cos(h*Math.PI/180),b=c*Math.sin(h*Math.PI/180);
 const ll=(l+.3963377774*a+.2158037573*b)**3,m=(l-.1055613458*a-.0638541728*b)**3,s=(l-.0894841775*a-1.291485548*b)**3;
 return {r:encoded(4.0767416621*ll-3.3077115913*m+.2309699292*s),g:encoded(-1.2684380046*ll+2.6097574011*m-.3413193965*s),b:encoded(-.0041960863*ll-.7034186147*m+1.707614701*s)};
}
const inGamut=(rgb:RGB)=>Object.values(rgb).every(n=>n>=-.0001&&n<=255.0001);
export function oklchToRgb(value:LCH) {
 const l=Math.max(0,Math.min(1,value.l));let chroma=Math.max(0,value.c);let rgb=raw({...value,l,c:chroma});const mapped=!inGamut(rgb);
 if(mapped){let low=0,high=chroma;for(let i=0;i<28;i++){const mid=(low+high)/2;if(inGamut(raw({...value,l,c:mid})))low=mid;else high=mid;}chroma=low;rgb=raw({...value,l,c:chroma});}
 return {rgb,chroma,mapped};
}
export const vertices=[{x:210,y:112},{x:87,y:112-41*Math.sqrt(3)},{x:87,y:112+41*Math.sqrt(3)}] as const;
export function rotatePoint(p:{x:number;y:number},degrees:number) {
 const angle=degrees*Math.PI/180,x=p.x-128,y=p.y-112;
 return {x:128+x*Math.cos(angle)-y*Math.sin(angle),y:112+x*Math.sin(angle)+y*Math.cos(angle)};
}
export function trianglePoint({s,v}:{s:number;v:number}){const weights=[v*s,v*(1-s),1-v];return {x:vertices.reduce((n,p,i)=>n+p.x*weights[i],0),y:vertices.reduce((n,p,i)=>n+p.y*weights[i],0)};}
export function triangleValue(p:{x:number;y:number}){
 const [a,b,c]=vertices;const denominator=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
 let x=((b.y-c.y)*(p.x-c.x)+(c.x-b.x)*(p.y-c.y))/denominator,y=((c.y-a.y)*(p.x-c.x)+(a.x-c.x)*(p.y-c.y))/denominator,z=1-x-y;
 if(Math.min(x,y,z)<0){let nearest=p,dist=Infinity;for(let i=0;i<3;i++){const a=vertices[i],b=vertices[(i+1)%3],dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));const q={x:a.x+t*dx,y:a.y+t*dy},d=(q.x-p.x)**2+(q.y-p.y)**2;if(d<dist){nearest=q;dist=d;}}x=((b.y-c.y)*(nearest.x-c.x)+(c.x-b.x)*(nearest.y-c.y))/denominator;y=((c.y-a.y)*(nearest.x-c.x)+(a.x-c.x)*(nearest.y-c.y))/denominator;z=1-x-y;}
 const v=Math.max(0,Math.min(1,x+y));return {v,s:v?Math.max(0,Math.min(1,x/v)):0};
}

export function wheelPoint(client:{x:number;y:number},rect:{left:number;top:number;width:number;height:number}) {
 return {x:(client.x-rect.left)*256/rect.width,y:(client.y-rect.top)*224/rect.height};
}

export function isPointInWheelRing(p: { x: number; y: number }): boolean {
 const dist = Math.hypot(p.x - 128, p.y - 112);
 return dist >= 88 && dist <= 114;
}

export function isPointInTriangle(pUnrot: { x: number; y: number }): boolean {
 const [a, b, c] = vertices;
 const denominator = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
 const x = ((b.y - c.y) * (pUnrot.x - c.x) + (c.x - b.x) * (pUnrot.y - c.y)) / denominator;
 const y = ((c.y - a.y) * (pUnrot.x - c.x) + (a.x - c.x) * (pUnrot.y - c.y)) / denominator;
 const z = 1 - x - y;
 return x >= -0.02 && y >= -0.02 && z >= -0.02;
}
