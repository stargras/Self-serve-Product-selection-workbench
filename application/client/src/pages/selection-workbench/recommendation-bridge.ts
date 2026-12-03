/** React reads snapshots; the existing workbench remains the owner of data and records. */
export interface RecommendationSnapshot {
  revision: number;
  /** Changes only when a new source file/collection replaces the dataset. */
  dataImportRevision: number;
  data: any | null;
  items: any[];
  categories: string[];
  sourceReady: boolean;
}

export interface RecommendationActions {
  openData: (mode?: 'collect' | 'csv') => void;
  openHistory: () => void;
  openEvidence: (item: any, section?: 'evidence' | 'quote') => boolean;
  openReview: (item: any) => boolean;
  openDecision: (item: any, choice?: string) => boolean;
}

let snapshot: RecommendationSnapshot = {
  revision: 0,
  dataImportRevision: 0,
  data: null,
  items: [],
  categories: [],
  sourceReady: false,
};
let binding: { actions: RecommendationActions } | null = null;
const listeners = new Set<() => void>();

export function publishRecommendationSnapshot(
  value: Omit<RecommendationSnapshot, 'revision'>,
): void {
  snapshot = { ...value, revision: snapshot.revision + 1 };
  for (const listener of [...listeners]) listener();
}

/** A stale HMR cleanup cannot disconnect a more recently mounted engine. */
export function bindRecommendationBridge(
  actions: RecommendationActions,
): () => void {
  const owner = { actions };
  binding = owner;
  return () => {
    if (binding !== owner) return;
    binding = null;
    publishRecommendationSnapshot({
      dataImportRevision: 0,
      data: null,
      items: [],
      categories: [],
      sourceReady: false,
    });
  };
}

export const recommendationBridge = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): RecommendationSnapshot => snapshot,
  openData: (mode?: 'collect' | 'csv'): void => {
    binding?.actions.openData(mode);
  },
  openHistory: (): void => {
    binding?.actions.openHistory();
  },
  openEvidence: (item: any, section?: 'evidence' | 'quote'): boolean =>
    binding?.actions.openEvidence(item, section) ?? false,
  openReview: (item: any): boolean =>
    binding?.actions.openReview(item) ?? false,
  openDecision: (item: any, choice?: string): boolean =>
    binding?.actions.openDecision(item, choice) ?? false,
};
