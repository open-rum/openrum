import { createAlert, getAlerts, type AlertRuleInput } from "@/lib/api/alerts";
import { HTTPError } from "@/lib/auth/session";
import { uniqueRuleName } from "./alertRules";

/** Retry a generated name once if another writer claimed it after the gallery loaded. */
export async function createAlertFromTemplate(
  projectId: string,
  input: AlertRuleInput,
  baseName: string,
) {
  try {
    return await createAlert(projectId, input);
  } catch (error) {
    if (!(error instanceof HTTPError) || error.status !== 409) throw error;
    const { rules } = await getAlerts(projectId);
    const taken = new Set(rules.map((rule) => rule.name));
    if (!taken.has(input.name)) throw error;
    return createAlert(projectId, { ...input, name: uniqueRuleName(baseName, taken) });
  }
}
