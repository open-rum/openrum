import { tr } from "@/i18n";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { createOrganization, type Organization } from "@/lib/api/projects";
import { HTTPError } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function OrganizationCreateDialog({
  open,
  restoreFocus,
  onClose,
  onCreated,
}: {
  open: boolean;
  restoreFocus: () => void;
  onClose: () => void;
  onCreated: (organization: Organization) => void;
}) {
  const create = useCreateOrganization(onCreated);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || create.isPending) return;
        create.reset();
        onClose();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{tr("创建组织")}</DialogTitle>
          <DialogDescription>{tr("组织用于管理项目和成员。")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          aria-busy={create.isPending}
          onSubmit={(event) => {
            event.preventDefault();
            if (!create.isPending) create.mutate(new FormData(event.currentTarget));
          }}
        >
          <OrganizationCreateFields disabled={create.isPending} />
          {create.error ? <OrganizationCreateError error={create.error} /> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={create.isPending}
              onClick={() => {
                create.reset();
                onClose();
              }}
            >
              {tr("取消")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? tr("正在创建…") : tr("创建组织")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useCreateOrganization(onCreated: (organization: Organization) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) =>
      createOrganization({
        name: String(form.get("organizationName") ?? "").trim(),
        slug: String(form.get("organizationSlug") ?? "").trim(),
      }),
    onSuccess: async (created) => {
      await queryClient.cancelQueries({ queryKey: ["organizations"] });
      queryClient.setQueryData<{ organizations: Organization[] }>(["organizations"], (current) => ({
        organizations: [
          ...(current?.organizations ?? []).filter(({ id }) => id !== created.id),
          created,
        ],
      }));
      onCreated(created);
      void queryClient.invalidateQueries({ queryKey: ["organizations"] });
    },
  });
}

// One column of daisyUI fieldsets, like the Console's other form dialogs: two columns in a
// narrow dialog squeezed the fields and the slug hint pushed them out of line.
function OrganizationCreateFields({ disabled }: { disabled: boolean }) {
  const nameId = useId();
  const slugId = useId();
  return (
    <fieldset disabled={disabled} className="grid gap-4">
      <div className="fieldset">
        <label htmlFor={nameId} className="fieldset-legend">
          {tr("组织名称")}
        </label>
        <input
          id={nameId}
          className="input w-full"
          name="organizationName"
          required
          maxLength={120}
          placeholder={tr("例如：增长团队")}
        />
      </div>
      <div className="fieldset">
        <label htmlFor={slugId} className="fieldset-legend">
          {tr("组织标识")}
        </label>
        <input
          id={slugId}
          aria-describedby={`${slugId}-hint`}
          className="input w-full font-mono"
          name="organizationSlug"
          required
          maxLength={63}
          placeholder="my-team"
          pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
        />
        <p id={`${slugId}-hint`} className="label whitespace-normal">
          {tr("小写字母、数字或连字符。连字符仅用于分隔。")}
        </p>
      </div>
    </fieldset>
  );
}

function OrganizationCreateError({ error }: { error: Error }) {
  let message = tr("创建组织失败，请重试。");
  if (error instanceof HTTPError) {
    switch (error.code) {
      case "CONFLICT":
        message = tr("此组织标识已被使用，请更换标识。");
        break;
      case "VALIDATION_ERROR":
        message = tr("请检查组织名称和组织标识的格式。");
        break;
      case "FORBIDDEN":
        message = tr("你没有创建组织的权限。");
        break;
    }
  }
  return (
    <p className="text-sm text-error" role="alert">
      {message}
    </p>
  );
}
