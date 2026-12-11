export {
  createStudioAgentStore,
  isStudioAgentSessionSummary,
  STUDIO_SESSION_ID_PREFIX,
  type StudioAgentActionOutcome,
  type StudioAgentControllerDeps,
  type StudioAgentRemoteFace,
  type StudioAgentSnapshot,
  type StudioAgentStore,
  type StudioAgentTurn,
  type StudioAgentTurnStatus,
  type StudioMediaUploadOutcome,
  type StudioModelCatalog,
  type StudioReasoningEntry,
  type StudioToolCallView,
  type StudioUploadMediaInput,
  type StudioWorkspaceFocus,
  VIRTUALISM_STUDIO_SESSION_PROJECTION_KEY,
} from './studio-agent/model/studio-agent-store.ts';
export {
  type AssetMentionCandidate,
  type AssetMentionCandidateLayer,
  type AssetMentionCandidateMedia,
  AssetMentionPopover,
  type AssetMentionPopoverProps,
  buildAssetMentionCandidates,
  type MentionLayerCategory,
} from './studio-agent/ui/asset-mention-popover.tsx';
export {
  StudioAgentPane,
  type StudioAgentPaneProps,
} from './studio-agent/ui/studio-agent-pane.tsx';
