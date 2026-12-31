import { useId } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  MoonIcon,
  ShuffleIcon,
  SunIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { locale, tr } from "@/i18n";
import { THEME_PAIRS, themePair } from "@/components/daisy/daisyTheme";
import { ThemeSwatch } from "@/components/daisy/ThemeSwatch";
import { HoldButton } from "@/components/ui/hold-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MAX_CUSTOM_THEMES } from "./customThemes";
import { useTheme, type Theme } from "./ThemeProvider";
import { sweepTheme } from "./themeSweep";

export function ThemeController() {
  const {
    theme,
    daisyTheme,
    resolvedTheme,
    setMode,
    setTheme,
    customThemes,
    previewing,
    previewRandomTheme,
    addCustomTheme,
    removeCustomTheme,
    cancelPreview,
  } = useTheme();
  const group = useId();
  const name = customThemes.find((item) => item.id === theme)?.name ?? themePair(theme).name;
  const label = previewing
    ? tr("随机配色（未保存）")
    : name + " " + (resolvedTheme === "dark" ? tr("深色") : tr("浅色"));
  const full = customThemes.length >= MAX_CUSTOM_THEMES;

  function choice(value: Theme, title: string) {
    const selected = daisyTheme === value;
    return (
      <label
        key={value}
        className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-field px-2 hover:bg-base-200 has-checked:bg-base-200 has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-primary pointer-coarse:min-h-11"
      >
        <input
          className="sr-only"
          type="radio"
          name={group}
          value={value}
          checked={selected}
          onChange={() => setTheme(value)}
        />
        <ThemeSwatch theme={value} size="lg" />
        <span className="truncate">{title}</span>
        {selected && <CheckIcon aria-hidden="true" className="ml-auto size-4 shrink-0" />}
      </label>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="btn btn-ghost btn-sm gap-1.5 px-1.5 pointer-coarse:min-h-11"
          aria-label={tr("切换主题，当前为 {0}", label)}
          title={tr("主题：{0}", label)}
        >
          <ThemeSwatch theme={daisyTheme} size="lg" />
          <ChevronDownIcon className="size-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        aria-label={tr("主题")}
        className="max-h-(--radix-popover-content-available-height) w-[260px] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-3"
      >
        <ToggleGroup
          type="single"
          variant="segmented"
          value={resolvedTheme}
          aria-label={tr("明暗模式")}
          className="w-full shrink-0"
          onValueChange={(mode) => {
            if ((mode === "light" || mode === "dark") && mode !== resolvedTheme)
              sweepTheme(() => setMode(mode));
          }}
        >
          <ToggleGroupItem value="light" className="flex-1">
            <SunIcon aria-hidden="true" />
            {tr("浅色")}
          </ToggleGroupItem>
          <ToggleGroupItem value="dark" className="flex-1">
            <MoonIcon aria-hidden="true" />
            {tr("深色")}
          </ToggleGroupItem>
        </ToggleGroup>
        <fieldset className="grid shrink-0 grid-cols-1 gap-1">
          <legend className="sr-only">{tr("配色")}</legend>
          {THEME_PAIRS.map((pair) => choice(pair[resolvedTheme], pair.name))}
        </fieldset>
        <div className="grid shrink-0 gap-2 border-t border-base-300 pt-2.5">
          <div className="grid grid-cols-2 items-center gap-2">
            <button
              type="button"
              className="btn btn-sm pointer-coarse:min-h-11"
              title={tr("预览一套随机配色，不会保存")}
              onClick={previewRandomTheme}
            >
              <ShuffleIcon className="size-4" aria-hidden="true" />
              {tr(previewing && locale !== "en" ? "换一个" : "随机")}
            </button>
            <HoldButton
              tone="primary"
              size="sm"
              disabled={full}
              doneLabel={tr("已保存")}
              onHold={() => {
                addCustomTheme();
              }}
              className="h-8 w-full whitespace-nowrap text-sm pointer-coarse:min-h-11"
              backgroundColor={
                previewing
                  ? "color-mix(in oklab, var(--color-primary) 16%, var(--color-base-100))"
                  : "var(--color-base-200)"
              }
            >
              {previewing ? tr("按住保存") : tr("按住添加")}
            </HoldButton>
          </div>
          {previewing && (
            <div className="flex items-center gap-2 text-xs">
              <ThemeSwatch theme={daisyTheme} />
              <span role="status">{tr("随机配色（未保存）")}</span>
              <button
                type="button"
                className="btn btn-square btn-ghost btn-xs ml-auto"
                onClick={cancelPreview}
                title={tr("取消预览")}
                aria-label={tr("取消预览")}
              >
                <Undo2Icon className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}
          {full && (
            <p className="text-xs text-base-content/70">
              {tr("最多保存 ")}
              {MAX_CUSTOM_THEMES}
              {tr(" 个自定义主题。")}
            </p>
          )}
        </div>
        {customThemes.length > 0 && (
          <fieldset className="grid shrink-0 gap-1">
            <legend className="px-2 text-xs font-medium text-base-content/70">
              {tr("我的主题")}
            </legend>
            {customThemes.map((item) => (
              <div key={item.id} className="flex items-center gap-1">
                {choice(item.id, item.name)}
                <button
                  type="button"
                  className="btn btn-square btn-ghost btn-sm"
                  aria-label={tr("删除主题 {0}", item.name)}
                  title={tr("删除主题")}
                  onClick={() => removeCustomTheme(item.id)}
                >
                  <Trash2Icon className="size-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </fieldset>
        )}
      </PopoverContent>
    </Popover>
  );
}
