"use client";

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Menu } from "@base-ui/react/menu";
import { motion, useAnimationControls, useReducedMotion } from "motion/react";
import { useFloatingLayer } from "./floating-layer";
import { capsuleGeometryForScale, type CapsuleRect } from "./filter-capsule-geometry";
import { cn } from "@/lib/utils";

/**
 * iOS 风格的胶囊下拉筛选。
 *
 * 按钮只显示「图标 + 当前值 + 向下箭头」；展开的菜单卡用表面色、圆角与 44px 行高，
 * 行之间一条 hairline，选中行在左侧打勾，点选即应用并收起。悬停不改变行背景，
 * 避免筛选区出现跳色。
 */

const AnimatedPopup = motion.create(Menu.Popup);

export type FilterCapsuleOption = {
  value: string;
  label: string;
};

export type FilterCapsuleProps = {
  /** 当前值对应的图标。与侧栏分类图标同一套。 */
  icon: React.ReactNode;
  value: string;
  options: readonly FilterCapsuleOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
};

export function FilterCapsule({
  icon,
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: FilterCapsuleProps) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const scrollbox=React.useRef<HTMLDivElement>(null);
  const popup = React.useRef<HTMLDivElement>(null);
  const positioner = React.useRef<HTMLDivElement>(null);
  const actions = React.useRef<Menu.Root.Actions>(null);
  const host = useFloatingLayer();
  const reduced = useReducedMotion();
  const controls=useAnimationControls();
  const contentControls=useAnimationControls();
  const initialized=React.useRef(false);
  const [open,setOpen] = React.useState(false);
  const [visible,setVisible] = React.useState(false);
  const [geometry,setGeometry] = React.useState({x:0,y:0,width:160,height:36,offset:0});
  const [anchor,setAnchor] = React.useState<CapsuleRect | null>(null);
  const closeValue = React.useRef(value);
  const [returnValue, setReturnValue] = React.useState(value);
  const closing = React.useRef(false);
  const update = React.useCallback(()=>{
   const button=trigger.current; const surface=popup.current; const origin=positioner.current;
   if(!button || !surface || !origin) return;
   const rect=button.getBoundingClientRect();
   if(rect.bottom<0 || rect.top>window.innerHeight || rect.right<0 || rect.left>window.innerWidth){setOpen(false);return;}
   const rows=Array.from(surface.querySelectorAll<HTMLElement>('[data-capsule-row]'));
   const heights=rows.map(row=>row.offsetHeight);
   const index=Math.max(0,options.findIndex(option=>option.value===(open?value:closeValue.current)));
   const context=document.createElement("canvas").getContext("2d");
   const width=Math.max(button.offsetWidth,160,...rows.map(row=>{
    const label=row.querySelector<HTMLElement>("[data-capsule-label]");
    if(!label || !context)return 160;
    context.font=getComputedStyle(label).font;
    return context.measureText(label.textContent??"").width+56;
   }));
   const base=origin.getBoundingClientRect();
   const scaleX=origin.offsetWidth>0?base.width/origin.offsetWidth:1;
   const scaleY=origin.offsetHeight>0?base.height/origin.offsetHeight:scaleX;
   const target=capsuleGeometryForScale(rect,width,heights,index,{width:window.innerWidth,height:window.innerHeight},scaleX||1,scaleY||1);
   const localX=(x:number)=>(x-base.left)/(scaleX||1);
   const localY=(y:number)=>(y-base.top)/(scaleY||1);
   setAnchor({left:localX(rect.left),top:localY(rect.top),width:rect.width/(scaleX||1),height:rect.height/(scaleY||1)});
   if(closing.current)return;
   closeValue.current=value;
   if(!initialized.current){
    controls.set({x:localX(rect.left),y:localY(rect.top),width:rect.width/(scaleX||1),height:rect.height/(scaleY||1),borderRadius:rect.height/(scaleY||1)/2});
    contentControls.set({y:-(target.selectedCenter-rect.height/2)/(scaleY||1),opacity:1});
    initialized.current=true;
   }
   if(open && scrollbox.current && Math.abs(scrollbox.current.scrollTop-target.scrollTop/(scaleY||1))>1) scrollbox.current.scrollTop=target.scrollTop/(scaleY||1);
   const selectedOffset=(heights.slice(0,index).reduce((sum,h)=>sum+h,0)+(heights[index]??0)/2)-(scrollbox.current?.scrollTop??0);
   setGeometry({x:localX(target.left),y:localY(target.top),width:target.width/(scaleX||1),height:target.height/(scaleY||1),offset:selectedOffset-rect.height/(scaleY||1)/2});
  },[open,options,value,controls,contentControls]);
  React.useLayoutEffect(()=>{
   if(!visible)return;
   update();
   const frame=requestAnimationFrame(update);
   const observer=new ResizeObserver(update);
   if(trigger.current)observer.observe(trigger.current);
   popup.current?.querySelectorAll('[data-capsule-row]').forEach(row=>observer.observe(row));
   const handleScroll=(event:Event)=>{if(event.target instanceof Node && popup.current?.contains(event.target))return;update();};
   window.addEventListener('resize',update);window.addEventListener('scroll',handleScroll,true);
   return ()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',update);window.removeEventListener('scroll',handleScroll,true);};
  },[visible,update]);
  React.useLayoutEffect(()=>{
   if(!anchor)return;
   void contentControls.start({y:open?0:-geometry.offset,opacity:1},{duration:reduced?0:0.4,ease:[0.22,1,0.36,1]});
   void controls.start({x:open?geometry.x:anchor.left,y:open?geometry.y:anchor.top,width:open?geometry.width:anchor?.width??geometry.width,height:open?geometry.height:anchor?.height??36,borderRadius:open?12:anchor.height/2}, {duration:reduced?0:0.4,ease:[0.22,1,0.36,1]});
  },[geometry,anchor,open,controls,contentControls,reduced]);
  const current = options.find((option) => option.value === value);

  return (
    <Menu.Root open={open} actionsRef={actions} onOpenChange={next=>{
      if(next){closing.current=false;closeValue.current=value;setVisible(true);}
      else {
       closing.current=true;
       setReturnValue(closeValue.current);
       const rows=Array.from(popup.current?.querySelectorAll<HTMLElement>('[data-capsule-row]')??[]);
       const index=Math.max(0,options.findIndex(option=>option.value===closeValue.current));
       const rowCenter=rows.slice(0,index).reduce((sum,row)=>sum+row.offsetHeight,0)+(rows[index]?.offsetHeight??0)/2;
       setGeometry(current=>({...current,offset:rowCenter-(scrollbox.current?.scrollTop??0)-(anchor?.height??36)/2}));
      }
      setOpen(next);
    }}>

      <Menu.Trigger ref={trigger}
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={ariaLabel}
            className={cn(
              "h-9 gap-1.5 rounded-full border-border bg-card px-3 text-sm font-normal text-foreground",
              visible && "opacity-0",
              className,
            )}
          >
            <span aria-hidden className="shrink-0 [&_svg]:size-4">
              {icon}
            </span>
            <span className="truncate">{current?.label ?? ""}</span>
            <ChevronDownIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </Button>
        }
      />
      <Menu.Portal container={host ?? undefined} keepMounted={visible}><Menu.Positioner ref={positioner} side="bottom" align="end" sideOffset={0} className="fixed! top-0! left-0! h-px! w-px! transform-none! z-50 outline-none"><AnimatedPopup ref={popup}
        style={{position:"absolute",left:0,top:0,visibility:anchor?"visible":"hidden",overflow:"hidden"}}
        initial={false}
        animate={controls}
        transition={{duration:reduced?0:0.4,ease:[0.22,1,0.36,1]}}
        onAnimationComplete={()=>{if(!open){setVisible(false);actions.current?.unmount();setAnchor(null);initialized.current=false;}}}

        className="bg-card text-foreground shadow-md ring-1 ring-border outline-none"
      >
        <motion.div ref={scrollbox} initial={false} animate={contentControls} transition={{duration:reduced?0:0.4,ease:[0.22,1,0.36,1]}} style={{maxHeight:geometry.height,overflowY:open?"auto":"hidden"}}>
        {options.map((option) => {
          const selected = option.value === (open ? value : returnValue);

          return (
            <Menu.Item data-capsule-row
              key={option.value}
              style={{ opacity: open || selected ? 1 : 0, transition: reduced ? "none" : "opacity 160ms ease" }}
              onClick={() => { closeValue.current=option.value; onChange(option.value); }}
              className="flex min-h-11 items-center gap-2 rounded-none border-b border-border/60 px-3 text-sm last:border-b-0 focus:bg-transparent focus:text-foreground data-[highlighted]:bg-transparent"
            >
              <span className="grid size-4 shrink-0 place-items-center text-primary">
                {selected ? (open ? <CheckIcon aria-hidden className="size-4" /> : icon) : null}
              </span>
              <span data-capsule-label className="min-w-0 flex-1 truncate">{option.label}</span>
              {!open && selected ? <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
            </Menu.Item>
          );
        })}
      </motion.div></AnimatedPopup></Menu.Positioner></Menu.Portal>
    </Menu.Root>
  );
}
