import { tr } from "@/i18n/sessions";
import {
  Columns3Icon,
  CopyIcon,
  FilterIcon,
  ListFilterIcon,
  MoreHorizontalIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { writeClipboardText } from "@/lib/clipboard";

export type LogFieldCallbacks = {
  onFilter: (key: string, value: string, exclude?: boolean) => void;
  onColumn: (key: string) => void;
  columns: string[];
};

export function LogFieldActions({
  field,
  value,
  label = field,
  filterable = true,
  onFilter,
  onColumn,
  columns,
}: LogFieldCallbacks & {
  field: string;
  value: string;
  label?: string;
  filterable?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={tr("{0} 操作", label)}
          title={tr("{0} 操作", label)}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="z-[60] w-44"
        onClick={(event) => event.stopPropagation()}
      >
        <DropdownMenuItem disabled={!filterable || !value} onSelect={() => onFilter(field, value)}>
          <FilterIcon />
          {tr("按此值筛选")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!filterable || !value}
          onSelect={() => onFilter(field, value, true)}
        >
          <ListFilterIcon />
          {tr("排除此值")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!filterable || columns.includes(field)}
          onSelect={() => onColumn(field)}
        >
          <Columns3Icon />
          {columns.includes(field) ? tr("已添加为列") : tr("添加为列")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            try {
              await writeClipboardText(value);
              toast.success(tr("已复制"));
            } catch {
              toast.error(tr("复制失败，请检查剪贴板权限。"));
            }
          }}
        >
          <CopyIcon />
          {tr("复制值")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
