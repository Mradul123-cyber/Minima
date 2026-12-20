export const DOCK_DRAFT_LIMIT = 4000;
export type CompanionState = { open: boolean; faceLeft: boolean; dark: boolean };
export interface DesktopCompanionBridge {
  state: () => Promise<CompanionState>;
  onState: (callback: (state: CompanionState) => void) => () => void;
  click: () => Promise<void>;
  dragStart: () => Promise<void>;
  dragEnd: (cancel: boolean) => Promise<void>;
  dismiss: () => Promise<void>;
  saveDraft: (draft: string) => Promise<void>;
  onDraftCleared: (callback: () => void) => () => void;
  openBoard: (draft: string) => Promise<void>;
  dictate: () => Promise<{ok: true} | {ok: false; error: string}>;
}
declare global { interface Window { minimaCompanion: DesktopCompanionBridge } }

