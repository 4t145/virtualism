import { describe, expect, it } from 'vitest';
import {
  assembleProviderDirectory,
  buildDisableProviderMutation,
  buildEnableProviderMutation,
  chunkCredentialRefs,
  defaultProtocolForProvider,
  deriveDefaultCredentialRef,
  GOOGLE_AI_STUDIO_CREDENTIAL_REF,
  GOOGLE_AI_STUDIO_PROVIDER_ID,
  parseModelIdList,
} from './provider-directory.ts';

describe('settings/model/provider-directory', () => {
  it('derives canonical *_API_KEY credential refs for Google AI Studio, Anthropic, and custom routes', () => {
    expect(
      deriveDefaultCredentialRef('google', {
        env: ['GEMINI_API_KEY'],
        oauth: false,
      }),
    ).toBe(GOOGLE_AI_STUDIO_CREDENTIAL_REF);

    expect(
      deriveDefaultCredentialRef('anthropic', {
        env: ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
        oauth: true,
      }),
    ).toBe('ANTHROPIC_API_KEY');

    expect(deriveDefaultCredentialRef('my-local-vllm')).toBe('MY_LOCAL_VLLM_API_KEY');
    expect(deriveDefaultCredentialRef('2fast-proxy')).toBe('PROVIDER_2FAST_PROXY_API_KEY');
  });

  it('chunks and deduplicates credential refs within the 64-ref remote limit', () => {
    const refs = [
      'GEMINI_API_KEY',
      'GEMINI_API_KEY',
      'invalid-hyphen-ref',
      ...Array.from({ length: 70 }, (_, idx) => `PROVIDER_${idx}_API_KEY`),
    ];
    const batches = chunkCredentialRefs(refs, 64);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(64);
    expect(batches[1]).toHaveLength(7);
  });

  it('builds pi-ai schema-compliant enable/disable mutations without empty strings or forbidden provider fields', () => {
    const googlePlan = buildEnableProviderMutation({
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'google'],
      expectedRevision: 3,
      declared: false,
      credentialRef: 'GEMINI_API_KEY',
      baseURL: '   ',
      displayName: '',
      modelIds: [],
    });

    expect(googlePlan).toEqual({
      settingsNs: 'llm-pi-ai',
      expectedRevision: 3,
      ops: [
        {
          op: 'set',
          path: ['providers', 'google'],
          value: {
            apiKeyEnv: 'GEMINI_API_KEY',
          },
        },
      ],
    });

    const customPlan = buildEnableProviderMutation({
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'local-gemini-proxy'],
      expectedRevision: 4,
      declared: true,
      credentialRef: 'LOCAL_GEMINI_PROXY_API_KEY',
      displayName: 'Local Gemini Gateway',
      api: 'google-generative-ai',
      baseURL: 'https://proxy.example.com/v1beta',
      modelIds: parseModelIdList('gemini-2.5-pro, gemini-2.5-flash, gemini-2.5-pro'),
    });

    expect(customPlan.ops).toEqual([
      {
        op: 'set',
        path: ['providers', 'local-gemini-proxy'],
        value: {
          apiKeyEnv: 'LOCAL_GEMINI_PROXY_API_KEY',
          displayName: 'Local Gemini Gateway',
          api: 'google-generative-ai',
          baseURL: 'https://proxy.example.com/v1beta',
          models: [{ id: 'gemini-2.5-pro' }, { id: 'gemini-2.5-flash' }],
        },
      },
    ]);

    const rootSectionDisable = buildDisableProviderMutation({
      settingsNs: 'llm-deepseek',
      settingsPath: [],
      expectedRevision: 1,
    });
    expect(rootSectionDisable.ops).toEqual([
      { op: 'unset', path: ['apiKeyEnv'] },
      { op: 'unset', path: ['baseURL'] },
    ]);
  });

  it('assembles directory neutrally with active routes prioritized ahead of dormant featured peers', () => {
    const rows = assembleProviderDirectory({
      activeProviders: [{ id: 'groq', name: 'Groq' }],
      configurableProviders: [
        {
          provider: 'openai',
          displayName: 'OpenAI',
          settingsNs: 'llm-pi-ai',
          settingsPath: ['providers', 'openai'],
          declared: false,
          nativeAuth: { env: ['OPENAI_API_KEY'], oauth: false },
        },
        {
          provider: 'groq',
          displayName: 'Groq',
          settingsNs: 'llm-pi-ai',
          settingsPath: ['providers', 'groq'],
          declared: false,
          nativeAuth: { env: ['GROQ_API_KEY'], oauth: false },
        },
        {
          provider: 'google',
          displayName: 'Google',
          settingsNs: 'llm-pi-ai',
          settingsPath: ['providers', 'google'],
          declared: false,
          defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
          nativeAuth: { env: ['GEMINI_API_KEY'], oauth: false },
        },
      ],
      settings: {
        writable: true,
        hasDocument: true,
        namespaces: [
          {
            ns: 'llm-pi-ai',
            autoGenerate: false,
            applies: 'live',
            revision: 7,
            schema: {},
            secrets: [],
            value: {
              providers: {
                groq: { apiKeyEnv: 'GROQ_API_KEY' },
              },
            },
            user: {
              providers: {
                groq: { apiKeyEnv: 'GROQ_API_KEY' },
              },
            },
          },
        ],
      },
      credentials: {
        GEMINI_API_KEY: { configured: true, writable: true, masked: 'AIza...99' },
        GROQ_API_KEY: { configured: true, writable: true, masked: 'gsk_...11' },
      },
    });

    // Active route sorts first; dormant featured providers follow in curated neutral order.
    expect(rows[0]?.provider).toBe('groq');
    expect(rows[0]?.active).toBe(true);
    expect(rows[1]?.provider).toBe('openai');
    expect(rows[2]?.provider).toBe(GOOGLE_AI_STUDIO_PROVIDER_ID);
    expect(rows[2]?.credentialRef).toBe(GOOGLE_AI_STUDIO_CREDENTIAL_REF);
    expect(rows[2]?.credentialInfo?.configured).toBe(true);
    expect(defaultProtocolForProvider(GOOGLE_AI_STUDIO_PROVIDER_ID)).toBe('google-generative-ai');
  });
});
