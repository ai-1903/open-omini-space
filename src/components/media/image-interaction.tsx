"use client";

import * as React from "react";

const ImageLinkContext = React.createContext(false);

/** 链接内的图片保留链接语义，不嵌套灯箱按钮。 */
export function LinkedImageBoundary({ children }: { children: React.ReactNode }) {
  return <ImageLinkContext.Provider value={true}>{children}</ImageLinkContext.Provider>;
}

export function useImageInLink() {
  return React.useContext(ImageLinkContext);
}
