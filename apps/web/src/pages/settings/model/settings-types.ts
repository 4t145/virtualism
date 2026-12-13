import type {
  CredentialInfo,
  LlmDiscoveredModel,
  SettingsDescribeValue,
} from '@deepseek-ai/dsh-api-remotes/client';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import type { CustomWireProtocol, ProviderDirectoryRow } from './provider-directory.ts';

export interface ModelReasoningEffortView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface ModelReasoningView {
  readonly efforts: readonly ModelReasoningEffortView[];
  readonly defaultEffort?: string;
}

export interface ModelCatalogItemView {
  readonly id: string;
  readonly name: string;
  readonly reasoning?: ModelReasoningView;
}

export interface ModelCatalogGroupView {
  readonly id: string;
  readonly name: string;
  readonly models: readonly ModelCatalogItemView[];
}

export interface ModelCatalogView {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly defaultReasoningEffort?: string;
  readonly routableProviders: readonly string[];
  readonly groups: readonly ModelCatalogGroupView[];
  readonly failures: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly message: string;
  }>;
}

export interface AccountStatusView {
  readonly status: 'signed-out' | 'credential-stored';
  readonly usageUrl: string;
  readonly authorizeUrl?: string;
}

export interface ProviderEditorDraft {
  readonly credentialRef: string;
  readonly secretValue: string;
  readonly baseURL: string;
  readonly modelIdsText: string;
  readonly api: CustomWireProtocol;
}

export interface CustomGatewayDraft {
  readonly routeId: string;
  readonly displayName: string;
  readonly protocol: CustomWireProtocol;
  readonly baseUrl: string;
  readonly credentialRef: string;
  readonly secretValue: string;
  readonly modelsText: string;
}

export interface SettingsModelsProps {
  readonly busy: boolean;
  readonly settingsReadOnly: boolean;
  readonly modelCatalog: ModelCatalogView | null;
  readonly accountState: AccountStatusView | null;
  readonly directoryRows: readonly ProviderDirectoryRow[];
  readonly onSelectDefaultModel: (
    provider: string,
    model: string,
    reasoningEffort?: string,
  ) => Promise<void>;
  readonly onSignIn: () => Promise<void>;
  readonly onSignOut: () => Promise<void>;
  readonly onSaveProviderRoute: (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ) => Promise<boolean>;
  readonly onDisableProviderRoute: (row: ProviderDirectoryRow) => Promise<void>;
  readonly onDiscoverProviderModels: (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ) => Promise<readonly LlmDiscoveredModel[] | null>;
  readonly onDiscoverCustomGateway: (
    protocol: CustomWireProtocol,
    baseURL: string,
    secretValue: string,
  ) => Promise<readonly LlmDiscoveredModel[] | null>;
  readonly onAddCustomGateway: (draft: Readonly<CustomGatewayDraft>) => Promise<boolean>;
  readonly rpc?: TavernRpcClient;
  readonly onSaveCredential?: (ref: string, value: string) => Promise<boolean>;
}

export interface SettingsCredentialsProps {
  readonly busy: boolean;
  readonly credentials: Readonly<Record<string, CredentialInfo>>;
  readonly directoryRows: readonly ProviderDirectoryRow[];
  readonly settingsDesc: SettingsDescribeValue | null;
  readonly onSaveCredential: (ref: string, value: string) => Promise<boolean>;
  readonly onUnsetCredential: (ref: string) => Promise<void>;
}
