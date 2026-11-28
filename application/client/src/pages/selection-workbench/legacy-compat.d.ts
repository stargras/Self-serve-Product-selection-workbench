// Runtime targets evergreen browsers that ship Array/String `.at()`, while the
// project TS lib is ES2020. Declare the members so the migrated legacy code type-checks.
interface Array<T> {
  at(index: number): T | undefined;
}

interface ReadonlyArray<T> {
  at(index: number): T | undefined;
}

interface String {
  at(index: number): string | undefined;
}

interface WorkbenchBridge {
  version: number;
  register: (adapter: any) => () => void;
}

interface Window {
  WorkbenchSelection?: WorkbenchBridge;
  WorkbenchData?: WorkbenchBridge;
  WorkbenchAI?: WorkbenchBridge;
}
