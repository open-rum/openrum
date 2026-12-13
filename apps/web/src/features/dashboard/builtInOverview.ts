import { createContext } from "react";

// Saved copies retain the built-in widget IDs, but must honour the user's chart choices.
export const BuiltInOverviewContext = createContext(false);
