export type CapsuleRect = { left: number; top: number; width: number; height: number };
export function capsuleGeometry(anchor: CapsuleRect, width: number, heights: number[], selected: number, viewport: { width: number; height: number }) {
 const margin = 8;
 const height = Math.min(heights.reduce((sum,h)=>sum+h,0),Math.max(0,viewport.height-margin*2));
 const targetWidth = Math.min(Math.max(anchor.width,width),Math.max(0,viewport.width-margin*2));
 const index = Math.max(0,Math.min(selected,heights.length-1));
 const center = heights.slice(0,index).reduce((sum,h)=>sum+h,0)+(heights[index]??0)/2;
 const scrollTop=Math.max(0,Math.min(center-height/2,heights.reduce((sum,h)=>sum+h,0)-height));
 const selectedCenter=center-scrollTop;
 const top = Math.max(margin,Math.min(anchor.top+anchor.height/2-selectedCenter,viewport.height-margin-height));
 const left = Math.max(margin,Math.min(anchor.left+anchor.width-targetWidth,viewport.width-margin-targetWidth));
 return {left,top,width:targetWidth,height,selectedCenter,scrollTop};
}

/** 锚点与视口为屏幕像素；标签尺寸与行高先从宿主坐标转换。 */
export function capsuleGeometryForScale(anchor: CapsuleRect, width: number, heights: number[], selected: number, viewport: { width: number; height: number }, scaleX: number, scaleY: number) {
 return capsuleGeometry(anchor,width*scaleX,heights.map(height=>height*scaleY),selected,viewport);
}
