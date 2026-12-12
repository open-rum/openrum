import { tr } from "@/i18n/admin";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { reauthenticateAdmin, type ReauthenticationCredentials } from "@/lib/api/admin";
import { ReauthenticationFields } from "./ReauthenticationFields";
import {
  reauthenticationErrorMessage,
  useReauthenticationCredentials,
} from "./useReauthenticationCredentials";

export function ReauthenticationDialog({
  open,
  onOpenChange,
  onConfirmed,
  title,
  description,
  confirmLabel = tr("确认并继续"),
  confirmVariant = "destructive",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmed: () => Promise<unknown>;
  title: string;
  description: string;
  confirmLabel?: string;
  confirmVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const verification = useReauthenticationCredentials(open);
  const confirm = useMutation({
    mutationFn: async (credentials: ReauthenticationCredentials) => {
      await reauthenticateAdmin(credentials);
      return onConfirmed();
    },
    onSuccess: () => {
      verification.reset();
      onOpenChange(false);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (confirm.isPending) return;
        if (!nextOpen) {
          verification.reset();
          confirm.reset();
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ReauthenticationFields
          fields={verification.fields}
          invalid={Boolean(confirm.error)}
          disabled={confirm.isPending}
          description={tr("验证有效期最多五分钟。")}
          autoFocus
        />
        {confirm.error ? (
          <p className="text-sm text-destructive" role="alert">
            {reauthenticationErrorMessage(confirm.error, verification.fields.ldap)}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={confirm.isPending}
            onClick={() => {
              verification.reset();
              confirm.reset();
              onOpenChange(false);
            }}
          >
            {tr("取消")}
          </Button>
          <Button
            variant={confirmVariant}
            disabled={!verification.credentials || confirm.isPending}
            onClick={() => {
              if (verification.credentials) confirm.mutate(verification.credentials);
            }}
          >
            {confirm.isPending ? tr("验证中…") : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
