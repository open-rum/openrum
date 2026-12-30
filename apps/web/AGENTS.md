# Prototype Instructions

Local development data generation uses a fixed bottom-right, icon-only test data generator quick entry and a shadcn Dialog, not a status bar or settings navigation item. Keep its accessible label and hover title. Default to the current Project, Environment and analysis range; automatically use the Project's default public DSN. The storefront preset covers every event type in one run (returning visitors, optional business user IDs and signed-in share, sources, daily rhythm, funnel drop-off, an incident); the SDK carries a user ID only, so never offer a user name field. Report Ingest acceptance separately from queryable sample verification. Keep both UI and API development-only. See `docs/dev-data.md` for the code map and troubleshooting.

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

## Active product direction

- Use one local Vite service on 4173 for Console and the isolated `/playground/` route.
  Do not start another preview server for routine UI checks. Keep production builds separate.

- The Console and Playground navigation mark rests on entry and reload. Use the shared
  400 ms page and project transition and idle/wake behaviors in `docs/design.md`. Keep the 30px artwork
  and the switcher's transparent hover and visible keyboard focus. In a project, show its
  name above the monochrome platform icon and label. Open the switcher on projects, with
  the current organization and role at the top. Open the organization list, organization
  creation and member invitations in the same popover's second view.

- Selected samples and timeline rows use a soft tint and a uniform 1px outline,
  with corner radii capped at 12px. Avoid heavy left accents on rounded selections.

- All Console Line/Area trends use `lib/charts/smoothCurve.ts`: smooth monotone-X
  interpolation with round caps/joins in page charts, mini charts, previews and
  enlarged details. Preserve measured values and null gaps; never average away
  real peaks for visual smoothing. Dashboard dots mark only isolated samples.

- Before implementing any Console time-series requirement, read `docs/agents/time-series.md`.
  Line, Area, time-based Bar, Stat, previews and details share an approximately
  30-point target, independent of width. Use `lib/charts/timeSeries.ts` and the
  shared backend policy; do not import helpers from another feature or add a
  page-specific interval table. Respect source resolution, preserve null gaps,
  disclose the returned interval and keep 2–6 readable axis labels. Resizing
  changes presentation only. The standard lists adopted and legacy consumers;
  do not claim unmodified historical pages are already migrated.

- Sessions keeps its high-density list full width, and a row opens the Session's
  detail page directly (user decision, 2026-12-10: the right-side preview drawer
  repeated the row and added a step, so it was removed). The row's identity cell
  is a real link (Cmd/Ctrl/middle-click open a new tab) with a hover copy-ID
  button; old `?preview=<id>` links redirect to the detail page. Full investigation lives
  at `/projects/:projectId/sessions/:sessionId`: lock the page to the Session's
  own time range, page the unified timeline by cursor, select events through
  the URL, and keep the type-specific inspector sticky on desktop. A browser
  Session ends after 30 minutes idle or 24 hours continuous activity; it is not
  a user's lifecycle. Do not expose a replay control until real privacy-filtered
  replay data and a player exist.
- The shared search language (user request, 2026-10-23) is `internal/search` on the server and
  `lib/search/terms.ts` / `lib/search/query.ts` in the Console: `!` negates, `field:[a,b]` is
  one of, a `*` at the start or end of a value is contains/starts/ends, `has:field` is present,
  `> >= < <=` compare number and duration fields, and `AND` between conditions is optional
  punctuation. Never add OR or parentheses. Each page declares its fields in its Schema (Go)
  and its `*FilterComposer` (Console); keep the two lists the same and only offer what the
  page's query answers (the API list has no status or duration). Values are suggested by
  `GET /projects/:id/search/values`; recent searches live in localStorage only. The Events page
  narrows by the shared route, country, device, browser and release plus `attributes.<name>`
  (user request, 2026-10-25: those dimensions belong on every page). One property, country,
  device or browser condition split by itself reads the rollup; anything else, route included,
  reads raw events within `CheckBehaviorBudget`. There is no SQL mode; it needs a read-only
  ClickHouse account, row policies and resource limits first. See
  `apps/site/.../product/search.md`.
- Sessions, Events, API, Logs, and Issues use the shared text search box
  (`SearchQueryInput`): `/` focuses it, the query is shown as text, and
  each page supplies only the fields its API supports. Do not duplicate these
  filters in a side rail or render a second search box. Logs keeps its full-width
  chart and list; express optional country/device/route/browser/release constraints
  through visible query terms, never hidden legacy sidebar URL parameters.
  In the Browser SDK, calling `logger.*` and configuring `captureConsole` are
  independent explicit opt-ins; never require `enableLogs`. Keep that option as
  a deprecated, ignored compatibility field until a future breaking release.
  Support explicit `user.id` query terms and show captured user/anonymous visitor
  IDs in log details, with same-user and same-visitor actions. Never infer a
  current user from a Session or fabricate profile fields not captured by the SDK.
  Logs trends are compact and expanded by default (user decision, 2026-11-13),
  with optional collapse. Keep log rows visible in the first desktop viewport.
  Relative-time updates must not close an open log or reset its reading position.
  Log detail selection is URL-backed; complete related-log actions replace the
  search explicitly and offer a return to the original search, while attribute
  filters append to it. Put structured attributes before collapsible context.
  Keep one global time picker; chart clicks update that range, without a second
  range control (user correction, 2026-11-13). Log rows support inline expansion,
  message search highlighting and user-selected attribute columns remembered per
  Project in this browser. Attribute actions include filtering, exclusion and
  adding a column. Related logs open chronologically around the selected log,
  mark that original log and allow paging in both directions (user-approved
  Logs iteration, 2026-11-13).
  Issues keeps its high-frequency status as a Select immediately left of the
  shared search and its sort as a Select after it. Its fields start with Issue-specific title,
  error type and Fingerprint, followed by user.id, release, browser, device, country and Route. Issue-title
  search is server-side across the selected range, never scoped to the loaded page.
  Shared search field discovery matches technical keys and common aliases, so
  short input such as `u` can suggest a supported `user.id` field; never suggest
  a field that the current page query API cannot execute.
- The shared search box (`components/filters/SearchQueryInput.tsx`, user request, 2026-10-23)
  shows the whole query as editable monospace text, never as tokens, so it can be copied,
  pasted and changed in place: `user.id:"c-1" AND !browser:Chrome`. A coloured copy sits
  under a transparent input (field, operator, value, keyword colours; a refused condition is
  underlined from the server's `error.search.position`). Suggestions follow the caret: field
  names while a name is typed, then, after the colon, one header line with the field and an operator
  Select (is, is not, is one of, contains, has value…, by field type; operators are shown in
  English like the query syntax, user request 2026-10-28; not a
  wall of pill buttons) above the values. Under is one of / is not one of the values are
  checkboxes: chosen ones stay listed and ticked, choosing a ticked one unticks it, and Enter
  runs the search (user request, 2026-10-28). Choosing writes text and puts `AND` before a new
  condition; a finished condition (a value or has-condition) is followed by a space with the
  caret after it, and focusing by keyboard or `/` adds that space after the existing query
  and puts the caret at the end (user request, 2026-10-28; a click keeps its own caret, and
  the URL's `q` stays trimmed); a value or has-condition runs the search, a list stays open until Enter. Field
  suggestions follow Sentry's compact list (user request, 2026-10-28): one 36px row per field
  with the query name in monospace, the Chinese label beside it and the type (文本/枚举/ID/
  数字/时长) on the right. With nothing typed the panel is wide with a description column for
  the highlighted or hovered field; typing a name narrows it to the matches and the description
  floats to its right. No category tabs until a page has many custom attributes. The
  input is a `combobox` with a `listbox` of `option`s. The page's URL holds only `q` (plus
  its own settings such as sort or status); old one-field parameters (release=, browser=,
  signal=, minimumEvents=, level=, methods=, …) are read once as conditions via
  `lib/search/legacy.ts` and not written again. Sort, the Events event and the Issues status
  are separate Selects, not search fields. There is no 查询 button (user request, 2026-10-25):
  Enter (`enterKeyHint="search"` on phones), a chosen value or a has-condition runs the search,
  and an edit that has not run shows 按 Enter 搜索 in place of the `/` hint. The Events split is
  chosen on its distribution card and measurements in the event drawer; neither sits beside the
  search because neither filters. The Issue detail page keeps its
  one-field 只看 tags; only the list folds them into `q`.
- Dashboard rankings omit row sparklines and their query parameter in cards and editor previews.
  Details reuse the same rows, with no sparklines. Keep changes and stat card trends.
- Distribution cards use their saved composition, donut, ranking or table view in both
  the grid and editor preview. Expanded distributions show all returned rows as a table.
- The default dashboard overview uses a compact browser share bar, shaded country PV ranking
  and peak-highlighted error columns. Keep personal chart choices and expanded views intact.
- The Events overview pairs a clickable stacked type bar and count/share rows with a
  single shaded ranking for all distribution dimensions, including custom properties.
- The Events detail drawer (user request, 2026-10-25) mirrors the API detail: a wide right
  drawer with line Tabs 概览 / 样本. 概览 holds 次数/用户/会话/人均次数, the trend, then 属性 (each
  property's top values from the rollup, `properties[].topValues`, sent only when one event is
  selected, drawn with the distribution's row anatomy) and the distribution and measurements.
  Clicking a value narrows the whole drawer through its own `attributes.<name>:<value>` terms
  shown as removable chips. The drawer only looks: it has no 只看这个事件 button (removed at the
  user's request) and never changes the page, whose event selector filters the page. 样本 is a
  list beside the picked sample's
  facts, properties and session timeline, read only once the tab opens. The server reads one
  day of raw events at most: a longer range reads the day before the event last occurred
  (`window` in the response), so a quiet last day never empties the list.
  Event navigation follows the sorted rows without remounting the drawer. Keep the
  event list compact with type icons, right-aligned figures and a share bar. Show
  properties and distribution side by side when space allows. Share links restore
  the time window, event, active tab and drawer-specific property filters.
- The Issues page opens with one compact overview strip (a short column chart with an
  事件/会话/用户 switch beside a ranked 错误分布 with a 类型/页面/国家 switch) so the list
  starts on the first screen; do not bring back tall stacked charts. Each row leads with
  the title (「新」 when first seen inside the range) and a quiet `类型 · 函数 · 文件` line
  from the backend `culprit`; the status label shows only when it is not unresolved. A
  per-row sparkline uses the backend `trend` (`RowDetails`, shared ~30-bucket policy).
  Triage lives on the list itself: 「新问题」/「未分配」/「分配给我」 quick-filter toggles
  (URL `new=1`, `assignee=none|me`), a status filter that includes 「已回归」, and row
  checkboxes (hidden for Viewers) whose selection bar replaces the list heading and applies
  one status or assignee change through `POST /issues/batch`; selection never survives a
  filter, sort or page change. 「已回归」 is derived by the server (resolved, then failed
  again after `resolvedAt`); the UI can show and filter it but never writes it.
  Never show the Fingerprint hash in rows. Events, users and last seen sort from the
  column headers; there is no 首次发生 column. Times are relative with the absolute time
  on hover. `firstSeenAt` is the earliest sighting up to 30 days before the range (the
  new-issues horizon), narrowed only by Environment.
- The Issue detail page follows Sentry's Issue Details (user request and reference
  screenshot, 2026-10-02). Header: error type plus culprit (innermost application
  frame, short path), message, status/新问题/last seen. A workflow row holds
  标记解决/忽略 (or 重新打开), assignee and a 更多 menu (copy link, copy Fingerprint).
  The main column shows removable 只看 tag tokens, then one compact trends strip:
  event/user totals that switch the series, a short column chart on the shared
  time buckets, and a tag preview (user request, 2026-10-28): the first three tags
  with data (浏览器、版本、设备…), each a key, top value and share over a stacked bar of
  its top values that opens every value on click, then a quiet button opening all tags
  in a Sheet. Do not go back to one tag's value list beside a large 全部标签 tile. Below it, one 本问题的事件 card:
  a header with newer/older arrows, then 最新, 最早 and 全部事件 as quiet link text
  (user request, 2026-10-28; the end already shown is muted and disabled, never a filled
  pill), paging by the server's `nextCursor`/`newerCursor`; an event row with the
  12-character event ID (click to copy), relative time and 跳转到 links; a client
  row of icon chips (visitor, browser, system, device, country, release, page);
  then sections separated by dividers, each folding from a right-hand chevron:
  堆栈追踪, 行为时间线 (without web vitals; the Session page keeps them), 相关请求,
  标签与上下文 (folded). Frames read
  「file 中的 function 位于 line:col」 with the chevron on the right, expand inline to
  numbered source with the error line marked, open the innermost restored
  application frame, sort 最近调用在前/最早调用在前, keep 原始文本, and offer
  应用代码/完整堆栈 only when the stack mixes application and dependency frames.
  The right sidebar shows first/last seen, sessions, assignee and the Fingerprint.
  Never add activity, comments, similar issues or replay without real data behind
  them. Issue filter edits keep the shared `timePreset`.
- Category Bar breakdowns use the `CategoryRanking` list: labels/metadata icons,
  exact values and shares are always visible above thin horizontal bars; no
  numeric axes or hover-only values. Rank by value and scale bars to the largest
  returned group. Compact cards show Top 10, enlarged details retain all returned
  groups, and shares use the full returned group sum, not Top 10 or a deduplicated
  overall total. Disclose overlap/query limits and support keyboard scrolling.
  Keep time-series Bar rendering unchanged.

- Breakdown modules also support `donut`: a left ring and right ranked list of
  labels, exact values and shares, stacked on narrow cards. Presets cover country,
  device, browser and source, using the existing event queries and persisted
  breakdown contract. Keep up to six slices; beyond six show the top five plus
  Other (chart 10). Shares and the center total describe returned groups only;
  disclose query limits and overlapping user/session counts. Preserve all groups
  in enlarged details and support keyboard focus as well as pointer highlighting.

- Dashboard modules currently have no map view: a saved `map` view reads as ranked
  bars in the Console and is rejected by the backend on save, and country data uses
  Bar, Table or donut like every other dimension.
- 用户行为分析 › 总览 (`/projects/:id/analytics`, user request 2026-11-09) is a
  business overview for product and operations, led by a card with a world map of
  country outlines (user request, 2026-11-09: shapes, not dots). The card follows the
  theme (no forced dark surface in light themes); the map sits on an inset `base-200`
  panel, countries without data fill `base-300` and the rest shade `primary` on a
  square-root scale. Pointing at any country shows its figures beside the pointer; the
  selected country keeps a label when nothing is pointed at. There is no 3D globe (tried
  and removed at the user's request, 2026-11-09). The outlines are precomputed by
  `scripts/build-world-map.mjs` into `features/analytics/overview/worldMap.json`
  (Natural Earth 1:110m via world-atlas, Equal Earth projection, split at the
  antimeridian, loaded as its own chunk), so it needs no runtime geo library. Positions are country level only; rings mark the six countries with
  the most active users. The card shows "过去 30 分钟活跃用户" (users with any
  behaviour event, `behavior.users`; never call it 在线 or 实时), refreshed every 10
  seconds, with per-minute bars whose last bar is the unfinished minute. The map
  metric switch offers 活跃用户, 会话, 收入 and 购买转化率; the side ranking is the
  keyboard path to select a country. Below it: revenue numbers (收入, 订单, 客单价,
  购买转化率, 每访客收入), the purchase funnel and 来源与收入. Everything reads the
  metric catalog with the dashboard's e-commerce convention (Custom Events
  view_item, add_to_cart, begin_checkout, purchase; revenue is purchase's `amount`,
  labelled with the Project's 收入币种 symbol when one is set, never converted). Show values and previous-period comparisons
  only, never verdicts or good/bad colouring. Conversion by country or source needs
  at least 50 sessions. The former 总览 (event trends and breakdowns) is the 事件
  tab at `/analytics/events`.
- Project overviews are personal, per-user/per-project dashboards. Keep
  viewing entirely module-driven (user decision, 2026-11-05): users choose what
  to focus on by adding modules. Do not add a fixed priority/attention summary
  outside the configurable module grid, including on the built-in default. Keep normal
  viewing uncluttered; reveal a settings menu on card hover/focus (always accessible
  on touch/narrow screens), without requiring edit mode first. Modules support
  adding, configuring, duplicating, removing, drag sorting and preset widths.
  The module library and configuration Sheet use a 1040px desktop width, capped
  at the viewport width on smaller screens; do not revert to a cramped 520px panel.
  Use the shared chart renderer, internal typed module registry and server-saved
  configuration; keep query logic in the console, not in the UI package.
- The feature is called **仪表盘** in the Console and public docs (never 数据大盘 or
  看板). Every Project has a built-in **默认仪表盘** defined in `builtIn.ts` and never
  stored; it is always first in the switcher, cannot be renamed or deleted, and its
  address is `/projects/:projectId/overview/default`. Editing it is allowed, but saving
  creates a new personal dashboard (「我的仪表盘」, numbered if taken) and opens it; the
  default itself never changes for anyone. The default must show every module kind at
  least once (both stat styles; line with previous period, area, bar, stacked-bar
  and stacked-area trends; breakdown bar, table and donut; ranked table, metric table
  and the Top Issues list), with half-width modules in pairs; `builtIn.test.ts`
  enforces this.
- Each person keeps up to 20 personal dashboards per Project (the default does not
  count). The page title is the dashboard name and opens the switcher (create from
  blank/default layout/template or copy, rename, reorder, delete); list actions are
  disabled while a draft is unsaved. Personal dashboards use
  `/projects/:projectId/overview/:dashboardId`; the bare overview address opens the
  last-used one on this device (else the first personal one, else the default) and
  never redirects. Duplicate on the server so unknown modules survive.
- Dashboards are fluid up to 1920px and then centred; from 1680px grid gaps and chart
  heights grow. Sizes are compact (stat only), third, half and full (3/4/6/12 of 12
  columns). Tabbed cards (user request, 2026-10-02) combine two or three adjacent
  chart/table modules sharing a `groupId`: a daisyUI `tabs-box` switch at the card's top-right,
  only the visible tab queried, one shared size, merge via the card menu's 合并到…,
  split with 移出为独立卡片. Stat cards never join; Go validates the same rules.
- The e-commerce overview (收入、订单数、客单价、购买漏斗、来源、渠道收入) is a dashboard
  template in `ecommerce.ts`, offered under 新建仪表盘 → 从哪里开始, not part of the
  built-in default (user request, 2026-10-08): the default is shown to every Project,
  and most would see empty revenue cards. Do not add it to the default unless the
  Project has purchase events. It reads the `purchase`, `view_item`, `add_to_cart` and
  `begin_checkout` Custom Events and the purchase `amount` measurement.
- The module library is organized by data domain: 推荐 / 流量与会话 / 性能 / API /
  错误 / 业务指标 / 用户行为, with blank module types under 自定义. Each concrete module
  appears once, in one domain (`library.ts`); "推荐" filters flagged entries and search
  spans every domain. Dimensions such as country, device or browser are choices inside a
  module, never library cards of their own. New modules read the metric catalog
  (behavior events included); the classic overview and events sources stay only for
  modules that already use them.
- Modules can read the backend metric catalog (`version: 2`, `source: "catalog"`).
  Offer metrics grouped by family, disable incompatible picks and views with the
  validator's own reason, and strip settings a change made invalid rather than
  failing the save. Keep one unit per chart and never mix sample-rate-weighted and
  unweighted counts; only metrics that add up get "Other", shares, donuts or stacks.
  The previous period is a dashed `--ds-chart-comparison` line behind the current
  series. Ranked and metric tables open in 详细 with every returned row; drill-down
  links exist only where the destination page reads the value from its URL.
  Update `catalogRules.ts` and `internal/catalog` together; the shared case matrix
  must pass on both sides. Behavior events are a catalog source too: split
  `behavior.events` by 事件名称 and pin the events to compare (`groups`, drawn in the
  picked order, at most nine lines) to put payment started/succeeded/failed on one
  chart. Pinned groups replace the top-N limit and never produce "Other".
- Dashboard card menus label the investigation action **详细**, not 放大查看.
  `ModuleDetailsDialog` is the dashboard-scoped detail shell: a wide chart/data-table
  workspace with a statistics/context rail, stacked on narrow screens. Stat details
  lead with current and previous values plus the semantic comparison. Keep exact
  tables in a separate shadcn Tab, preserving explicitly configured Table views.
  All dashboard details use the existing shadcn Dialog's default motion; do not
  add source-card flip/expand or return animations.
  Respect reduced motion, keep the close action visible and return keyboard focus
  to the card menu. Reuse loaded buckets without requests, saves or denser reaggregation.
  Mature the card components here before migrating other Console pages; do not
  roll out this layout site-wide without a separate request.
- Overview stat cards show title and value with comparison at the top-right.
  Keep explanations in configuration/details. Use semantic colors based on the metric:
  rising PV/UV is positive, while rising errors, failures and vital timings is
  negative. Missing comparisons, rounded zero and insufficient samples stay neutral.
  Stat configuration includes optional `statAppearance`: plain (legacy default) or
  area-right (user request, 2026-10-02: the mini line became an Area and the bar
  option was removed). Retired line-right, bar-right, line-bottom and area-bottom
  values normalize to area-right when read; do not offer or render line, bar or
  bottom variants. Keep range-wide aggregates unchanged; mini charts reuse the
  existing Overview/Events time buckets, preserve null gaps and show an empty
  message rather than synthetic data. The mini Area uses a smooth monotone curve
  over a fill fading to the baseline, without changing samples or connecting gaps.
  Mini charts remain display-only inside cards: no tooltip, active dot, pointer or
  keyboard interaction. The trend sits to the right of the number/comparison.
  Keep full-chart interaction and accessible tables inside enlarge/details.
  Appearance changes must
  not create extra data queries. Respect reduced motion and both themes. Update
  the frontend schema and Go dashboard allowlist together for saved options.
  Group 添加模块 and 编辑布局 in one header gear menu. While editing,
  show Add/Cancel/Save in place. Keep the grid stable, with edit and expand beside
  the settings menu and a drag handle in that same floating group while editing.
  Opening the library or a module editor alone must not create a draft.
  Quick additions stay in the library until Done. Keep a sticky preview beside
  the form on desktop and stack on mobile. Collapse advanced settings by default.
  Put sampling/approximation notes, receive timestamps, previous values and chart
  tables in an accessible Dialog using the same loaded data, never an inline
  "查看数据表" disclosure. Keep delayed-data dots visible and preserve explicitly
  configured Table views and edit-mode controls. Opening details must not save
  configuration or request the same module again.
- The Alerts page (`/projects/:projectId/alerts`) has two URL-backed line tabs, 规则 and
  通知记录. With rules, a four-cell overview (正在超阈值, 近 24 小时触发, 送达失败, 需要处理的规则)
  sits above the tabs; each cell opens the matching rules or records. The rule table ranks
  breaching rules, then delivery failures, evaluation failures and rules without a usable
  channel, then healthy ones, then paused ones (`ruleAttentions` and `rankRules` in
  `alertPresentation.ts`). Columns: rule and condition, current status with one bar per
  recent evaluation (API `recentStatuses`, newest 24, oldest first), last trigger with its
  delivery result, channel chips, an enable switch and a row menu (编辑/复制/删除). The whole
  row opens the rule details. Status filters are a `join` of buttons with counts (全部,
  超阈值, 需处理, 已停用). The table can also group rules by metric domain or environment.
  The header and the first-run checklist open the same searchable 告警模板 gallery of 17
  templates, one or more per metric and no threshold-only variants of the same rule. The
  gallery is a fixed-height right Sheet (880px) that lists every template once, flat, in
  collapsible metric-domain groups, all expanded by default (user request, 2026-12-11: no
  category tabs, no height jumps); recommended templates carry a 推荐 badge and 推荐基线（4）
  opens 批量套用 with them selected, so they are never duplicated as a separate group.
  The gallery, rule details and rule editor are stacked Vaul right drawers
  (`StackedDrawer` in `components/ui/drawer.tsx`, user request, 2026-12-11): a template
  opens the editor on top of the gallery, 编辑规则/复制 open it on top of the details and
  套用模板 opens the gallery on top of a new rule. The parent stays open, narrower drawers
  leave it visible and it recedes; closing the top drawer returns to the one beneath, and a
  rule created from the gallery closes both. Drawers drag only by a handle.
  A single template prefills the editor; 批量套用 creates the selected templates with
  shared channels, keeping each template's environment unless one is chosen. The new-rule editor can apply a template in place.
  The overview counts only the newest 100
  loaded notifications and says so when they stop inside the 24-hour window. The rule
  editor is a right Sheet with a one-sentence summary of the rule. 通知记录 shows each breach's
  delivery state and per-channel result, with failure reasons in plain words. The
  Notification channels page lists channel kinds as cards (飞书 and Webhook available;
  钉钉、企业微信、Slack、邮件 disabled with 即将支持), then configured channels with enable,
  test send, edit and delete. Secrets are write-only in every form. Brand channels use
  lettermark tiles on `--ds-channel-*` tokens, not copied logos. See
  `docs/agents/alerts.md`.
- Authentication pages use a simple, centered single column: shared brand mark,
  concise copy, and a narrow form on a plain theme-aware background. Avoid split
  screens, promotional side panels, and decorative glows. The login action is the
  page's one `btn-primary`, and the top-right keeps the theme switch. A notice that
  explains why the person is on the page (an expired session) uses the warning Alert with
  an icon and a single line; the default Alert is nearly invisible on the plain background.
- When a route waits before the Console frame mounts, center a theme-primary spinner and
  a single 12px loading label. Use a static ring for reduced motion. During navigation, keep
  the sidebar and status bar visible. Show a 2px theme-primary progress bar at the top of
  the content after a short delay, and show the route skeleton after about 350ms. Clear
  the loading UI when the route resolves. Keep loading announcements accessible and
  keep page-level request skeletons in the pages that own those queries.
- The accepted layout target is `../../output/imagegen/openrum-dashboard-stripe.png`.
- The Console runs on daisyUI 5 (user decision, 2026-11-03); the public site and docs do
  not. Before changing any component, page style, theme, colour, radius or spacing, read
  `docs/agents/console-ui.md` and load the `daisyui` skill. Use daisyUI classes and colour
  names (`base-*`, `primary`…`error`), never `dark:` with them and never fixed Tailwind
  colours for text. The page is `base-200`, surfaces `base-100` with `base-300` borders;
  `btn-primary` marks a view's one main action, and red stays reserved for destructive and
  error states. The Rate Limits page is the settings-form reference.
- The Console's manual theme switch uses the Docs Sweep as the reference for the
  top-to-bottom glow and soft reveal. Keep the page geometry fixed. Apply the saved
  theme directly on startup and switch immediately under reduced motion or without
  browser support for the transition. The theme menu targets 260px within the viewport.
  Its action buttons use their content widths and original font size. In Chinese use
  “随机” / “换一个” and “按住添加” / “按住保存”, with a plus icon on “按住添加”.
  In English use “Shuffle” with the shuffle icon and “Hold to add” / “Hold to save”.
- The overview must treat country, device, browser, and custom dimensions/metrics as first-class analysis surfaces.
- Use the typed Go query APIs for implemented product areas; keep deterministic frontend fixtures for unit tests and explicit demo states only.
- Preserve the planned React + TypeScript + Vite stack and the `apps/web` project location.
- Readability outranks maximum density. Product body, default controls, and table
  body text start at 14px; table headings and metadata start at 12px. Default
  controls are 40px high and table rows are at least 44px. Compact variants are
  opt-in for secondary inline actions, toolbars, and icon rails; never use them
  for a page's primary form or main action without a documented reason.
- Themes are daisyUI's: `ThemeProvider` stores any built-in theme (default `amber-light`, user decision 2026-12-10; there is no follow-the-system option, user decision 2026-11-05), writes
  `<html data-theme>`, and `index.html` applies it before first paint. Custom themes (user
  request, 2026-11-09) are random daisyUI-generator themes: 随机 always previews, a hold
  saves the preview as a new theme; see `docs/agents/console-ui.md`. The theme switch
  sits top-right (daisyUI's swatch icon and theme menu); the account menu keeps the
  light/dark quick buttons. Palettes and compact density were removed; do not bring
  back `data-palette`, `data-density` or a density setting.
- Use shared `Input`, `Textarea` and `NativeSelect` for native text fields and pickers.
  Keep `Select` for Radix dropdowns. Use Input's leading/trailing props for icons and
  units. Only use `InputControl` inside a composite with its own themed focus border.
  Use `autoGrow={false}` when a textarea must respect its rows. The active field
  highlights its existing border, with no extra outline except in forced colours.
- Radius follows the theme: `rounded-box` for cards, menus and dialogs, `rounded-field` for
  buttons, inputs and options, `rounded-selector` for badges and chips. Wrapping filter
  composers cap their corner radius at half one control row. Preserve line-style
  navigation tabs, contiguous group joins (`join`), focus rings and disabled states.
- Console chart columns take the theme's `--radius-selector` capped at 6px
  (`useBarRadiusTop()`), with a square baseline, so square themes draw square columns.
  Round only the outer contour of stacked columns with Recharts `BarStack`. Keep chart
  data, buckets, axes, legends and tooltips intact.
- Single-select segmented controls are a horizontal `ToggleGroup` with `variant="outline"`
  (or `segmented`): the options sit on a `base-200` track and a `primary` thumb
  slides to the selection (user request, 2026-11-09; theme colours only, reduced motion
  turns the slide off, no animation library). Tabs keep their own styles; default-variant `Tabs` are `tabs-box`, line Tabs `tabs-border`. Do not
  hand-roll segmented buttons. `selection` chips and multi-select legends keep their own
  styles.
- Shared Select menus open below the trigger with their left edges aligned.
  Preserve a usable scrollable list for long option sets and let collision
  handling reposition a menu at the viewport edge.
- Relative analysis time presets remain semantic in URL and local storage. Roll
  their absolute query bounds forward on five-minute boundaries for dashboards
  and minute boundaries elsewhere. Refresh on return to a visible tab when due.
  Apply manual changes immediately and keep custom date ranges fixed.
  Carry the selected preset across analysis routes and never label an old fixed
  interval as a live relative range.
- Settings navigation keeps a two-level heading hierarchy: scope headings are
  muted caption text, while destination labels use darker, medium-weight body
  text. Keep long organization or project names truncated so scope names stay
  on one line, and preserve the existing active background and route groups.
- Confirm completed actions that navigate away or finish off-screen (such as deleting a
  project) with `toast.success()` / `toast.error()` from `sonner`; the shadcn `<Toaster />`
  (`components/ui/sonner.tsx`, top centre) is mounted once in `main.tsx`. Keep inline status text for results the user is still looking at, and never
  use a toast as the only place an error appears.
- Reusable primitives live in `components/ui`: Radix keeps behaviour (dialogs, sheets,
  selects, menus, popovers, tooltips) and their class strings are daisyUI's. Keep component
  source local and never give a component its own light/dark colours.
- Leave a small top gap between the Console project switcher and the first
  primary navigation item in both expanded and collapsed sidebars.
- Show Google's standard full-color G for Google authentication in provider
  settings and on the login page; do not use a monochrome Google glyph. Provider
  selection cards use a transparent icon without a white tile and keep all four
  provider icons at 24px; login buttons keep their icons at 16px.
- Object storage settings lead with the active storage once configured: a status
  badge (已启用 / 删除受限), provider, Bucket, Region, Endpoint, masked credential and
  stored Source Map totals, with 测试连接 and 更换配置 actions and inline probe
  results. The provider-first form (Alibaba OSS, Amazon S3, Cloudflare R2, MinIO,
  other S3-compatible) shows only when unconfigured or replacing; it prefills the
  current values, keeps stored credentials when both fields stay blank for the same
  provider, explains why saving is disabled, and requires explicit confirmation
  before moving to another Bucket while Source Maps exist. Saving needs write and
  read; a refused delete saves with a warning. Show probe failures from a rejected
  save, and keep the collapsible CORS help for Console direct uploads. RAM/IAM roles
  and deployment-managed Secrets remain the advanced production path.
- Constrained Console content (`narrow` and `wide`) is horizontally centred in the
  available workspace when there is no contextual rail (user decision, 2026-11-06).
  Keep `fluid` pages full width and preserve rail/main-column alignment on pages with a rail.
- Every authenticated Console route uses the shared Console page components.
  Choose only `fluid`, `wide`, or `narrow`; render the desktop `ContextRail`
  only when the page supplies contextual navigation, and compose header,
  optional description, tabs, filter bar, and content through their named
  slots. A page owns its filter controls, while the filter bar owns placement
  and responsive behavior. See ADR 0004.
- The main sidebar exposes separate **项目设置** and **系统设置** entries. The
  latter is visible only to Instance Administrators and opens a dedicated
  settings rail with instance pages; those pages are absent from the Project
  settings rail. 接入、发布、用量, data
  governance, quota, and development data generation live
  in that page's contextual navigation. Keep the account popover concise:
  unchanged user identity, one Account entry, one horizontal two-icon
  appearance switcher (light/dark), then sign out. Personal,
  Organization, and notification destinations live in the Account and Project
  settings rail.
- Entering any settings route replaces the primary sidebar navigation with the
  scoped settings navigation using a short horizontal slide. Keep the brand and
  account areas stable, provide an explicit back row at the top, and never repeat
  the same settings rail inside the page content.
- Below 768px, use four fixed bottom destinations (Dashboard, Issues, Performance, API)
  plus More. Tap More or swipe up on the bar to open a Vaul drawer. Keep project, AI and
  account actions above the filters. Tablets below 1024px start collapsed independently
  of the desktop sidebar preference.
- The primary sidebar navigation has three unlabelled groups split by a hairline
  (`.sidebar__nav-divider`, user request, 2026-12-09): 仪表盘、错误、性能、API、资源、日志、会话;
  分析、事件; 告警、集成. Do not add group titles. 集成
  (`/projects/:projectId/integrations`) summarises real state only: MCP (endpoint, Claude Code
  and Cursor snippets, read from a token-less `POST /mcp` probe), SDK and Source Map, the
  Organization's Feishu and Webhook channels, and, for the Instance Owner only, sign-in
  providers. Sections a reader cannot access are hidden, never shown as errors.
- Analysis pages show an icon-only AI entry (Sparkles, `aria-label` 「AI 分析（MCP）」) among the
  status bar's right-hand actions (user requests, 2026-12-10): a soft primary tint at rest. Its
  popover says what OpenRUM MCP gives, lists 3–4 short 「你可以这样问」 questions for the page
  (`features/ai/aiPrompts.ts`; the open resource's file name first on /resources) with the
  project, range and environment stated once, and ends with a primary 「前往接入 MCP」 to the
  Integrations page and a quiet 配置文档 link. Questions are inspiration, not copy buttons. The
  panel loads lazily.
- On desktop, sidebar expand/collapse lives at the far-left edge of the sticky
  content status bar. The sidebar brand row uses that former action slot for a
  project-switch indicator; when collapsed, show only the mark and hide the
  indicator.
- Do not render a separate project-switcher card in the sidebar. The brand link
  remains the route back to the project list and reveals the project switcher
  on hover or keyboard focus. Project routes show project name and environment
  beside the slightly larger mark; non-project routes show the OpenRUM name.
- Organization invitations (user request, 2026-10-20). The project panel's footer (one
  button per row: 所有项目, 创建项目, and 邀请成员 for Owners and Admins only) and the 成员与权限
  header open `InviteDialog`: a role Select, then default-variant Tabs 复制链接 / 发送邮件
  (disabled with its reason when the instance has no mail server). The dialog's open state
  lives in `ProjectSwitcher`, outside the hover card, or it unmounts when the pointer leaves.
  A link only lets its holder _ask_: `/invite/:token` registers a new account (kept pending)
  or signs an existing one in, files a join request, and an Owner or Admin approves it under
  成员与权限 → 加入申请 (line Tabs 成员 / 加入申请 / 邀请链接, with counts). Never let a link
  grant membership by itself, never offer Owner, and do not promise the person a
  notification; their waiting page only polls. A link's secret is stored hashed, so a copied
  link cannot be shown again and 重发 makes a new one. See `docs/security/threat-model.md`.
- Login uses one credential form and one submit action at a time. When LDAP is enabled,
  use separate selection buttons for 邮箱密码 and each directory's configured display name.
- Open registration (user request, 2026-10-20). An Instance Owner turns it on under 系统设置 →
  认证与访问 → 开放注册 (`RegistrationPolicyCard`, off by default, password re-check). `/register`
  offers the enabled external providers (never LDAP: a directory signs in, it does not register)
  and an email form that exists only when `GET /auth/registration` says `email: true`, which needs
  a mail server; without one say so instead of showing a form that cannot work. Email sign-up ends
  on "请查收验证邮件", and its answer never says whether an address was already registered. The
  mailed link opens `/verify-email/:token`, which POSTs once (a GET must not use it up), approves
  the account and signs it in, with no administrator step and no Organization needed. An external
  sign-in that returns no usable email lands on `/register/complete` to type one (unverified, only
  required to be unused). Everyone shares one password rule, `lib/auth/password.ts`: 8+ characters
  with upper case, lower case and a symbol; use `passwordPattern` / `passwordRuleHint` rather than
  a `minLength`, and never put a length on the login field. Invitation links are unchanged: they
  only let someone ask to join an Organization.
- Profile pictures (user request, 2026-10-21). Account → 用户信息 holds `AvatarPicker`: a
  batch of 12 generated avatars that mixes four CC0 DiceBear styles (`lib/avatar.ts`, the
  server accepts the same list), 换一批 for another batch, 恢复为首字母, and 上传图片, which is
  disabled with its reason until object storage is configured (`/auth/avatar/status`). A click
  saves at once. The reference is `dicebear:<style>:<seed>` or `upload:<hash>`; seeds are
  random and never derived from a name or email. Generated avatars are the Console's one
  third-party request (api.dicebear.com, no referrer), so keep that disclosed in the UI and
  the privacy page, and never use the user's own id or address as a seed. Uploads are cut to a
  256 px square in the browser and served by the API, never from the bucket. Show a picture
  only for Console accounts (account menu, member list, join requests, Issue assignee) through
  `UserAvatar` / `MemberLabel`; Sessions and Logs "users" are SDK ids and get none.
- A Project represents one monitored product and owns a bounded list of
  Environments from the fixed set development, test, staging and production. The
  project hover panel lists the environments that have reported data (from the
  project environments API). Project rows
  show the SDK platform; the project Slug is internal and no longer shown.
- The right workspace always has one sticky app status bar. Global utilities
  such as appearance and notifications live on its right edge. The Console language
  switch pairs a left-aligned label with a right-aligned language dropdown in the
  bottom-left avatar menu. It detects the browser language by
  default and remembers a manual selection. Do not render explanatory copy on the left
  side of this bar. Data-analysis routes place time on the left side of the status bar,
  immediately after the sidebar toggle. The control pairs a relative range on the
  left with the current absolute date range on the right. Environment selection lives
  in the project switcher's hover panel and updates the same shared analysis context;
  offer relative ranges from 5 minutes through 30 days plus an absolute range,
  preserve both values across navigation, and keep page-specific dimensions in
  the page. Keep analysis overview, funnels, paths, and retention as separate
  routes grouped by page-level tabs; refresh remains a page-header action.
- Treat ClickHouse storage pressure as a global Console state. At 90% used,
  Browser SDK sampling is capped and every Console route shows a warning Banner;
  at 95% used, Ingest deliberately drops new envelopes without retry and the
  Banner becomes critical. Keep the hard stop latched until usage falls below
  90%, then remove the Banner after the successful recovery observation. When
  pressure is active, Instance Settings offers a separate guided recovery flow:
  recommend Project/month partitions whose calendar month ended at least 24 hours earlier,
  show predicted disk usage, require explicit phrase and Owner password
  confirmation, and track one global background job. Do not expose SQL or reuse
  ordinary retention mutations for this path.
- The layout reference is the user's dashboard9 screenshot (2026-09-12); colours come from
  the active daisyUI theme. Logos follow the theme primary (`--ds-logo`, eyes are mask
  cut-outs); favicons are static amber. Headings, KPI values, labels and navigation use
  `base-content`. Chart series 1–8 are primary, secondary, accent, info, success, warning,
  error and neutral; prior periods are neutral gray plus dashes. Axes and annotations use
  muted text; grids and cursors use borders. Reserve success/warning/error for actual
  statuses and thresholds; underline prose links.
- Keep primary header brand lockups on the shared 36px mark / 18px wordmark / 9px
  gap ratio, including the collapsed sidebar. Console, public site and docs share
  the pixel signal scout in `@openrum/design-tokens/brand`. Use its tight 20-unit
  crop and shared finite greeting/hover/focus gestures (wave, blink, signal, hop).
  Honor reduced motion; keep favicons and downloads static. Do not reintroduce
  per-surface header logo sizing or the old split-ring mark.
- Charts animate by default. Recharts runs its transitions in JavaScript, so the
  global `prefers-reduced-motion` stylesheet cannot reach them; pass
  `isAnimationActive={useChartMotion()}` rather than hard-coding `false`.
- Keep the performance workspace full-width. The user explicitly wants LCP,
  INP, and CLS in one combined date-based chart and the performance score kept.
  Its page header contains the title and the percentile dropdown, without a subtitle or refresh button;
  in development only, a soft warning "造性能数据" button sits beside the title (`titleAside`) and
  opens the shared dev-data dialog with the web-vitals preset (user request, 2026-11-04);
  retain retry actions within error states.
  The score is one Lighthouse-style SVG ring (user reference, 2026-11-03): sectors sized by
  default weight (LCP/INP 30%, CLS/FCP 15%, TTFB 10%, the same weights as the total), thin
  with round caps, each filled along its length by the metric's score over a faint track of
  the same colour. Colours follow the score, not the metric: 90+ success, 50–89 warning,
  below 50 error; the centre total and the tinted inner disc use the total's colour. Labels
  outside the ring carry only the metric name. Pointing at or focusing a sector thickens it,
  dims the rest and replaces the total with that metric's contribution (`+N`, on the
  renormalised weights) and a "名称 · 分 · 权重" caption. Missing metrics keep a neutral
  track. There is no separate score list. Use INP, not legacy FID.
  The score and trend cards share one row and height; the trend card wraps below once it
  would drop under 560px.
  Place it beside one real-value trend chart, with five compact
  metric stats (LCP, INP, CLS, FCP, TTFB) below, each with a good/needs/poor threshold
  bar whose marker follows the page percentile, like the value above it. The score,
  sector scores and each stat's rating badge stay on P75 and say so ("固定按 P75",
  "P75 良好" when another percentile is shown). The trend card's `ChartSwitch` offers 折线/面积/柱状; it changes
  presentation only, never the buckets. Do not normalize to threshold
  percentages or plot score contributions: timing metrics share a millisecond
  left axis and CLS uses a clearly labeled unitless right axis; cross-axis height
  is not comparable. P50/P75/P95 is one page-wide dropdown at the right of the page
  title row (user request, 2026-11-04; default P75), shared by the trend, vitals, route
  table and route detail; cards carry no percentile control of their own. The combined trend follows the shared ~30-bucket policy with null gaps,
  shows LCP, INP and CLS by default (FCP/TTFB opt-in), and draws timing series solid
  with only the right-axis CLS dashed. Keep small, muted metric visibility toggles inside the card content
  below the plot, without a separate gray footer, divider or outlined pills.
  Preserve visible off and keyboard-focus states. Remove the page-wide metric toolbar; put
  route sorting in the route table and detail controls in the detail. Keep the OpenRUM 0–100 score,
  use the existing scoring curve on actual overall P75s with Sentry's default
  metric weights: LCP 30%, INP 30%, CLS 15%, FCP 15%, TTFB 10%. This adopts only
  the weights, not Sentry's log-normal scoring model or desktop thresholds.
  Missing metrics are excluded rather than filled with zero or a perfect score;
  renormalize available weights for the reference total and retain missing
  metrics' default-size neutral sectors. Label incomplete and low-sample scores
  as reference. It is separate
  from CWV status and unaffected by chart visibility or P50/P75/P95
  selection. Compute overall values from matching samples, never route averages.
  The route detail (user request, 2026-11-04) shows facts and comparisons only, never an
  inferred cause or "worse since release X": a summary line (value, P75 rating, previous
  period value and change, poor share), a five-metric picker with each metric's change, the
  trend with the previous window as a grey dashed line, the histogram coloured by rating
  with good/needs/poor shares ("约" when a threshold splits a bucket), a
  device/browser/region/release breakdown and the slowest samples with session links. The
  route is the page title. The histogram marks P50/P75/P95 on their buckets; the trend draws
  releases first seen inside the window; the summary shows the two newest releases' values
  side by side. The previous window is the same-length range just before, fetched with the
  same filters. Network breakdown, per-segment rating mix and attribution wait for data.
  The right-side `AnalysisFilterSidebar` dimension filter was retired and removed
  (user decision, 2026-10-02); do not reintroduce it. Performance narrows only by
  the shared time/environment and the route drill-down from the route table.
- The Project list is one table (user request, 2026-10-28: the heatmap card view and its
  view switch were removed, along with the count/scope line above the table). Each row is
  an operational health summary: the last 24 hours of PV, UV, error events, an hourly error
  trend, and reporting freshness; keep sampling, retention, role, and other configuration
  details secondary. Do not bring back a second layout.
  Show search and filters only for six or more projects across organizations before
  filtering. Show static organization headings with muted initials, name, count and a divider
  only when multiple groups are visible. Indent grouped projects and omit collapse controls.
  Label the error count with 24h, matching PV and UV.
- Source Map management (versions, files, match tester and upload tokens) is a
  project setting at `/settings/project/:projectId/sourcemaps`, not a main-navigation
  page (user request, 2026-10-14: it is setup, not something you observe, and the
  old 发布 label promised more than it did). `/projects/:id/releases` and
  `/releases` only redirect and must keep `?release=&dist=`. A Project with no
  release opens on the three-step setup guide with the token list inside it; once
  releases exist the page is a list on the left and the selected release's files
  on the right, with setup folded into 接入与上传令牌. The `release` and `dist`
  query values from an Issue's stack guidance still preselect or prefill.
- Project settings exposes **常规、接入指引、Source Map、数据管理、用量统计**. Group sampling,
  rate limits, inbound filters, URL normalization and privacy scrubbing inside
  **数据管理** using `ProjectDataSettingsShell` and the route-backed sections in
  `projectDataSettings.ts`. Use shadcn Tabs with the **line** variant (underline,
  no filled selection pills), retaining the section URLs and keyboard navigation.
  Do not scatter these controls across sidebar subgroups
  or hide sampling inside the usage report. Each section saves independently;
  settings apply across all Project environments. Preserve existing rule/limit
  URLs and keep 数据管理 selected for every section.
- Sampling lives at `/settings/project/:projectId/sampling`; load Project configuration
  independently from its seven-day, all-event usage estimate. An unavailable,
  empty or capped estimate must not prevent configuring sampling. Distinguish
  SDK sampling from request-rate overload protection.
- Keep project-level reports under **项目设置 → 用量统计**, with
  `/settings/project/:projectId/usage` as the canonical address. Preserve query
  filters when redirecting legacy `/projects/:projectId/usage` links. Keep
  cross-project ingestion usage in the organization-level `/usage` page
  as the only organization-level sidebar item. The brand/Logo remains the sole
  entry to the Project list; never duplicate Projects in navigation. Project
  usage links preserve the selected range and event type. Statistics cover all project environments;
  distinguish transfer bytes from stored bytes and usage share from quota usage.
  Failed project queries must remain visibly unavailable, not zero; suppress
  organization shares when coverage is incomplete and truncated trend charts.
- Browser metadata uses the full-color `devicon:chrome` and `devicon:safari`
  artwork, bundled locally rather than loaded from a CDN. Keep browser names in
  accessible labels and hover tooltips; the dense Sessions table shows only the
  icon.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
