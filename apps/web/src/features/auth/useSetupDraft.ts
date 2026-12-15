import { createContext, useContext, useEffect } from "react";
import { tr } from "@/i18n";

// Only the optional setup route provides a draft guard. Keep field values and
// credentials inside their forms, including when the user cancels navigation.
export const SetupDraftContext = createContext<((dirty: boolean) => void) | null>(null);

export function confirmDiscard() {
  return window.confirm(tr("有尚未保存的更改。放弃更改并离开吗？"));
}

export function useSetupDraft(dirty: boolean) {
  const report = useContext(SetupDraftContext);
  useEffect(() => {
    report?.(dirty);
    return () => report?.(false);
  }, [report, dirty]);
  return () => !report || !dirty || confirmDiscard();
}
