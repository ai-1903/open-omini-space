// 纯数值探针；无需联网或数据库，不写夹具，断言失败返回非零。
import assert from 'node:assert/strict';
import { rgbToOklch, oklchToRgb, trianglePoint, triangleValue, wheelPoint, vertices, rotatePoint } from '../src/components/ui/color-picker-math';
const red=rgbToOklch({r:255,g:0,b:0});
assert.ok(Math.abs(red.l-.627955)<.00001);
assert.ok(Math.abs(red.c-.257683)<.00001);
for(const rgb of [{r:255,g:0,b:0},{r:0,g:0,b:0},{r:255,g:255,b:255},{r:36,g:123,b:207}]){
 const result=oklchToRgb(rgbToOklch(rgb));
 for(const k of ['r','g','b'] as const) assert.ok(Math.abs(result.rgb[k]-rgb[k])<.01);
}
for(let r=0;r<=255;r+=51)for(let g=0;g<=255;g+=51)for(let b=0;b<=255;b+=51){const rgb={r,g,b},result=oklchToRgb(rgbToOklch(rgb));for(const key of ['r','g','b'] as const)assert.ok(Math.abs(result.rgb[key]-rgb[key])<.01);}
const mapped=oklchToRgb({l:.6,c:.8,h:30}); assert.equal(mapped.mapped,true); assert.ok(mapped.chroma<.8);
for(const sv of [{s:1,v:1},{s:0,v:1},{s:0,v:0},{s:.37,v:.63}]) {const p=trianglePoint(sv); const restored=triangleValue(p);assert.ok(Math.abs(restored.v-sv.v)<1e-9);if(sv.v)assert.ok(Math.abs(restored.s-sv.s)<1e-9);}
assert.ok(triangleValue({x:1000,y:-1000}).v<=1);
console.log('color wheel: reference / roundtrip / gamut / geometry passed');

assert.deepEqual(wheelPoint({x:148,y:122},{left:20,top:10,width:256,height:224}),{x:128,y:112});
assert.deepEqual(wheelPoint({x:168,y:142},{left:40,top:30,width:256,height:224}),{x:128,y:112});
assert.deepEqual(wheelPoint({x:128,y:112},{left:0,top:0,width:128,height:112}),{x:256,y:224});
const center={x:128,y:112};
const centroid=vertices.reduce((p,v)=>({x:p.x+v.x/3,y:p.y+v.y/3}),{x:0,y:0});
assert.ok(Math.hypot(centroid.x-center.x,centroid.y-center.y)<1e-9,'triangle centered');
const sides=vertices.map((v,i)=>Math.hypot(v.x-vertices[(i+1)%3].x,v.y-vertices[(i+1)%3].y));
assert.ok(Math.max(...sides)-Math.min(...sides)<1e-9,'equilateral triangle');
for(const angle of [0,30,90,180,270,359]){
 const vertex=rotatePoint(vertices[0],angle);
 assert.ok(Math.abs(Math.atan2(vertex.y-112,vertex.x-128)*180/Math.PI-((angle>180)?angle-360:angle))<1e-8);
 const sv={s:.43,v:.72},point=rotatePoint(trianglePoint(sv),angle),restored=triangleValue(rotatePoint(point,-angle));
 assert.ok(Math.abs(restored.s-sv.s)<1e-9&&Math.abs(restored.v-sv.v)<1e-9);
}
