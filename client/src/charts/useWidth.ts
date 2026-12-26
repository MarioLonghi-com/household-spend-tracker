import { useLayoutEffect, useRef, useState } from "react";

/** The width a chart has to draw in, followed as the window changes. */
export function useWidth(fallback: number) {
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const node = holder.current;
    if (!node) return;
    if (node.clientWidth > 0) setWidth(node.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return { holder, width };
}
