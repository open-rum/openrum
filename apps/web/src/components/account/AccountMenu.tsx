import { tr, locale } from "@/i18n";
import { ThemeController } from "@/components/theme/ThemeController";
import { localPlayground } from "@/lib/appBase";
import { DevMockToggle } from "@/demo/DevMockToggle";
import { LanguageSwitcher } from "@/i18n/LanguageSwitcher";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  ExternalLink,
  LogOut,
  MessageSquareWarning,
  Settings,
  Shield,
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
import type { SessionUser } from "@/lib/auth/session";
import { formatDisplayVersion, isUpdateDismissed, type SystemVersion } from "@/lib/api/version";
import { docsUrl } from "@/lib/docs";

type InstanceRole = NonNullable<SessionUser["instanceRole"]>;

const instanceRoleLabels: Record<InstanceRole, string> = {
  instance_owner: tr("实例 Owner"),
  instance_admin: tr("实例管理员"),
};

type AccountMenuProps = {
  mobile?: boolean;
  userId: string;
  displayName: string;
  /** Profile picture reference, see lib/avatar.ts. */
  avatar?: string;
  email: string;
  /** Active project ID used by the Settings links when a project is selected. */
  settingsProjectId?: string;
  signingOut: boolean;
  onSignOut: () => void;
  /** Instance administrators reach system settings from here, labelled with their role. */
  instanceRole?: InstanceRole;
  /** Running Product version and docs base URL from GET /api/v1/system/version. */
  version?: SystemVersion;
  /** Opens the shared feedback dialog that prepares a GitHub Issue. */
  onOpenFeedback?: () => void;
};

export function AccountMenu({
  mobile,
  userId,
  displayName,
  avatar,
  email,
  settingsProjectId,
  signingOut,
  onSignOut,
  instanceRole,
  version,
  onOpenFeedback,
}: AccountMenuProps) {
  const displayVersion = version ? formatDisplayVersion(version.currentVersion) : null;
  const docsHref = docsUrl("", locale, version?.docsUrl);
  const showUpgradeHint =
    Boolean(instanceRole) &&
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
            aria-label={tr("打开账户菜单")}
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
          className="account-menu__content z-50"
          side={mobile ? "bottom" : "top"}
          align={mobile ? "end" : "start"}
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
                {tr("设置")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/account">
                <UserRound />
                {mobile ? tr("账户") : "Account"}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={docsHref} target="_blank" rel="noreferrer">
                <BookOpen />
                <span>{mobile ? tr("查看文档") : "Docs"}</span>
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
                {mobile ? tr("反馈") : "Feedback"}
              </DropdownMenuItem>
            ) : null}
            <LanguageSwitcher menuItem />
            {mobile && (
              <div className="flex items-center justify-between px-2 text-sm">
                <span>{tr("主题")}</span>
                <ThemeController />
              </div>
            )}
            {mobile &&
              import.meta.env.DEV &&
              import.meta.env.VITE_DEMO_MODE !== "true" &&
              !localPlayground && <DevMockToggle />}
          </DropdownMenuGroup>
          {displayVersion || instanceRole ? <DropdownMenuSeparator /> : null}
          {displayVersion ? (
            <>
              {showUpgradeHint ? (
                <DropdownMenuItem asChild>
                  <Link to="/settings/instance" className="account-menu__version-item">
                    <span>{tr("版本")}</span>
                    <span className="account-menu__version-value">
                      <span className="tabular-nums">{displayVersion}</span>
                      <span className="badge badge-soft badge-info badge-xs">{tr("可升级")}</span>
                    </span>
                  </Link>
                </DropdownMenuItem>
              ) : (
                <div
                  className="account-menu__version-item"
                  aria-label={tr("当前版本 {0}", displayVersion)}
                >
                  <span>{tr("版本")}</span>
                  <span className="account-menu__version-value tabular-nums">{displayVersion}</span>
                </div>
              )}
            </>
          ) : null}
          {instanceRole ? (
            <DropdownMenuItem asChild>
              <Link to="/settings/instance">
                <Shield />
                <span>{tr("系统设置")}</span>
                <span className="badge badge-soft badge-primary badge-xs ml-auto">
                  {instanceRoleLabels[instanceRole]}
                </span>
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" disabled={signingOut} onSelect={onSignOut}>
              <LogOut />
              {signingOut ? tr("正在退出…") : tr("退出登录")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Link
        {...settingsLinkProps}
        className="account-menu__settings-link"
        aria-label={tr("设置")}
        title={tr("设置")}
      >
        <Settings className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
