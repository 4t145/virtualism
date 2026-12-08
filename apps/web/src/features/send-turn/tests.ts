import { parseCharacterId, SessionId } from '@virtualism/shared';
import { describe, expect, it, vi } from 'vitest';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import { createSendTurnController } from './model/controller.ts';

describe('features/send-turn controller (DM prompt + multi-actor room whispers)', () => {
  it('dispatches DM prompts and cancellations cleanly', async () => {
    const promptSpy = vi.fn().mockResolvedValue({ ok: true, value: undefined });
    const cancelSpy = vi.fn().mockResolvedValue({ ok: true, value: undefined });
    const controller = createSendTurnController({
      prompt: promptSpy,
      cancel: cancelSpy,
    });

    const sid = SessionId('session-dm-1');
    const empty = await controller.send(sid, '   ');
    expect(empty.ok).toBe(false);
    expect(empty.code).toBe('EMPTY_PROMPT');

    const sent = await controller.send(sid, 'Open the tavern door');
    expect(sent.ok).toBe(true);
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().kind).toBe('idle');

    const cancelled = await controller.cancel(sid);
    expect(cancelled.ok).toBe(true);
    expect(cancelSpy).toHaveBeenCalledWith({ sessionId: sid });
  });

  it('routes public and private whisper room turns through /virtualism rooms/sendTurn', async () => {
    const elenaId = parseCharacterId('elena');
    const sid = SessionId('room-parent-1');
    const childSid = SessionId('room-child-elena');
    const rpcCalls: Array<{ readonly endpoint: string; readonly payload: unknown }> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        rpcCalls.push({ endpoint, payload });
        return {
          ok: true,
          value: {
            roomTurn: 1,
            entriesAdded: [
              {
                roomSeq: 1,
                roomTurn: 1,
                speakerKind: 'player',
                speakerId: 'player',
                markdown: 'Meet me by the cellar.',
                visibility: { whisperTo: elenaId },
              },
            ],
            actorChildSessions: { [elenaId]: childSid },
          },
        };
      },
    });

    const controller = createSendTurnController(
      {
        prompt: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
        cancel: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      },
      rpc,
    );

    const publicRes = await controller.sendRoomTurn(sid, 'Good evening everyone!', {
      visibility: 'public',
    });
    expect(publicRes.ok).toBe(true);

    const whisperRes = await controller.sendRoomTurn(sid, 'Meet me by the cellar.', {
      visibility: { whisperTo: elenaId },
    });
    expect(whisperRes.ok).toBe(true);

    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls[0]).toEqual({
      endpoint: 'rooms/sendTurn',
      payload: {
        sessionId: sid,
        prompt: 'Good evening everyone!',
        visibility: 'public',
      },
    });
    expect(rpcCalls[1]).toEqual({
      endpoint: 'rooms/sendTurn',
      payload: {
        sessionId: sid,
        prompt: 'Meet me by the cellar.',
        visibility: { whisperTo: elenaId },
      },
    });
  });

  it('reports ROOM_RPC_UNAVAILABLE when sendRoomTurn is called without rpc client', async () => {
    const controller = createSendTurnController({
      prompt: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      cancel: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    });
    const res = await controller.sendRoomTurn(SessionId('room-no-rpc'), 'Hello');
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ROOM_RPC_UNAVAILABLE');
    expect(controller.getSnapshot().kind).toBe('error');
    controller.clearError();
    expect(controller.getSnapshot().kind).toBe('idle');
  });
});
