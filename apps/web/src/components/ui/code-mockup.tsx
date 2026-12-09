/** Code block in daisyUI `mockup-code`: numbered lines, or a shell transcript with `$` prompts. */
export function CodeMockup({ code, mode }: { code: string; mode: "lines" | "shell" }) {
  const lines = code.split("\n");
  return (
    <div className="mockup-code w-full border border-base-300 text-xs leading-relaxed">
      {lines.map((line, index) => {
        if (mode === "lines") {
          return (
            <pre key={index} data-prefix={String(index + 1)}>
              <code>{line || " "}</code>
            </pre>
          );
        }
        const trimmed = line.trim();
        const continued = index > 0 && lines[index - 1].trimEnd().endsWith("\\");
        const isComment = trimmed.startsWith("#");
        const prefix = !trimmed || isComment ? undefined : continued ? ">" : "$";
        return (
          <pre
            key={index}
            data-prefix={prefix}
            className={isComment ? "text-neutral-content/60" : undefined}
          >
            <code>{line || " "}</code>
          </pre>
        );
      })}
    </div>
  );
}
