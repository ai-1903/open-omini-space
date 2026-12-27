import assert from 'node:assert/strict';
import { capsuleGeometry, capsuleGeometryForScale } from '../src/components/ui/filter-capsule-geometry';
const anchor={left:200,top:300,width:120,height:36};
for(const selected of [0,2,4]){
 const target=capsuleGeometry(anchor,180,[44,44,44,44,44],selected,{width:1000,height:900});
 assert.equal(target.top+target.selectedCenter,318);
 assert.equal(target.left+target.width,320);
}
const clipped=capsuleGeometry({left:0,top:0,width:120,height:36},900,[44,44,44,44,44],4,{width:375,height:150});
assert.equal(clipped.top,8);assert.equal(clipped.height,134);assert.equal(clipped.width,359);
console.log('FilterCapsule geometry: selected row anchors and viewport bounds passed');
const long=capsuleGeometry({left:60,top:150,width:100,height:36},180,Array(100).fill(44),99,{width:375,height:400});
assert.ok(long.scrollTop>0);
assert.ok(long.selectedCenter>=22 && long.selectedCenter<=long.height-22);
assert.ok(long.top+long.selectedCenter>=8 && long.top+long.selectedCenter<=392);

for (const selected of [0,2,4]) {
 const target=capsuleGeometry(anchor,180,[44,44,44,44,44],selected,{width:1000,height:900});
 const offset=target.selectedCenter-anchor.height/2;
 for(const t of [0,.25,.5,1]) {
  const openTop=anchor.top+(target.top-anchor.top)*t;
  const contentY=-offset*(1-t);
  assert.equal(openTop+contentY+target.selectedCenter,anchor.top+anchor.height/2);
  const closingTop=target.top+(anchor.top-target.top)*t;
  assert.equal(closingTop-offset*t+target.selectedCenter,anchor.top+anchor.height/2);
 }
}
// 跨行关闭必须以新行相对当前表面的偏移为基准，不能重排展开表面。
for (const picked of [0,2,4]) {
 const frame={top:186,height:220,scrollTop:0};
 const rowCenter=picked*44+22;
 const offset=rowCenter-frame.scrollTop-anchor.height/2;
 for(const t of [0,.25,.5,1]) {
  const surfaceTop=frame.top+(anchor.top-frame.top)*t;
  const rowY=rowCenter-offset*t;
  const expected=(frame.top+rowCenter)*(1-t)+(anchor.top+anchor.height/2)*t;
  assert.equal(surfaceTop+rowY,expected);
 }
}
for(const scale of [.5,.95,1.5]) {
 for(const selected of [0,2,4]) {
  const scaledAnchor={left:200,top:300,width:120*scale,height:36*scale};
  const result=capsuleGeometryForScale(scaledAnchor,180,[44,44,44,44,44],selected,{width:1600,height:1600},scale,scale);
  assert.equal(result.width/scale,180);
  assert.ok(Math.abs(result.height/scale-220)<1e-9);
  const localRowCenter=selected*44+22-result.scrollTop/scale;
  assert.ok(Math.abs(result.top+localRowCenter*scale-(scaledAnchor.top+18*scale))<1e-9);
  const closeOffset=localRowCenter-18;
  assert.ok(Math.abs((localRowCenter-closeOffset)*scale-scaledAnchor.height/2)<1e-9);
 }
}
