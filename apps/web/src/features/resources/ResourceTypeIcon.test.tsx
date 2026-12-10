// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ResourceTypeBadge } from "./ResourceTypeIcon";

afterEach(cleanup);

it("gives each resource type its own icon and falls back for unknown types", () => {
  const { container } = render(
    <>
      {["script", "stylesheet", "image", "font", "other", "media"].map((type) => (
        <ResourceTypeBadge key={type} type={type} />
      ))}
    </>,
  );
  const icons = [...container.querySelectorAll("svg[data-resource-type]")];
  expect(icons.map((icon) => icon.getAttribute("data-resource-type"))).toEqual([
    "script",
    "stylesheet",
    "image",
    "font",
    "other",
    "other",
  ]);
  expect(new Set(icons.map((icon) => icon.getAttribute("class"))).size).toBeGreaterThan(1);
  expect(container.textContent).toContain("JS");
});

it("labels an icon-only badge for assistive technology", () => {
  const { container } = render(<ResourceTypeBadge type="font" iconOnly />);
  expect(container.querySelector("[aria-label='字体']")).not.toBeNull();
});
