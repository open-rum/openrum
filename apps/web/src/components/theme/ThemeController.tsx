import { locale, tr } from "@/i18n";
import { useRef } from "react";
import { CheckIcon, ChevronDownIcon, PlusIcon, ShuffleIcon, Trash2Icon } from "lucide-react";
import { DaisyDropdown } from "@/components/daisy/DaisyDropdown";
import { DAISY_THEMES, themeLabel } from "@/components/daisy/daisyTheme";
import { ThemeSwatch } from "@/components/daisy/ThemeSwatch";
import { HoldButton } from "@/components/ui/hold-button";
import { MAX_CUSTOM_THEMES } from "./customThemes";
import { useTheme, type Theme } from "./ThemeProvider";
import { sweepTheme } from "./themeSweep";

/**
 * The theme switch at the top-right, as on daisyUI's site: the icon previews the theme in
 * effect, and the menu lists every daisyUI theme. "随机配色" always tries out a random theme
 * without saving it, whatever is selected, and a hold saves the theme being tried out (or a
 * new random one). Saved themes never change. Custom themes are kept in this browser and
 * listed first.
 */
export function ThemeController() {
  const swatch = useRef<HTMLSpanElement>(null);
  const {
    theme,
    daisyTheme,
    setTheme,
    customThemes,
    previewing,
    previewRandomTheme,
    addCustomTheme,
    removeCustomTheme,
  } = useTheme();
  const label = previewing
    ? tr("随机配色（未保存）")
    : (customThemes.find((item) => item.id === theme)?.name ?? themeLabel(theme));
  const full = customThemes.length >= MAX_CUSTOM_THEMES;
  const english = locale === "en";

  const sweep = (change: () => void) => {
    const anchor = swatch.current?.getBoundingClientRect();
    sweepTheme(change, anchor ? anchor.left + anchor.width / 2 : window.innerWidth / 2);
  };

  const choose = (value: Theme, name: string, close: () => void) => (
    <button
      type="button"
      className={`min-w-0 flex-1 pointer-coarse:min-h-11${!previewing && theme === value ? " menu-active" : ""}`}
      aria-pressed={!previewing && theme === value}
      onClick={() => {
        close();
        if (previewing || theme !== value) sweep(() => setTheme(value));
      }}
    >
      <ThemeSwatch theme={value} />
      <span className="truncate">{name}</span>
      {!previewing && theme === value ? (
        <CheckIcon className="ml-auto size-4" aria-hidden="true" />
      ) : null}
    </button>
  );

  return (
    <DaisyDropdown
      label={tr("切换主题，当前为 {0}", label)}
      title={tr("主题：{0}", label)}
      triggerClassName="btn btn-ghost btn-sm gap-1.5 px-1.5 pointer-coarse:min-h-11"
      menuClassName="console-theme-menu max-h-[min(70vh,34rem)] w-[260px] max-w-[calc(100vw-1rem)] flex-nowrap overflow-y-auto"
      trigger={
        <>
          <span ref={swatch}>
            <ThemeSwatch theme={daisyTheme} size="lg" />
          </span>
          <ChevronDownIcon className="size-4 opacity-60" aria-hidden="true" />
        </>
      }
    >
      {(close) => (
        <>
          <li data-theme-actions="">
            {/* The flow reads left to right: try a random theme, then hold to keep it. The
                hold turns primary only once there is a preview to save. */}
            <div>
              {previewing ? (
                <p
                  className="flex items-center justify-start gap-2 self-stretch px-1 text-xs"
                  role="status"
                >
                  <ThemeSwatch theme={daisyTheme} />
                  <span className="font-medium">{tr("随机配色")}</span>
                  <span className="text-base-content/70">{tr("· 未保存")}</span>
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn btn-sm whitespace-nowrap pointer-coarse:min-h-11"
                  title={tr("预览一套随机配色，不会保存")}
                  onClick={() => sweep(previewRandomTheme)}
                >
                  {english && <ShuffleIcon className="size-4" aria-hidden="true" />}
                  {tr(previewing && !english ? "换一个" : "随机")}
                </button>
                <HoldButton
                  tone="primary"
                  size="sm"
                  icon={
                    english || previewing ? null : (
                      <PlusIcon className="size-4" aria-hidden="true" />
                    )
                  }
                  doneLabel={tr("已保存")}
                  disabled={full}
                  onHold={() => {
                    if (previewing) addCustomTheme();
                    else sweep(addCustomTheme);
                  }}
                  className="whitespace-nowrap pointer-coarse:min-h-11"
                  {...(previewing
                    ? {
                        backgroundColor:
                          "color-mix(in oklab, var(--color-primary) 16%, var(--color-base-100))",
                        textColor:
                          "color-mix(in oklab, var(--color-primary) 55%, var(--color-base-content))",
                      }
                    : // Muted like the plain button beside it until there is something to save.
                      { backgroundColor: "var(--color-base-200)" })}
                >
                  {previewing ? tr("按住保存") : tr("按住添加")}
                </HoldButton>
              </div>
              {full ? (
                <p className="px-1 text-xs text-base-content/70">
                  {tr("最多保存 ")}
                  {MAX_CUSTOM_THEMES}
                  {tr(" 个自定义主题。")}
                </p>
              ) : null}
            </div>
          </li>
          {customThemes.length ? (
            <>
              <li className="menu-title">{tr("我的主题")}</li>
              {customThemes.map((item) => (
                <li key={item.id} className="flex-row flex-nowrap items-center gap-1">
                  {choose(item.id, item.name, close)}
                  <button
                    type="button"
                    className="btn btn-square btn-ghost btn-xs"
                    aria-label={tr("删除主题 {0}", item.name)}
                    title={tr("删除主题")}
                    onClick={() => {
                      if (theme === item.id) sweep(() => removeCustomTheme(item.id));
                      else removeCustomTheme(item.id);
                    }}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </>
          ) : null}
          <li className="menu-title">{tr("daisyUI 主题")}</li>
          {DAISY_THEMES.map((value) => (
            <li key={value}>{choose(value, themeLabel(value), close)}</li>
          ))}
        </>
      )}
    </DaisyDropdown>
  );
}
