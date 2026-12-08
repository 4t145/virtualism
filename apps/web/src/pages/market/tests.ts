import { describe, expect, it } from 'vitest';
import {
  fetchRemoteBundleAsImportInput,
  fetchStaticMarketFeed,
  parseHttpFeedUrl,
} from './model/static-feed.ts';

describe('pages/market static community feed parser & remote bundle fetcher', () => {
  it('validates HTTP(S) feed URLs and rejects javascript/file schemes', () => {
    expect(parseHttpFeedUrl('https://community.example/virtualism/index.json')).toBe(
      'https://community.example/virtualism/index.json',
    );
    expect(parseHttpFeedUrl('javascript:alert(1)')).toBeUndefined();
    expect(parseHttpFeedUrl('file:///etc/passwd')).toBeUndefined();
    expect(parseHttpFeedUrl('   ')).toBeUndefined();
  });

  it('parses valid static market JSON feeds and rejects malformed payloads', async () => {
    const validRes = await fetchStaticMarketFeed(
      'https://community.example/feed.json',
      async () =>
        new Response(
          JSON.stringify({
            schemaVersion: 1,
            title: 'Lantern Tavern Packs',
            description: 'Curated community worlds and posters',
            bundles: [
              {
                name: 'lantern-inn',
                version: '1.2.0',
                author: 'elena',
                kind: 'data-pack',
                downloadUrl: 'https://community.example/packs/lantern-inn.vtavern',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    expect(validRes.ok).toBe(true);
    if (validRes.ok) {
      expect(validRes.value.title).toBe('Lantern Tavern Packs');
      expect(validRes.value.bundles).toHaveLength(1);
      expect(validRes.value.bundles[0]?.id).toBe('lantern-inn@1.2.0');
    }

    const badRes = await fetchStaticMarketFeed(
      'https://community.example/broken.json',
      async () => new Response(JSON.stringify({ wrong: true }), { status: 200 }),
    );
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.code).toBe('INVALID_FEED_SCHEMA');
    }
  });

  it('downloads remote bundle bytes into ImportFileInput cleanly', async () => {
    const res = await fetchRemoteBundleAsImportInput(
      {
        id: 'pack-1',
        name: 'lantern-poster',
        version: '1.0.0',
        downloadUrl: 'https://community.example/packs/lantern-poster.png',
      },
      async () =>
        new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.name).toBe('lantern-poster.png');
      expect(res.value.type).toBe('image/png');
      expect(res.value.bytes).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    }
  });
});
