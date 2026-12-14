import { useState } from "react";
import { Check, GripVertical, Pencil, Plus, Table2, X } from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from "@/components/ui/drawer";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { aggregations, basics, common, isMetric, type Column } from "./eventReport";
import { zh, label } from "./reportLabels";

const title = (f: Column) => f.alias?.trim() || label(f.id);
type Selection = {
  attributes: string[];
  numbers: string[];
  fields: Column[];
  toggle: (id: string) => void;
};

function FieldChoices({
  attributes,
  numbers,
  fields,
  toggle,
  section,
}: Selection & { section?: "groups" | "metrics" }) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const selected = new Set(fields.map((f) => f.id));
  const match = (id: string) => !q || (id + " " + label(id)).toLowerCase().includes(q);
  const properties = attributes.filter((id) => !common.includes(id) && match(id));
  const shared = attributes.filter((id) => common.includes(id) && match(id));
  const metrics = basics.filter(match);
  const numeric = numbers
    .map((key) => ({ key, ids: aggregations.map((a) => a + "." + key).filter(match) }))
    .filter((g) => g.ids.length);
  const groupsVisible = section !== "metrics" && (properties.length || shared.length);
  const metricsVisible = section !== "groups" && (metrics.length || numeric.length);
  const options = (ids: string[]) => (
    <div className="grid grid-cols-1 @min-[21rem]:grid-cols-2 gap-x-2">
      {ids.map((id) => (
        <label
          key={id}
          className="flex min-w-0 items-center gap-2 py-2 px-1 rounded-field text-sm cursor-pointer hover:bg-base-200/60"
        >
          <Checkbox checked={selected.has(id)} onCheckedChange={() => toggle(id)} />
          <span className="truncate" title={label(id)}>
            {label(id)}
          </span>
        </label>
      ))}
    </div>
  );
  const placeholder = zh ? "搜索字段" : "Search fields";
  return (
    <div className="@container min-w-0">
      <Input
        className="input-sm w-full"
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className={section ? "max-h-[45dvh] overflow-y-auto overscroll-contain" : ""}>
        {!metricsVisible && !groupsVisible && (
          <p className="text-sm text-base-content/70 py-4">
            {zh ? "没有匹配的字段" : "No matching fields"}
          </p>
        )}
        {!!groupsVisible && (
          <section className="mt-4">
            {!section && (
              <h3 className="font-semibold text-sm mb-1">{zh ? "按什么分组？" : "Group by"}</h3>
            )}
            {options(properties)}
            {!!shared.length && (
              <details key={String(!!q)} open={!!q || !properties.length}>
                <summary className="cursor-pointer py-2 text-sm text-base-content/70">
                  {zh ? "通用属性" : "Common properties"} · {shared.length}
                </summary>
                {options(shared)}
              </details>
            )}
          </section>
        )}
        {!!metricsVisible && (
          <section className="mt-4">
            {!section && (
              <h3 className="font-semibold text-sm mb-1">{zh ? "统计什么？" : "Measure"}</h3>
            )}
            {options(metrics)}
            {numeric.map(({ key, ids }) => (
              <details key={key + ":" + !!q} open={!!q}>
                <summary className="cursor-pointer py-2 text-sm text-base-content/70 break-all">
                  {key}
                </summary>
                {options(ids)}
              </details>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}

function FieldRow({
  field,
  remove,
  rename,
}: {
  field: Column;
  remove: () => void;
  rename: (alias: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: field.id });
  const name = label(field.id);
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={
        "flex items-center gap-1 bg-base-100 py-1.5 px-2 " +
        (isDragging ? "relative z-10 bg-base-200!" : "")
      }
    >
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        data-vaul-no-drag=""
        className="btn btn-sm btn-square btn-ghost touch-none cursor-grab text-base-content/70"
        aria-label={(zh ? "排序 " : "Reorder ") + name}
        title={zh ? "拖动排序，或按空格后用方向键移动" : "Drag or press Space and use arrow keys"}
      >
        <GripVertical size={16} />
      </button>
      {editing ? (
        <Input
          autoFocus
          className="input-sm min-w-0 flex-1"
          aria-label={(zh ? "显示名称 " : "Column label ") + name}
          placeholder={name}
          value={field.alias ?? ""}
          maxLength={32}
          onChange={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) setEditing(false);
          }}
        />
      ) : (
        <span className="flex-1 min-w-0 truncate" title={name}>
          {title(field)}
          {field.alias?.trim() && <small className="ml-2 text-base-content/70">{name}</small>}
        </span>
      )}
      <button
        className="btn btn-sm btn-square btn-ghost"
        onClick={() => setEditing(!editing)}
        aria-label={(editing ? (zh ? "完成 " : "Done ") : zh ? "改名 " : "Rename ") + name}
      >
        {editing ? <Check size={15} /> : <Pencil size={14} />}
      </button>
      <button
        className="btn btn-sm btn-square btn-ghost"
        onClick={remove}
        aria-label={(zh ? "移除 " : "Remove ") + name}
      >
        <X size={15} />
      </button>
    </div>
  );
}

function FieldList({
  fields,
  update,
  toggle,
}: {
  fields: Column[];
  update: (next: Column[]) => void;
  toggle: (id: string) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = fields.map((f) => f.id);
  if (!fields.length) return null;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id)
          update(arrayMove(fields, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="rounded-box border border-base-300 divide-y divide-base-200 overflow-clip">
          {fields.map((field) => (
            <FieldRow
              key={field.id}
              field={field}
              remove={() => toggle(field.id)}
              rename={(alias) =>
                update(fields.map((f) => (f.id === field.id ? { ...f, alias } : f)))
              }
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

export function ReportFields({
  onDraft,
  inline = false,
  fields,
  attributes,
  numbers,
  close,
  apply,
  rank,
}: {
  onDraft?: (fields: Column[]) => void;
  inline?: boolean;
  fields: Column[];
  attributes: string[];
  numbers: string[];
  close: () => void;
  rank?: string;
  apply: (fields: Column[], rank: string) => void;
}) {
  const [pending, updateDraft] = useState(fields);
  const draft = onDraft ? fields : pending;
  const setDraft = onDraft ?? updateDraft;
  const [adding, setAdding] = useState<"groups" | "metrics">();
  const [primary, setPrimary] = useState(rank);
  const groups = draft.filter((f) => !isMetric(f.id));
  const metrics = draft.filter((f) => isMetric(f.id));
  const breakdown = groups.find((f) => f.id === primary)?.id ?? groups[0]?.id ?? "";
  function toggle(id: string) {
    if (draft.some((f) => f.id === id)) {
      if (id === primary) setPrimary(undefined);
      setDraft(draft.filter((f) => f.id !== id));
    } else setDraft(isMetric(id) ? [...draft, { id }] : [...groups, { id }, ...metrics]);
  }
  const selection = { attributes, numbers, fields: draft, toggle };
  const tooMany =
    groups.length > 10 ||
    new Set(metrics.filter((f) => f.id.includes(".")).map((f) => f.id.slice(f.id.indexOf(".") + 1)))
      .size > 8;
  const warning = tooMany
    ? zh
      ? "最多 10 个分组、8 个数值字段"
      : "Up to 10 groups and 8 measurements"
    : !groups.length
      ? zh
        ? "请选择分组属性"
        : "Choose a grouping field"
      : !metrics.some((f) => f.id !== "share")
        ? zh
          ? "请选择占比以外的指标"
          : "Select a metric other than share"
        : "";
  const actions = (
    <>
      {warning && (
        <span role="status" className="mr-auto text-xs text-base-content/70">
          {warning}
        </span>
      )}
      {!inline && (
        <button className="btn" onClick={close}>
          {zh ? "取消" : "Cancel"}
        </button>
      )}
      <button
        className="btn btn-primary shrink-0"
        disabled={!!warning}
        onClick={() => apply(draft, breakdown)}
      >
        {inline ? (zh ? "开始分析" : "Start analysis") : zh ? "应用更改" : "Apply changes"}
      </button>
    </>
  );
  if (inline) {
    const by = groups.map(title).join(zh ? "、" : ", ");
    const what = metrics.map(title).join(zh ? "、" : ", ");
    return (
      <section className="card card-border bg-base-100 overflow-hidden min-w-0 md:grow">
        <div className="grid md:grid-cols-[minmax(18rem,38%)_minmax(0,1fr)] md:grow md:h-0 md:min-h-[400px] md:grid-rows-[minmax(0,1fr)]">
          <div className="min-w-0 overflow-y-auto max-md:max-h-[60dvh] border-base-200 max-md:border-b md:border-r p-5">
            <h2 className="font-semibold mb-3">{zh ? "选择分析字段" : "Choose fields"}</h2>
            <FieldChoices {...selection} />
          </div>
          <div className="min-w-0 p-5 flex flex-col overflow-y-auto">
            <h2 className="flex items-center gap-2 font-semibold">
              <Table2 size={17} />
              {zh ? "分析预览" : "Analysis preview"}
            </h2>
            <p
              aria-live="polite"
              className="text-sm mt-2 text-base-content/70 break-all line-clamp-3"
            >
              {by && what
                ? zh
                  ? `按 ${by} 统计${what}`
                  : `${what} by ${by}`
                : zh
                  ? "选择分组和指标后，可预览表格结构。"
                  : "Choose groups and metrics to preview the table layout."}
            </p>
            <div className="mt-5 overflow-x-auto rounded-box border border-base-300">
              <table
                className="table whitespace-nowrap"
                aria-label={zh ? "表格结构" : "Table layout"}
              >
                <thead className="bg-base-200/60">
                  <tr>
                    {!by && <th>{zh ? "分组" : "Group"}</th>}
                    {draft.map((f) => (
                      <th key={f.id} className={isMetric(f.id) ? "text-right" : ""}>
                        {title(f)}
                      </th>
                    ))}
                    {!what && <th className="text-right">{zh ? "指标" : "Metric"}</th>}
                  </tr>
                </thead>
                <tbody aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <tr key={i} className="text-base-content/70 max-md:nth-[n+4]:hidden">
                      {!by && <td>—</td>}
                      {draft.map((f) => (
                        <td key={f.id} className={isMetric(f.id) ? "text-right" : ""}>
                          —
                        </td>
                      ))}
                      {!what && <td className="text-right">—</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <footer className="flex justify-end gap-3 items-center px-5 py-4 border-t border-base-200">
          {actions}
        </footer>
      </section>
    );
  }
  return (
    <Drawer
      direction="right"
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DrawerContent className="w-full! max-w-[480px]!">
        <DrawerHeader className="border-b border-base-200 px-5 py-4">
          <DrawerTitle>{zh ? "编辑字段" : "Edit fields"}</DrawerTitle>
          <DrawerDescription>
            {zh
              ? "拖动调整列顺序，点击铅笔修改显示名称。"
              : "Drag to reorder columns. Use the pencil to rename them."}
          </DrawerDescription>
          <button
            className="btn btn-sm btn-ghost btn-circle absolute right-4 top-4"
            aria-label={zh ? "关闭" : "Close"}
            onClick={close}
          >
            <X size={16} />
          </button>
        </DrawerHeader>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-6">
          {(["groups", "metrics"] as const).map((section) => {
            const group = section === "groups";
            const list = group ? groups : metrics;
            const text = group ? (zh ? "分组" : "Groups") : zh ? "指标" : "Metrics";
            const open = adding === section;
            return (
              <section key={section}>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold">
                    {text} · {list.length}
                  </h3>
                  <button
                    aria-expanded={open}
                    aria-label={(open ? (zh ? "完成" : "Done ") : zh ? "添加" : "Add ") + text}
                    className="btn btn-sm btn-ghost"
                    onClick={() => setAdding(open ? undefined : section)}
                  >
                    {open ? <Check size={15} /> : <Plus size={15} />}
                    {open ? (zh ? "完成" : "Done") : zh ? "添加" : "Add"}
                  </button>
                </div>
                {open && (
                  <div className="mb-3">
                    <FieldChoices {...selection} section={section} />
                  </div>
                )}
                <FieldList
                  fields={list}
                  toggle={toggle}
                  update={(next) => setDraft(group ? [...next, ...metrics] : [...groups, ...next])}
                />
              </section>
            );
          })}
          {!!groups.length && (
            <label className="block font-medium">
              {zh ? "图表分组" : "Chart breakdown"}
              <NativeSelect
                className="mt-2 w-full font-normal"
                value={breakdown}
                onChange={(e) => setPrimary(e.target.value)}
              >
                {groups.map((f) => (
                  <option key={f.id} value={f.id}>
                    {title(f)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
        </div>
        <DrawerFooter className="shrink-0 border-t border-base-200 flex-row items-center justify-end flex-wrap">
          {actions}
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
