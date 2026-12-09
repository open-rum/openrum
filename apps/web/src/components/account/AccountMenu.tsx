import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  ExternalLink,
  LogOut,
  MessageSquareWarning,
  Moon,
  Settings,
  Shield,
  Sun,
  UserRound,
} from "lucide-react";
import { UserAvatar } from "@/components/account/UserAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/components/theme/ThemeProvider";
import { formatDisplayVersion, isUpdateDismissed, type SystemVersion } from "@/lib/api/version";
import { docsUrl } from "@/lib/docs";

type AccountMenuProps = {
  userId: string;
  displayName: string;
  /** Profile picture reference, see lib/avatar.ts. */
  avatar?: string;
  email: string;
  /** Active project ID used by the Settings links when a project is selected. */
  settingsProjectId?: string;
  signingOut: boolean;
  onSignOut: () => void;
  /** Instance administrators reach system settings from here. */
  showInstanceSettings?: boolean;
  /** Running Product version and docs base URL from GET /api/v1/system/version. */
  version?: SystemVersion;
  /** Opens the shared feedback dialog that prepares a GitHub Issue. */
  onOpenFeedback?: () => void;
};

export function AccountMenu({
  userId,
  displayName,
  avatar,
  email,
  settingsProjectId,
  signingOut,
  onSignOut,
  showInstanceSettings = false,
  version,
  onOpenFeedback,
}: AccountMenuProps) {
  const { theme, setTheme } = useTheme();
  const displayVersion = version ? formatDisplayVersion(version.currentVersion) : null;
  const docsHref = docsUrl("", "zh", version?.docsUrl);
  const showUpgradeHint =
    showInstanceSettings &&
    Boolean(version?.updateAvailable && version.latestVersion) &&
    !isUpdateDismissed(version?.latestVersion);

  const settingsLinkProps = settingsProjectId
    ? ({
        to: "/settings/project/$projectId/general",
        params: { projectId: settingsProjectId },
      } as const)
    : ({ to: "/settings/account" } as const);

  return (
    <div className="account-menu__bar">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="account-menu__trigger"
            aria-label="打开账户菜单"
            aria-description={email || undefined}
          >
            <UserAvatar
              className="account-menu__avatar"
              size="sm"
              userId={userId}
              name={displayName}
              avatar={avatar}
            />
            <span className="account-menu__identity">
              <strong>{displayName}</strong>
              {email ? <span title={email}>{email}</span> : null}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="account-menu__content"
          side="top"
          align="start"
          sideOffset={8}
        >
          {email ? (
            <>
              <p className="break-all px-3 py-2 text-xs text-base-content/70">{email}</p>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link {...settingsLinkProps}>
                <Settings />
                设置
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/account">
                <UserRound />
                Account
              </Link>
            </DropdownMenuItem>
            {showInstanceSettings ? (
              <DropdownMenuItem asChild>
                <Link to="/settings/instance">
                  <Shield />
                  系统设置
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <a href={docsHref} target="_blank" rel="noreferrer">
                <BookOpen />
                <span>Docs</span>
                <ExternalLink
                  className="ml-auto size-3.5 text-base-content/50"
                  aria-hidden="true"
                />
              </a>
            </DropdownMenuItem>
            {onOpenFeedback ? (
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  onOpenFeedback();
                }}
              >
                <MessageSquareWarning />
                Feedback
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <div className="account-menu__appearance" role="group" aria-label="外观">
            <span>外观</span>
            <div className="account-menu__theme-options">
              {(
                [
                  ["light", Sun, "亮色模式"],
                  ["dark", Moon, "暗色模式"],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type="button"
                  className="account-menu__theme-button"
                  data-active={theme === value}
                  aria-label={label}
                  aria-pressed={theme === value}
                  title={label}
                  onClick={() => setTheme(value)}
                >
                  <Icon aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
          {displayVersion ? (
            <>
              <DropdownMenuSeparator />
              {showUpgradeHint ? (
                <DropdownMenuItem asChild>
                  <Link to="/settings/instance" className="account-menu__version-item">
                    <span>版本</span>
                    <span className="account-menu__version-value">
                      <span className="tabular-nums">{displayVersion}</span>
                      <span className="badge badge-soft badge-info badge-xs">可升级</span>
                    </span>
                  </Link>
                </DropdownMenuItem>
              ) : (
                <div
                  className="account-menu__version-item"
                  aria-label={`当前版本 ${displayVersion}`}
                >
                  <span>版本</span>
                  <span className="account-menu__version-value tabular-nums">{displayVersion}</span>
                </div>
              )}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" disabled={signingOut} onSelect={onSignOut}>
              <LogOut />
              {signingOut ? "正在退出…" : "退出登录"}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Link
        {...settingsLinkProps}
        className="account-menu__settings-link"
        aria-label="设置"
        title="设置"
      >
        <Settings className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
