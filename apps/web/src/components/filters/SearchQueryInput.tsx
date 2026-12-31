import { InputControl } from "@/components/ui/input";
import { tr, formatLocale } from "@/i18n";
import {
  CheckIcon,
  CircleHelpIcon,
  HistoryIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { FilterChoice } from "./FilterChoice";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  joinTerms,
  queryTerms,
  caretContext,
  highlight,
  operatorShapes,
  replaceSpan,
  shapeOf,
  writeShape,
  type CaretContext,
  type OperatorShape,
} from "@/lib/search/query";
import {
  parseTerm,
  readRecentTerms,
  rememberTerm,
  splitQuery,
  type SearchFieldType,
  type SearchTerm,
} from "@/lib/search/terms";

export type SearchQueryOption = {
  value: string | number;
  label: string;
  count?: number;
  countLabel?: string;
};

/** One field a page lets people search. */
export type SearchQueryField = {
  key: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  type: SearchFieldType;
  /** The field's name in the query, when it differs from `key`. */
  term?: string;
  /** Technical names and synonyms that also find the field. */
  aliases?: string[];
  /** Values to suggest without asking the server, such as log levels. */
  options?: SearchQueryOption[];
  /** Only field:value applies, as with is:unresolved; the operator choice is hidden. */
  equalsOnly?: boolean;
};

type FilterSearchField = SearchQueryField;
type FilterSearchOption = SearchQueryOption;

export type SearchQueryShortcut = {
  label: string;
  term: string;
  /** Mutually exclusive choices replace this field, leaving unrelated terms alone. */
  replaces?: (condition: SearchTerm) => boolean;
};

export type SearchQueryError = {
  message: string;
  /** Where in the query the refused condition starts, as the server reported it. */
  position?: number;
  term?: string;
};

/**
 * The shared search box. The query is plain text, such as `user.id:"c-1" AND !browser:Chrome`,
 * so it can be copied, pasted and edited like code; colours show its parts, and suggestions
 * follow the caret: field names while a name is typed, operators and values after the colon.
 * Choosing a suggestion writes into the text; nothing is hidden in tokens.
 */
export function SearchQueryInput({
  ariaLabel,
  placeholder = tr('输入查询，例如 user.id:"customer-1" AND !browser:Chrome'),
  value,
  onSubmit,
  fields,
  attributes = false,
  suggest,
  recentKey,
  shortcuts = [],
  freeTextLabel,
  error,
}: {
  ariaLabel: string;
  placeholder?: string;
  /** The query in effect (the page's `q`). */
  value: string;
  onSubmit: (query: string | undefined) => void;
  fields: FilterSearchField[];
  /** Lets attributes.<name> be written even without a field for that name. */
  attributes?: boolean;
  suggest?: (
    field: FilterSearchField,
    contains: string,
    signal: AbortSignal,
  ) => Promise<FilterSearchOption[]>;
  /** Remembers submitted queries in this browser under this name. */
  recentKey?: string;
  /** Common conditions available before typing or when reopening an applied search. */
  shortcuts?: SearchQueryShortcut[];
  /** What a word with no field searches; undefined when the page has no text search. */
  freeTextLabel?: string;
  error?: SearchQueryError;
}) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    // The page's query changed from outside (a link, back/forward, a shortcut): show it.
    setSynced(value);
    // The search a chosen value just ran comes back trimmed; keep the space typed after it.
    if (draft.trim() !== value.trim()) setDraft(value);
  }
  const [caret, setCaret] = useState(value.length);
  const [open, setOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pendingShape, setPendingShape] = useState<{ field: string; shape: OperatorShape }>();
  const [remote, setRemote] = useState<{ key: string; options: FilterSearchOption[] }>();
  const [recent, setRecent] = useState<string[]>(() =>
    recentKey ? readRecentTerms(recentKey) : [],
  );
  const [scrollLeft, setScrollLeft] = useState(0);
  // Right after a value is added to a list, every other value is offered again.
  const [listPicked, setListPicked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextCaret = useRef<number | null>(null);
  // A click places the caret itself; other ways in (Tab, /) start a new condition at the end.
  const pointerFocus = useRef(false);
  // Focus the code moves back to the box keeps the caret where it is.
  const quietFocusing = useRef(false);
  const quietFocus = () => {
    quietFocusing.current = true;
    inputRef.current?.focus();
    quietFocusing.current = false;
  };
  const baseId = useId();
  const listId = `${baseId}-list`;

  const context = caretContext(draft, caret);
  const fieldFor = (name: string) => findField(fields, name, attributes);
  const activeField = context.kind === "value" ? fieldFor(context.field) : undefined;
  const shapes = activeField?.equalsOnly
    ? []
    : activeField?.type
      ? operatorShapes(activeField.type)
      : [];
  const chosenShape =
    context.kind === "value" && pendingShape?.field === context.field
      ? pendingShape.shape
      : context.kind === "value" && !context.term && !context.inList
        ? shapes[0]
        : context.kind === "value"
          ? (shapes.find((shape) => {
              const current = context.inList
                ? { negated: context.negated, shape: "in" as const }
                : shapeOf(context.term);
              return shape.shape === current.shape && shape.negated === current.negated;
            }) ?? shapes[0])
          : undefined;

  const canSuggestRemote = Boolean(
    open &&
    context.kind === "value" &&
    suggest &&
    activeField &&
    chosenShape?.shape !== "has" &&
    (activeField.type === "text" || activeField.type === "enum"),
  );
  const remoteKey = context.kind === "value" ? `${context.field}\u0000${context.partial}` : "";
  const remoteOptions = remote && remote.key === remoteKey ? remote.options : [];
  const loadingSuggestions = canSuggestRemote && remote?.key !== remoteKey;
  const valueOptions = (() => {
    if (context.kind !== "value" || chosenShape?.shape === "has") return [];
    const known = activeField?.options ?? [];
    const merged = [
      ...known,
      ...remoteOptions.filter(
        (option) => !known.some((item) => String(item.value) === String(option.value)),
      ),
    ];
    const wanted = listPicked ? "" : context.partial.toLocaleLowerCase();
    return merged.filter((option) =>
      `${option.label} ${option.value}`.toLocaleLowerCase().includes(wanted),
    );
  })();
  // A list condition shows its values as checkboxes; a half-typed value is not ticked yet.
  const multiple = context.kind === "value" && chosenShape?.shape === "in";
  const checkedValues =
    multiple && context.kind === "value"
      ? currentValues(context).filter((item) => item && (listPicked || item !== context.partial))
      : [];
  const fieldOptions =
    context.kind === "field" ? rankFields(fields, context.prefix, attributes) : [];
  const recentRows =
    context.kind === "field" && !draft.trim() && recent.length > 0 ? recent.slice(0, 5) : [];

  type Row =
    | { kind: "recent"; query: string }
    | { kind: "field"; field: FilterSearchField }
    | { kind: "value"; option: FilterSearchOption };
  const rows: Row[] = [
    ...recentRows.map((query) => ({ kind: "recent" as const, query })),
    ...fieldOptions.map((field) => ({ kind: "field" as const, field })),
    ...valueOptions.map((option) => ({ kind: "value" as const, option })),
  ];
  const highlighted = cursor !== null && cursor < rows.length ? cursor : -1;
  const previewRow =
    rows[hovered !== null && hovered < rows.length ? hovered : highlighted] ??
    (context.kind === "field" ? rows.find((row) => row.kind === "field") : undefined);
  const previewField = previewRow?.kind === "field" ? previewRow.field : undefined;
  const showFieldDetails = context.kind === "field" && Boolean(previewField);
  const showGroupHeadings = recentRows.length > 0 && fieldOptions.length > 0;
  const rowId = (index: number) => `${baseId}-row-${index}`;

  // Puts the caret where an edit left it, after React has written the new text. Scrolling the
  // text to the caret fires the input's own scroll event, which moves the coloured copy along.
  useLayoutEffect(() => {
    if (nextCaret.current === null || !inputRef.current) return;
    const position = nextCaret.current;
    nextCaret.current = null;
    quietFocus();
    inputRef.current.setSelectionRange(position, position);
  }, [draft, caret]);

  // Keep keyboard-highlighted options inside the scrollable list viewport.
  useEffect(() => {
    if (!open || highlighted < 0) return;
    document.getElementById(`${baseId}-row-${highlighted}`)?.scrollIntoView({ block: "nearest" });
  }, [open, highlighted, baseId]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        helpOpen ||
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditable(event.target)
      )
        return;
      event.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [helpOpen]);

  // Server suggestions for the value being typed, once typing pauses and only while the
  // suggestions are showing: a page opened with a query must not ask for them.
  useEffect(() => {
    if (!canSuggestRemote || !suggest || !activeField) return;
    const controller = new AbortController();
    const key = remoteKey;
    const field = activeField;
    const partial = context.kind === "value" ? context.partial : "";
    const timer = window.setTimeout(() => {
      suggest(field, partial, controller.signal)
        .then((options) => {
          if (!controller.signal.aborted) setRemote({ key, options });
        })
        .catch(() => {
          if (!controller.signal.aborted) setRemote({ key, options: [] });
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // The field object is rebuilt each render; the key names what is being asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSuggestRemote, remoteKey, suggest]);

  const readCaret = () => {
    const input = inputRef.current;
    if (!input) return;
    setCaret(input.selectionStart ?? input.value.length);
    setScrollLeft(input.scrollLeft);
  };
  const edit = (query: string, position: number) => {
    setDraft(query);
    setCaret(position);
    setCursor(null);
    setHovered(null);
    nextCaret.current = position;
  };
  // A finished condition is followed by a space, with the caret after it, ready for the next.
  const editThenSpace = (result: { query: string; caret: number }) => {
    const spaced = /^\s/.test(result.query.slice(result.caret))
      ? result.query
      : `${result.query.slice(0, result.caret)} ${result.query.slice(result.caret)}`;
    edit(spaced, result.caret + 1);
    return spaced;
  };
  const submit = (query = draft) => {
    const cleaned = query.trim();
    setOpen(false);
    setCursor(null);
    setPendingShape(undefined);
    if (cleaned && recentKey) {
      rememberTerm(recentKey, cleaned);
      setRecent(readRecentTerms(recentKey));
    }
    onSubmit(cleaned || undefined);
  };
  const chooseField = (field: FilterSearchField, ctx: CaretContext) => {
    const name = field.term ?? field.key;
    const negated = ctx.kind === "field" && ctx.negated;
    // A namespace such as "attributes." is only the start of a name: the rest is typed next.
    const text = `${negated ? "!" : ""}${name}${name.endsWith(".") ? "" : ":"}`;
    const result = replaceSpan(draft, ctx.start, ctx.end, text);
    setPendingShape(undefined);
    edit(result.query, result.caret);
    setOpen(true);
  };
  // A declaration, so the value suggestions above can use it.
  function currentValues(ctx: Extract<CaretContext, { kind: "value" }>) {
    if (ctx.term && ctx.term.operator !== "has") return ctx.term.values;
    const token = draft.slice(ctx.start, ctx.end);
    const rest = token.slice(token.indexOf(":") + 1);
    if (!rest.startsWith("[")) return ctx.partial ? [ctx.partial] : [];
    return splitQuery(rest.slice(1).replace(/]$/, "").replace(/,/g, " ")).map((item) =>
      item.replace(/^"|"$/g, ""),
    );
  }
  const chooseValue = (option: FilterSearchOption) => {
    if (context.kind !== "value") return;
    const shape = chosenShape ?? { label: "is", negated: context.negated, shape: "eq" as const };
    const value = String(option.value);
    if (shape.shape === "in") {
      // A half-typed value is replaced by the chosen one; one just picked from the list stays.
      const typed = listPicked ? "" : context.partial;
      const existing = currentValues(context).filter((item) => item && item !== typed);
      // Choosing a ticked value unticks it.
      const values = existing.includes(value)
        ? existing.filter((item) => item !== value)
        : [...existing, value];
      const text = writeShape(context.field, shape, values);
      const result = replaceSpan(draft, context.start, context.end, text);
      // Stay inside the list so more values can be picked; Enter runs the search.
      edit(result.query, result.caret - 1);
      setListPicked(true);
      return;
    }
    const text = writeShape(context.field, shape, [value]);
    submit(editThenSpace(replaceSpan(draft, context.start, context.end, text)));
  };
  const chooseShape = (shape: OperatorShape) => {
    if (context.kind !== "value") return;
    const values = currentValues(context).filter(Boolean);
    if (shape.shape === "has" || values.length) {
      const text = writeShape(context.field, shape, values);
      const result = replaceSpan(draft, context.start, context.end, text);
      setPendingShape(undefined);
      if (shape.shape === "has") submit(editThenSpace(result));
      else edit(result.query, result.caret);
      return;
    }
    // No value yet: remember the shape and apply it to the value chosen next.
    setPendingShape({ field: context.field, shape });
    quietFocus();
  };
  const showShortcuts = shortcuts.length > 0 && (!draft.trim() || draft.trim() === value.trim());
  const terms = showShortcuts ? queryTerms(draft) : [];
  const toggleShortcut = ({ term, replaces }: SearchQueryShortcut) => {
    const active = terms.includes(term);
    const next = terms.filter((existing) => {
      if (existing === term) return false;
      const condition = parseTerm(existing);
      return active || !condition || !replaces?.(condition);
    });
    if (!active) next.push(term);
    const query = joinTerms(next);
    if (!query) {
      edit("", 0);
      submit("");
    } else submit(editThenSpace({ query, caret: query.length }));
  };
  const activate = (row: Row) => {
    if (row.kind === "recent") {
      submit(editThenSpace({ query: row.query, caret: row.query.length }));
    } else if (row.kind === "field") chooseField(row.field, context);
    else chooseValue(row.option);
  };

  const errorRange =
    error?.position !== undefined
      ? { start: error.position, end: error.position + Math.max(1, error.term?.length ?? 1) }
      : undefined;
  const parts = highlight(draft);

  return (
    <div className="search-query">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div className="search-query__box" data-invalid={error ? "" : undefined}>
            <SearchIcon aria-hidden="true" className="search-query__icon" />
            <div className="search-query__surface">
              <div
                aria-hidden="true"
                className="search-query__highlight"
                style={{ transform: `translateX(${-scrollLeft}px)` }}
              >
                {parts.map((part) => {
                  const invalid =
                    errorRange &&
                    part.start < errorRange.end &&
                    part.start + part.text.length > errorRange.start;
                  return (
                    <span
                      key={part.start}
                      data-kind={part.kind}
                      data-invalid={invalid || undefined}
                    >
                      {part.text}
                    </span>
                  );
                })}
              </div>
              <InputControl
                ref={inputRef}
                className="search-query__input"
                // Phone keyboards show a 搜索 key, which runs the search like Enter.
                enterKeyHint="search"
                role="combobox"
                aria-label={ariaLabel}
                aria-expanded={open}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-invalid={error ? true : undefined}
                aria-activedescendant={open && highlighted >= 0 ? rowId(highlighted) : undefined}
                spellCheck={false}
                autoComplete="off"
                placeholder={placeholder}
                value={draft}
                onPointerDown={(event) => {
                  pointerFocus.current = document.activeElement !== event.currentTarget;
                }}
                onFocus={() => {
                  if (quietFocusing.current) return;
                  setOpen(true);
                  const byPointer = pointerFocus.current;
                  pointerFocus.current = false;
                  if (draft.trim() && !/\s$/.test(draft)) {
                    if (byPointer) setDraft(`${draft} `);
                    else edit(`${draft} `, draft.length + 1);
                  } else if (!byPointer) edit(draft, draft.length);
                  if (byPointer) readCaret();
                }}
                onClick={() => {
                  setOpen(true);
                  readCaret();
                }}
                onScroll={readCaret}
                onSelect={readCaret}
                onKeyUp={readCaret}
                onChange={(event) => {
                  setListPicked(false);
                  setDraft(event.target.value);
                  setCaret(event.target.selectionStart ?? event.target.value.length);
                  setCursor(null);
                  setOpen(true);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    if (!rows.length) return;
                    event.preventDefault();
                    setOpen(true);
                    setHovered(null);
                    const step = event.key === "ArrowDown" ? 1 : -1;
                    setCursor(
                      highlighted < 0
                        ? step === 1
                          ? 0
                          : rows.length - 1
                        : (highlighted + step + rows.length) % rows.length,
                    );
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    if (open && highlighted >= 0) activate(rows[highlighted]!);
                    else submit();
                  } else if (
                    event.key === "Tab" &&
                    open &&
                    context.kind === "field" &&
                    fieldOptions.length &&
                    context.prefix
                  ) {
                    event.preventDefault();
                    chooseField(
                      highlighted >= 0 && rows[highlighted]?.kind === "field"
                        ? (rows[highlighted] as { field: FilterSearchField }).field
                        : fieldOptions[0]!,
                      context,
                    );
                  } else if (event.key === "Escape") {
                    // Only closes the suggestions: what was typed is the person's work.
                    setOpen(false);
                  }
                }}
              />
            </div>
            {draft ? (
              <button
                type="button"
                className="search-query__clear"
                aria-label={tr("清空查询")}
                onClick={() => {
                  edit("", 0);
                  submit("");
                }}
              >
                <XIcon aria-hidden="true" />
              </button>
            ) : null}
            {/* There is no 查询 button: Enter, a chosen value or a has-condition runs the
                search. An edit that has not run yet says so. */}
            {draft.trim() !== value.trim() ? (
              <span className="search-query__pending">
                {tr("按 ")}
                <kbd className="kbd kbd-sm">Enter</kbd>
                {tr(" 搜索")}
              </span>
            ) : null}
            <button
              type="button"
              className="search-query__help"
              aria-label={tr("查看搜索语法")}
              title={tr("搜索语法")}
              onClick={() => {
                setOpen(false);
                setHelpOpen(true);
              }}
            >
              <CircleHelpIcon aria-hidden="true" />
            </button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={6}
          className="search-query__popover"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            const box = inputRef.current?.closest(".search-query__box");
            if (event.target instanceof Node && box?.contains(event.target)) event.preventDefault();
          }}
        >
          {showShortcuts ? (
            <div
              role="group"
              aria-label={tr("快捷筛选")}
              className="flex flex-wrap gap-1.5 border-b border-base-300 px-3 py-2"
            >
              {shortcuts.map((shortcut) => (
                <FilterChoice
                  key={shortcut.term}
                  aria-pressed={terms.includes(shortcut.term)}
                  title={shortcut.term}
                  className="bg-base-200"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => toggleShortcut(shortcut)}
                >
                  {terms.includes(shortcut.term) && <CheckIcon className="size-3.5" aria-hidden />}
                  {shortcut.label}
                </FilterChoice>
              ))}
            </div>
          ) : null}
          {context.kind === "value" ? (
            <div className="flex items-center gap-2 border-b border-base-300 px-3 py-2">
              <p className="min-w-0 flex-1 truncate text-sm font-medium">
                {activeField?.label ?? context.field}{" "}
                <code className="search-query__code">{context.field}</code>
              </p>
              {shapes.length && chosenShape ? (
                <Select
                  value={shapeKey(chosenShape)}
                  onValueChange={(key) => {
                    const shape = shapes.find((item) => shapeKey(item) === key);
                    if (shape) chooseShape(shape);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={tr("{0}的条件", activeField?.label)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent
                    align="end"
                    onCloseAutoFocus={(event) => {
                      // Back to the query, with the caret where the chosen operator left it.
                      event.preventDefault();
                      quietFocus();
                    }}
                  >
                    <SelectGroup>
                      {shapes.map((shape) => (
                        <SelectItem key={shapeKey(shape)} value={shapeKey(shape)}>
                          {shape.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : null}
            </div>
          ) : null}
          <div
            className={cn(
              "relative",
              showFieldDetails && "md:grid md:grid-cols-[minmax(0,1fr)_240px]",
            )}
          >
            <div
              role="listbox"
              id={listId}
              aria-label={
                context.kind === "value"
                  ? tr("{0}的建议值", activeField?.label ?? context.field)
                  : tr("可添加的条件")
              }
              className="max-h-[min(20rem,45dvh)] overflow-y-auto p-1.5"
              onMouseLeave={() => setHovered(null)}
            >
              {rows.map((row, index) => {
                const heading =
                  showGroupHeadings && index === 0
                    ? tr("最近搜索")
                    : showGroupHeadings && index === recentRows.length
                      ? tr("可筛选字段")
                      : null;
                return (
                  <div
                    key={
                      row.kind === "recent"
                        ? `recent:${row.query}`
                        : row.kind === "field"
                          ? `field:${row.field.key}`
                          : `value:${row.option.value}`
                    }
                  >
                    {heading ? (
                      <div className="search-query__group-label" aria-hidden="true">
                        {heading}
                      </div>
                    ) : null}
                    <button
                      id={rowId(index)}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={index === highlighted}
                      aria-checked={
                        multiple && row.kind === "value"
                          ? checkedValues.includes(String(row.option.value))
                          : undefined
                      }
                      data-highlighted={index === highlighted || undefined}
                      className="search-query__option"
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setHovered(index)}
                      onClick={() => activate(row)}
                    >
                      {row.kind === "recent" ? (
                        <>
                          <HistoryIcon aria-hidden="true" />
                          <code className="search-query__code min-w-0 flex-1 truncate">
                            {row.query}
                          </code>
                          <span className="search-query__option-meta">{tr("最近搜索")}</span>
                        </>
                      ) : row.kind === "field" ? (
                        <>
                          <code className="search-query__code">
                            {row.field.term ?? row.field.key}
                          </code>
                          <span className="min-w-0 flex-1 truncate text-base-content/70">
                            {row.field.label}
                          </span>
                          <span className="search-query__option-meta">
                            {fieldTypeLabel[row.field.type]}
                          </span>
                        </>
                      ) : (
                        <>
                          {multiple ? (
                            <span
                              className="search-query__check"
                              data-checked={
                                checkedValues.includes(String(row.option.value)) || undefined
                              }
                              aria-hidden="true"
                            >
                              <CheckIcon />
                            </span>
                          ) : null}
                          <span className="min-w-0 flex-1 truncate">{row.option.label}</span>
                          {row.option.count !== undefined ? (
                            <span className="search-query__option-meta">
                              {row.option.count.toLocaleString(formatLocale)}{" "}
                              {row.option.countLabel ?? tr("条")}
                            </span>
                          ) : null}
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
              {!rows.length ? (
                <p className="flex items-center justify-center gap-2 px-1 py-6 text-center text-sm text-base-content/70">
                  {loadingSuggestions ? (
                    <>
                      <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                      {tr("正在加载建议值…")}
                    </>
                  ) : context.kind === "value" ? (
                    chosenShape?.shape === "has" ? (
                      tr("按 Enter 搜索。")
                    ) : (
                      tr("没有建议值，可直接输入后按 Enter 搜索。")
                    )
                  ) : freeTextLabel ? (
                    tr("按 Enter 在「{0}」中搜索。", freeTextLabel)
                  ) : (
                    tr("没有匹配的字段。")
                  )}
                </p>
              ) : null}
            </div>
            {showFieldDetails && previewField ? (
              <FieldDetails
                field={previewField}
                className="hidden border-l border-base-300 bg-base-200/35 md:flex"
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-base-300 bg-base-200/35 px-3 py-1.5 text-xs text-base-content/70">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="kbd kbd-xs">/</kbd>
              <span>{tr("聚焦搜索")}</span>
            </span>
            <span className="ml-auto text-right">
              {context.kind === "field"
                ? tr("↑↓ 选择 · Tab 补全 · Enter 搜索")
                : multiple
                  ? tr("点击多选或取消 · Enter 执行搜索 · Esc 收起")
                  : chosenShape?.shape === "has"
                    ? tr("Enter 执行搜索 · Esc 收起")
                    : tr("↑↓ 选择 · Enter 应用并搜索 · Esc 收起")}
            </span>
          </div>
        </PopoverContent>
      </Popover>
      <SearchSyntaxDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        hasComparison={fields.some((field) => field.type === "number" || field.type === "duration")}
        attributes={attributes}
        freeTextLabel={freeTextLabel}
      />
      {error ? (
        <p className="search-query__error text-sm text-error" role="alert">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}

const shapeKey = (shape: OperatorShape) => `${shape.shape}:${shape.negated}`;

const fieldTypeLabel: Record<SearchFieldType, string> = {
  text: tr("文本"),
  enum: tr("枚举"),
  uuid: "ID",
  number: tr("数字"),
  duration: tr("时长"),
};

function SearchSyntaxDialog({
  open,
  onOpenChange,
  hasComparison,
  attributes,
  freeTextLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasComparison: boolean;
  attributes: boolean;
  freeTextLabel?: string;
}) {
  const rows: Array<{ syntax: string; example: string; description: string }> = [
    {
      syntax: tr("字段:值"),
      example: 'user.id:"customer 1"',
      description: tr("精确匹配指定字段；值包含空格时请用双引号包裹。"),
    },
    {
      syntax: tr("!字段:值"),
      example: "!browser:Chrome",
      description: tr("排除匹配该值的记录。"),
    },
    {
      syntax: tr("字段:[值1,值2]"),
      example: "browser:[Chrome,Safari]",
      description: tr("匹配任意一个候选值；前面加 ! 表示排除列表中的所有值。"),
    },
    {
      syntax: tr("字段:*值*"),
      example: "route:/api/*",
      description: tr("文本通配符匹配，支持包含（*值*）、前缀（值*）和后缀（*值）。"),
    },
    {
      syntax: tr("has:字段 / !has:字段"),
      example: "has:trace_id",
      description: tr("筛选指定字段存在或不存在值的记录。"),
    },
  ];
  if (hasComparison) {
    rows.push({
      syntax: tr("字段:>值"),
      example: "duration:>2s",
      description: tr("数值与时长比较，支持 >、>=、<、<=。"),
    });
  }
  if (attributes) {
    rows.push({
      syntax: tr("attributes.键:值"),
      example: "attributes.plan:pro",
      description: tr("按自定义上报属性进行筛选。"),
    });
  }
  if (freeTextLabel) {
    rows.push({
      syntax: tr("关键词"),
      example: "timeout",
      description: tr("不指定字段名时，将在「{0}」中进行文本匹配。", freeTextLabel),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] gap-4 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{tr("搜索语法")}</DialogTitle>
          <DialogDescription>
            {tr("多个条件使用空格或 ")}
            <code className="search-query__code">AND</code>
            {tr(" 连接（单次最多 12 个条件），输入字段名后也可直接从下拉建议中选择。")}
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-box border border-base-300">
          <ul className="divide-y divide-base-300">
            {rows.map((item) => (
              <li
                key={item.syntax}
                className="grid gap-1 px-3.5 py-2.5 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-start sm:gap-3"
              >
                <div className="flex flex-col gap-0.5">
                  <code className="search-query__code text-xs font-medium text-base-content">
                    {item.syntax}
                  </code>
                  <code className="search-query__code text-xs text-base-content/70">
                    {tr("例如 ")}
                    {item.example}
                  </code>
                </div>
                <p className="text-xs leading-5 text-base-content/85">{item.description}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-box border border-base-300 bg-base-200/40 px-3.5 py-2.5 text-xs text-base-content/70">
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd kbd-xs">/</kbd>
            {tr(" 聚焦搜索")}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd kbd-xs">↑</kbd>
            <kbd className="kbd kbd-xs">↓</kbd>
            {tr(" 切换建议")}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd kbd-xs">Tab</kbd>
            {tr(" 补全字段")}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd kbd-xs">Enter</kbd>
            {tr(" 执行搜索")}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd kbd-xs">Esc</kbd>
            {tr(" 收起面板")}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FieldDetails({ field, className }: { field: FilterSearchField; className?: string }) {
  const examples = field.options?.slice(0, 4).map((option) => option.label) ?? [];
  return (
    <div className={cn("flex flex-col gap-2 p-3 text-sm", className)} aria-hidden="true">
      <div>
        <p className="font-medium">{field.label}</p>
        <code className="search-query__code text-xs text-base-content/70">
          {field.term ?? field.key} · {fieldTypeLabel[field.type]}
        </code>
      </div>
      <p className="text-base-content/70">{field.hint}</p>
      {examples.length ? (
        <p className="text-xs text-base-content/70">
          {tr("例如")} {examples.join(tr("、"))}
        </p>
      ) : null}
      {field.equalsOnly ? (
        <p className="text-xs text-base-content/70">{tr("只能写成 字段:值。")}</p>
      ) : null}
    </div>
  );
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

function findField(fields: FilterSearchField[], name: string, attributes: boolean) {
  const found = fields.find(
    (field) =>
      (field.term ?? field.key) === name || field.key === name || field.aliases?.includes(name),
  );
  if (found) return found;
  if (attributes && name.startsWith("attributes.") && name.length > "attributes.".length)
    return {
      key: name,
      term: name,
      label: tr("属性 {0}", name.slice("attributes.".length)),
      hint: tr("事件上报的自定义属性"),
      icon: SearchIcon,
      type: "text" as const,
    };
  return undefined;
}

function rankFields(fields: FilterSearchField[], prefix: string, attributes: boolean) {
  const query = prefix.toLocaleLowerCase();
  const ranked = fields
    .map((field, index) => ({ field, index, score: score(field, query) }))
    .filter((item) => Number.isFinite(item.score))
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((item) => item.field);
  if (
    attributes &&
    query.startsWith("attributes.") &&
    query.length > "attributes.".length &&
    !ranked.length
  ) {
    const custom = findField([], prefix, true);
    if (custom) return [custom];
  }
  return ranked;
}

function score(field: FilterSearchField, query: string) {
  if (!query) return 0;
  const terms = [
    field.term ?? field.key,
    field.key,
    field.label,
    field.hint,
    ...(field.aliases ?? []),
  ].map((term) => term.toLocaleLowerCase());
  if (terms.some((term) => term === query)) return 0;
  if (terms.some((term) => term.startsWith(query))) return 1;
  if (terms.some((term) => term.split(/[\s._/-]+/).some((part) => part.startsWith(query))))
    return 2;
  if (terms.some((term) => term.includes(query))) return 3;
  return Number.POSITIVE_INFINITY;
}
