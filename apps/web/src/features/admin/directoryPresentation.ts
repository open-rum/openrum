import type { DirectoryUser } from "@/lib/api/admin";

export const USERS_PAGE_SIZE = 50;
export const ORGANIZATIONS_PAGE_SIZE = 20;

type BadgeVariant = "success" | "warning" | "destructive" | "secondary" | "brand" | "sky";
type BadgeLabel = { label: string; variant: BadgeVariant };

export function instanceRoleBadge(role: string): BadgeLabel | null {
  if (role === "instance_owner") return { label: "实例 Owner", variant: "brand" };
  if (role === "instance_admin") return { label: "实例管理员", variant: "sky" };
  return null;
}

/** A disabled account outranks its approval state; an approved, active account is normal. */
export function userStateBadge(user: Pick<DirectoryUser, "status" | "accessStatus">): BadgeLabel {
  if (user.status === "disabled") return { label: "已停用", variant: "destructive" };
  if (user.accessStatus === "pending") return { label: "待审批", variant: "warning" };
  if (user.accessStatus === "unverified") return { label: "邮箱未验证", variant: "secondary" };
  return { label: "正常", variant: "success" };
}

export function projectStateBadge(status: string): BadgeLabel {
  if (status === "active") return { label: "启用", variant: "success" };
  if (status === "disabled") return { label: "已停用", variant: "secondary" };
  if (status === "deleting") return { label: "删除中", variant: "destructive" };
  return { label: status, variant: "secondary" };
}

/** The "from–to of total" line under a page of rows; an empty page reads 0. */
export function pageRange(offset: number, rows: number, total: number) {
  if (rows === 0) return `共 ${total} 条`;
  return `第 ${offset + 1}–${offset + rows} 条，共 ${total} 条`;
}
