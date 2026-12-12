import { useRef, useState, useEffect, type ReactNode } from "react";

// The responsive dashboard hides this column on compact cards. Mount the chart
// only when the cell has width, including after a resize or drawer expansion.
export function TrendCell({ children }: { children: ReactNode }) {
  const cell = useRef<HTMLTableCellElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setVisible(entry.contentRect.width > 0));
    observer.observe(cell.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <td className="dashboard-catalog-trend" ref={cell}>
      {visible ? children : null}
    </td>
  );
}
